# 180秒skeb 技術設計・実装仕様書（GitHub Copilot向け）

このドキュメントは、「180秒skeb」の実装を開始するための最小構成・通信プロトコル・制約事項をまとめた仕様書です。

## 1. プロジェクト概要とコア要件
* **役割選択**: 最初に「依頼側（requester）」か「絵描き側（painter）」を選択。
* **依頼側**:
  * 100字以内の依頼文を入力し、抽選待機キューに参加。
  * 30秒区切り（毎分 00秒 / 30秒）で待機中の絵描きと1対1でマッチング。
  * 絵描き側の180秒描画を待ち、納品画像を受信・表示後、依頼入力画面へ戻る。
* **絵描き側**:
  * 依頼が来るまで待機（待機中はいつでも離脱可能）。
  * マッチング後、依頼文を確認し180秒の描画画面へ移行。
  * 完成したら依頼側へ画像を送信（**完成するまでサーバーへ画像を上げない**）。
  * 送信完了後、再び待機画面へ戻る。
* **通信・コスト要件**:
  * すべて無料枠で運用する。
  * 信頼性のためTCPベースの通信（HTTPS / WSS）に統一する。
  * やり取りするデータは必要最低限に抑える。

---

## 2. アーキテクチャ構成（分離型）

```text
[ブラウザ (クライアント)]
  ├─ UI / Canvas 配信 (HTTPS) ────────▶ [GitHub Pages] (静的ファイルのみ)
  └─ 抽選 / 排他制御 / バイナリ中継 (WSS) ▶ [Render Free] (Node.js + ws)
```

* **フロントエンド**: React + TypeScript + Vite + HTML5 Canvas（GitHub Pagesで静的配信）
* **バックエンド**: Node.js + TypeScript + `ws`（Render 無料枠）
* **外部DB / ストレージ / TURN**: **使用しない**（状態はすべてインメモリ管理、画像は保存せず即破棄する短命リレー）

### なぜこの構成か
* WebRTC（P2P）の接続失敗（約15〜35%で発生するNAT/FW問題）や外部TURN枠の管理を避け、TCP（WebSocket）一本で確実性と実装のシンプルさを優先。
* Supabase等のDB無料枠の制約を回避し、180秒で完結する使い捨てマッチに特化。

---

## 3. 画像データ仕様（256x256・1bit白黒・最小バイナリ）

* **キャンバス**: `256px × 256px`
* **色数**: 白と黒の2色（1bit）
  * 非圧縮時: $256 \times 256 \div 8 = 8,192\text{ bytes}$（約8KB）
* **圧縮戦略（クライアント側で実施）**:
  * 連続値（余白やベタ塗り）が多いため、**RLE（ランレングス符号化）**等で圧縮。
  * **重要**: 市松模様やノイズでRLEが非圧縮（8,192 bytes）を上回る場合があるため、**圧縮後サイズと生データサイズを比較し、小さい方を採用**するフラグを持たせる。
* **サーバー側の扱い**:
  * サーバー（Render）は画像のエンコード/デコード/Base64変換を行わず、受信したバイナリフレーム（`ArrayBuffer`）を相手ソケットへ**そのままパススルー中継**してメモリ参照を即破棄する。

### 最小バイナリヘッダ案
| バイト位置 | 項目 | 内容 |
| :--- | :--- | :--- |
| 0 | `version` | プロトコルバージョン（例: `0x01`） |
| 1 | `encoding` | `0`: raw 1bit (8192B), `1`: RLE圧縮 |
| 2..N | `payload` | 画像データ本体 |

※宛先紐づけはWebSocket接続単位でサーバー側が管理している `matchId` から解決する。

---

## 4. 通信プロトコル（WebSocket / WSS）

### 制御メッセージ（JSONテキストフレーム）
* **Client -> Server**
  * `join_requester`: `{ type: "join_requester", text: string }`（100字以内バリデーション必須）
  * `join_painter`: `{ type: "join_painter" }`
  * `leave_queue`: `{ type: "leave_queue" }`（待機中の絵描き離脱／依頼キャンセル）
  * `ping`: `{ type: "ping" }`（スリープ対策・接続維持ハートビート）
* **Server -> Client**
  * `tick_sync`: `{ type: "tick_sync", serverTime: number, nextBatchInMs: number }`
  * `matched`: `{ type: "matched", matchId: string, role: "requester" | "painter", text?: string, endsAt: number }`（`text`は絵描き側にのみ送る）
  * `match_timeout`: `{ type: "match_timeout", matchId: string }`（180秒超過・未納品時）
  * `peer_disconnected`: `{ type: "peer_disconnected", matchId: string }`（相手切断時）
  * `delivered`: `{ type: "delivered", matchId: string }`（納品完了通知）

### 画像送信（Binaryフレーム）
* 絵描き側が完成ボタン押下時にバイナリフレームを1回だけ送信。
* サーバーはペアの依頼者へそのまま転送し、双方へ `delivered` を通知して `matchId` を解放する。

---

## 5. コアロジック要件

### 5-1. 30秒区切り（00秒・30秒）の抽選と排他制御
* クライアントの時計ではなく、サーバーの `Date.now()` を基準に **30,000ms境界** でバッチ処理を実行する。
* 抽選開始時に待機中の `painter_pool` と `request_queue` をロックし、シャッフルして1対1でペアリングする。
* 絵描きが離脱（`leave_queue`）または切断（`close`）した際は即座にプールから除外し、二重割当を防止する。

### 5-2. タイマー管理とフォールバック
* 180秒のカウントダウンはサーバーが渡す `endsAt` とサーバー時刻差を基準に計算する。
* 180秒経過時点で未納品の場合、サーバーが `match_timeout` を送ってロックを解除する。
* 描画中にどちらかが切断した場合も `peer_disconnected` を送って相手を解放する。

---

## 6. インフラ・運用上の注意点（GitHub Pages × Render Free）

1. **Render無料枠の制約**:
   * **メモリ 512MB / 0.1 vCPU（共有）**: 画像をメモリに溜め込まない・Base64化しない。同時到着時のバッファ膨張を防ぐため、`maxPayload`（例: 16KB〜32KB程度）を厳格に設定する。
   * **15分無通信スリープ**: クライアント側で定期 `ping` を送りつつ、サーバー復帰（コールドスタート数十秒）に備えた自動再接続UIを実装する。
   * **再起動時の状態消失**: インメモリ管理のため、サーバー再起動時は全待機・進行中マッチがリセットされる前提でクライアントを設計する。
2. **GitHub Pages × Render 接続**:
   * フロントエンドは `VITE_WS_URL` 等の環境変数でローカル（`ws://localhost:...`）と本番（`wss://<app>.onrender.com`）を切り替える。
   * GitHub Pagesがサブパス配信になる場合は `vite.config.ts` の `base` を正しく設定する。
   * サーバー側で `Origin` ヘッダを検証し、想定外のサイトからのWebSocket接続を弾く。
   * 認証にCookieを使わず、WebSocket接続IDまたはインメモリトークンで管理する。