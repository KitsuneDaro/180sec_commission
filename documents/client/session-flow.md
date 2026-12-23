# クライアント接続・待機フロー

この文書は Sprint 3 の client 実装を定義する。画面と状態管理は [`App.tsx`](../../client/src/App.tsx)、server とのメッセージ契約は [`websocket-and-image-contract.md`](../protocol/websocket-and-image-contract.md) と [`protocol.ts`](../../shared/src/protocol.ts) を参照する。

## 接続先

- 接続先は `/ws` を含む `VITE_WS_URL` で指定する。例: `wss://service-name.onrender.com/ws`。
- 開発時は `VITE_WS_URL` が未指定なら `ws://localhost:3000/ws` を使う。
- production build で未指定の場合、接続先未設定として接続操作を無効にする。
- `.env.example` はローカル設定の見本。ローカル用 `.env.local` は Git に登録しない。
- GitHub Pages build は repository variable `VITE_WS_URL` を client build に渡す。Render URL を決めて設定するのは公開準備時に行う。

## 接続状態

画面上部に `connecting`、`connected`、`reconnecting`、`unavailable` を表示する。切断後は1秒から始めて最大15秒まで指数間隔で再接続を試みる。接続が切れた時点で、server の in-memory 状態は失われた可能性があるため、local の待機・match 表示と抽選時刻を破棄する。再接続後に自動で queue へ戻さず、利用者の操作を待つ。

接続中は20秒ごとに `{ "type": "ping" }` を送る。接続時および ping 応答の `tick_sync` を受けて server 時刻差と次の抽選時刻を更新する。抽選 countdown の表示には server が返した `nextBatchInMs` を使う。

## 依頼側

1. 依頼文を入力する。空白だけの本文と100 Unicode code point 超過は送信できない。
2. 接続中に `join_requester` を一度送ると待機表示になり、キャンセル操作で `leave_queue` を送る。
3. `matched` 受信後は match ID と `endsAt` に切り替える。本文は server 契約どおり受信しない。
4. timeout または相手切断を受け取ったら match 状態を解除し、通知を表示して再参加可能にする。

## 絵描き側

1. 「待機を開始」で `join_painter` を送り、待機表示になる。
2. 待機中のキャンセルは `leave_queue` を送る。
3. `matched` 受信時に依頼文と `endsAt` を表示する。
4. timeout、相手切断、WebSocket 切断では match/queue 表示を解除する。自動再参加はしない。
5. 描画機能、レイヤー、トーン、スポイト、バケツの詳細は [`drawing-tools.md`](drawing-tools.md) を参照する。

## タイマー

client は `tick_sync.serverTime - Date.now()` から server 時刻差を推定する。抽選 countdown は `tick_sync.nextBatchInMs`、制作 countdown は `matched.endsAt` をそれぞれ基準にし、ブラウザーの表示更新間隔が期限判定を決めないようにする。Sprint 3 では painter に依頼と残り時間を示し、描画 Canvas と画像納品は Sprint 4 で実装する。

## 検証

## 納品後の表示と通知

- 再送信、納品完了、接続・送信状態などの操作通知はページ本文へ差し込まず、画面上部中央の `session-toast` として表示し、一定時間後に消す。
- 画像操作の成功・失敗通知も同じトースト表示を使う。
- 紙吹雪演出は納品作品の両脇から要素を放出し、作品は依頼側・絵描き側ともに納品画面内のコンパクトなレイアウトで表示する。
- 納品画面ではスクロールを発生させず、作品、再待機・再参加操作、役割選択戻る操作をビューポート内に収める。

`tests/` で `npm run test:e2e` を実行すると [`ui/session-flow.spec.ts`](../../tests/ui/session-flow.spec.ts) が動く。Playwright config が短い抽選周期のローカル server と Vite を起動し、役割選択、依頼文字数制約、待機/キャンセル、painter の依頼受信、mobile overflow を実際のブラウザーで確認する。CI でも Chromium を用いて同じテストを実行する。
