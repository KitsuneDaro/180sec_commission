# WebSocket・画像プロトコル契約

この文書は [実装計画](../../.github/prompts/implementation-plan.md) と [`abstract.md`](../../.github/prompts/abstract.md) に基づく通信・マッチング契約と実装状態を記録する。TypeScript の定義は [`shared/src/protocol.ts`](../../shared/src/protocol.ts) を参照する。

抽選時刻、ペアリング、待機継続、match 解放の詳細は [抽選・マッチング仕様](../server/matching-and-draw.md) を参照する。

## 制御メッセージ

クライアントからサーバーへ送る JSON メッセージ:

| `type` | fields | 用途 |
| --- | --- | --- |
| `join_requester` | `text: string` | 依頼 queue に参加。本文は最大 100 文字 |
| `join_painter` | なし | painter pool に参加 |
| `leave_queue` | なし | queue または pool から離脱 |
| `ping` | なし | 接続維持 |

サーバーからクライアントへ送る JSON メッセージ:

| `type` | fields | 用途 |
| --- | --- | --- |
| `tick_sync` | `serverTime`, `nextBatchInMs` | サーバー時刻と次回抽選時刻を同期 |
| `matched` | `matchId`, `role`, `endsAt`, painter のみ `text` | マッチ開始と締切を通知 |
| `match_timeout` | `matchId` | 未納品のまま締切 |
| `peer_disconnected` | `matchId` | 相手接続の切断 |
| `delivered` | `matchId` | 画像の中継完了 |
| `error` | `code` | 入力・状態・サイズなどのエラーを通知 |

`matched` の `role: "requester"` には `text` を含めない。`role: "painter"` では依頼文を必須とする。エラーコードは `invalid_message`, `invalid_request`, `invalid_state`, `payload_too_large`, `server_error` のいずれかとし、依頼本文や画像データをエラー詳細に含めない。

## 画像フレーム

- 画像サイズは 256×256 px、raw payload は 1 bit/pixel の 8,192 bytes。
- 先頭 2 bytes は version (`0x01`) と encoding (`0`: raw, `1`: RLE)、残りを payload とする。
- raw/RLE の選択と符号化は client 側で行う。サーバーはフレームを解釈・保存せず、後続スプリントで相手へ中継する。
- 1 フレームの上限はヘッダー込み 16 KiB とする。これを超える符号化結果は送信前に拒否する。
- 画像送信は painter が完成操作をした後の一度だけとする。

## 共有定数

`shared/src/protocol.ts` を client と server の共通ソースとし、時間、Canvas 寸法、raw byte 数、画像 version/encoding、frame 上限とメッセージ union を定義する。client は `@shared/protocol` alias、server とテストは `shared/src/protocol.js` を指す相対 import を使う。shared は Node.js / DOM API に依存しない。

## サーバー接続と検証

`server/` は client と独立した npm project とする。`npm run dev` は TypeScript の開発起動、`npm run build` はコンパイル、`npm test` は server と共有契約のテスト、`npm run lint` は server の lint を実行する。回帰テスト全体は repository root から `npm --prefix tests --silent run test:regression` で実行し、CI も同じスクリプトを使う。

- HTTP `GET /health` は `{ "status": "ok" }` を返し、WebSocket は `/ws` で同じ HTTP server に接続する。
- Production は `ALLOWED_ORIGINS` に許可する Origin をカンマ区切りで設定する。未設定なら起動時に失敗する。開発時の既定値は localhost の Vite port 5173/5174 のみ。
- WebSocket の最大メッセージ長は `MAX_IMAGE_FRAME_BYTES`（ヘッダーを含む最大画像フレーム）。未知の message type、余計な JSON key、不正 JSON、空または 30 code point を超える依頼文、Sprint 1 時点の binary frame は拒否する。
- 接続時と `ping` 受信時に `tick_sync` を返す。30 秒ごとに WebSocket ping frame を送り、pong が返らない接続を終了する。
- ログは接続イベントとエラー分類のみとし、Origin、依頼文、画像内容は記録しない。
- `join_requester` / `join_painter` は構文・内容を検証して30秒境界の queue / pool に登録する。同じ接続の重複参加、待機外の離脱は `invalid_state` を返す。
- 抽選時は両 queue をシャッフルし、先頭から1対1で組み合わせる。未成立分は次の抽選へ残す。
- `matched` は同じ `matchId` / `endsAt` を双方へ送り、依頼文は painter にのみ送る。締切は `endsAt = serverTime + 180,000`。
- queue 中の `leave_queue` / 切断はすぐに登録を外す。進行中の相手切断は相手へ `peer_disconnected` を送り、timeout は双方へ `match_timeout` を送って match を解放する。
- client は `VITE_WS_URL` で `/ws` を含む WebSocket 接続先を指定する。未指定の開発環境では `ws://localhost:3000/ws` を使用し、未指定の production build は接続先未設定として接続操作を無効にする。
- client は接続時と20秒ごとに JSON `ping` を送り、`tick_sync` の server time を基準に抽選までの表示を更新する。接続が切れると local queue/match 表示を破棄し、1秒から最大15秒までの指数間隔で再接続する。再接続時に queue へ自動復帰しない。