# WebSocket・画像プロトコル契約

この文書は [実装計画](../../.github/prompts/implementation-plan.md) と [`abstract.md`](../../.github/prompts/abstract.md) に基づく Sprint 0 の共有契約を記録する。TypeScript の定義は [`shared/src/protocol.ts`](../../shared/src/protocol.ts) を参照する。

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

## Sprint 0 サーバー足場

`server/` は client と独立した npm project とする。`npm run dev` は TypeScript の開発起動、`npm run build` はコンパイル、`npm test` は共有契約のテストとコンパイル、`npm run lint` は server の lint を実行する。CI は repository root から server/shared/tests を lint する。HTTP `GET /health` は `{ "status": "ok" }` を返す。WebSocket 接続とマッチングは後続 Sprint で追加する。