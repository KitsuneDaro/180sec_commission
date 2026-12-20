# 抽選・マッチング仕様

この文書は [実装計画](../../.github/prompts/implementation-plan.md) と [`abstract.md`](../../.github/prompts/abstract.md) に基づく、抽選・マッチ状態の仕様を定める。現在の実装は [`matchmaker.ts`](../../server/src/matchmaker.ts)、WebSocket との接続は [`server.ts`](../../server/src/server.ts)、統合テストは [`server.test.ts`](../../tests/server.test.ts) を参照する。

## 基本ルール

- 抽選間隔は 30,000 ms。基準時計はクライアント時計ではなく、Node.js server の `Date.now()`。
- 待機者は接続単位で管理する。1 WebSocket 接続は「依頼待ち」「絵描き待ち」「進行中 match」のいずれか一つだけに所属できる。
- 依頼待ちは依頼文を伴う requester queue、絵描き待ちは painter pool に登録する。
- queue、pool、match 状態は server のメモリ内だけに保持する。server 再起動後に復元しない。

## 抽選時刻

次回境界までの待ち時間は次の式で求める。

```text
nextBatchInMs = intervalMs - (serverTime % intervalMs)
intervalMs = 30,000
```

これにより抽選境界は Unix epoch を基準に毎分 `:00` と `:30` にそろう。境界ちょうどの時刻では `nextBatchInMs` は 30,000 ms となり、次の境界を示す。server はこの境界まで `setTimeout` で待ち、抽選処理後に次の境界 timer を再設定する。イベントループが混雑した場合、実際の処理は境界より遅れることがあるが、判定基準は引き続き server 時刻である。

`tick_sync` は server 時刻と境界までの時間を返す。これは表示用の同期情報であり、client が抽選処理や参加確定を決めるものではない。

## 参加・離脱

### requester

1. client は `{ type: "join_requester", text }` を送る。
2. WebSocket 層が本文を検証する。空白だけの本文と、Unicode code point 数で100文字を超える本文は拒否する。
3. 接続が queue/pool/match のいずれにも所属しておらず、接続中であれば requester queue に登録する。

### painter

1. client は `{ type: "join_painter" }` を送る。
2. 接続が queue/pool/match のいずれにも所属しておらず、接続中であれば painter pool に登録する。

同じ接続による二重参加、進行中 match 中の再参加、queue にいない接続からの `leave_queue` は `{ type: "error", code: "invalid_state" }` となる。参加成功時には別途 queue acknowledgement を返さない。client はエラーを受け取らない限り待機状態として扱う。

待機中の接続が `leave_queue` を送るか切断すると、その接続は次の抽選前でも queue/pool から取り除かれる。離脱通知は返さない。抽選処理が始まった後に届いた離脱は、既に成立した match を取り消さない。

## 抽選とペアリング

各抽選処理は Node.js の単一イベントループ上で同期的に実行し、その間に別の WebSocket message callback は割り込まない。処理順は次のとおり。

1. 接続が閉じている requester/painter をそれぞれの待機集合から除外する。
2. requester queue と painter pool を独立して Fisher-Yates shuffle する。
3. `matchCount = min(requesterCount, painterCount)` を求める。
4. 先頭から `matchCount` 組を取り出し、各接続を待機状態から進行中状態へ移す。
5. ペアごとに新しい `matchId` と `endsAt` を作り、双方へ `matched` を送る。
6. ペアにならなかった待機者は、それぞれの集合に残して次の抽選を待つ。

```text
requesters: R1, R2, R3
painters:   P1, P2

抽選後: 2組を作成
待機継続: requester 1接続
```

ペアリングは FIFO 順を保証しない。各抽選で両方の待機集合をシャッフルして候補を選ぶ。シャッフルは抽選順の偏りを減らすためのもので、待ち時間の上限や厳密な公平性を保証しない。

## match 状態と通知

各 match は次を持つ。

- 一意な `matchId`
- requester 接続と依頼文
- painter 接続
- `endsAt = match 作成時の serverTime + 180,000 ms`
- 180秒後に発火する timeout timer

`matched` は両者へ同じ `matchId` と `endsAt` を送る。requester へのメッセージには `text` を含めず、painter にだけ依頼文を含める。ペアになった各接続は、その match が timeout、相手切断、または後続仕様で定義される納品により解放されるまで、新しい queue/pool に参加できない。

## 解放条件

### requester または painter の切断

- 待機中の切断はその接続だけを queue/pool から削除する。
- match 中の切断は timeout timer と双方の match lock を解除し、まだ接続中の相手へ `{ type: "peer_disconnected", matchId }` を一度送る。
- 切断された接続は通知を受け取らない。残った相手は新しい依頼または待機に参加できる。

### 180秒 timeout

期限時点で match がまだ存在する場合、timer が match を解放し、接続中の双方へ `{ type: "match_timeout", matchId }` を送る。期限後に同じ match が再度解放されることはない。

timeout や相手切断後、参加者を queue へ自動で戻さない。再参加する場合は client が新たに `join_requester` または `join_painter` を送る。

## 処理の流れ

```mermaid
sequenceDiagram
    participant R as requester
    participant S as server
    participant P as painter
    R->>S: join_requester(text)
    P->>S: join_painter
    Note over S: 次の30秒境界で両集合をshuffle
    S->>R: matched(matchId, endsAt)
    S->>P: matched(matchId, endsAt, text)
    Note over S: 180秒間 match を保持
    alt 期限切れ
        S->>R: match_timeout(matchId)
        S->>P: match_timeout(matchId)
    else 相手切断
        S->>R: peer_disconnected(matchId)
    end
```

## 検証範囲

`tests/server.test.ts` で、30秒境界の待ち時間計算、単一・複数ペア、重複参加拒否、queue 離脱、相手切断と同時切断後の再抽選、timeout の双方通知を統合テストする。テストでは短い interval/timeout を注入するが、本番既定値は仕様書の30秒/180秒である。

## 現時点の制約

- キューと match は単一 server process のメモリ上にある。複数 instance 間の同期や永続化は行わない。
- 1接続につき一つの依頼/参加だけを扱う。依頼の編集、優先 queue、再試行の自動化は行わない。
- 抽選の公平性は独立 shuffle によるランダム選択を指し、FIFO 保証や最大待ち時間を意味しない。
- WebSocket 接続間で同期処理を共有するが、サーバー再起動、process 停止、ネットワーク分断時に状態を復旧する保証はない。
