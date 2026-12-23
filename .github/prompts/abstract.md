# 180秒コミッション 技術設計・実装仕様書（GitHub Copilot向け）

このドキュメントは、「180秒コミッション」の実装を開始するための最小構成・通信プロトコル・制約事項をまとめた仕様書です。

## 1. プロジェクト概要とコア要件
* **役割選択**: 最初に「依頼側（requester）」か「絵描き側（painter）」を選択。
* **依頼側**:
  * 100字以内の依頼文を入力し、抽選待機キューに参加。
  * 30秒区切り（毎分 00秒 / 30秒）で待機中の絵描きと1対1でマッチング。
  * 絵描き側の180秒描画を待ち、納品画像を受信・表示後、依頼入力画面へ戻る。
* **絵描き側**:
  * 依頼が来るまで待機（待機中はいつでも離脱可能）。
  * マッチング後、依頼文を確認し180秒の描画画面へ移行。
  * 完成したらまず WebRTC DataChannel で依頼側へ画像を直接送信する。P2P 接続を確立できない場合はサーバー中継へ切り替える（**完成するまで画像を送信しない**）。
  * 送信完了後、再び待機画面へ戻る。
* **通信・コスト要件**:
  * すべて無料枠で運用する。
  * 制御・シグナリングは HTTPS / WSS、画像は WebRTC DataChannel による P2P を優先し、接続できない場合は WSS で中継する。
  * やり取りするデータは必要最低限に抑える。

---

## 2. アーキテクチャ構成（分離型）

```text
[ブラウザ (クライアント)]
  ├─ UI / Canvas 配信 (HTTPS) ────────▶ [GitHub Pages] (静的ファイルのみ) ./client以下
  ├─ 抽選 / 排他制御 / WebRTCシグナリング (WSS) ▶ [Render Free] (Node.js + ws) ./server以下
  ├─ 画像の直接送信 (WebRTC DataChannel / P2P) ─▶ [依頼側ブラウザ]
  └─ P2P接続失敗時の画像中継 (WSS) ───────────▶ [Render Free] ─▶ [依頼側ブラウザ]
```

* **フロントエンド**: React + TypeScript + Vite + HTML5 Canvas（GitHub Pagesで静的配信）
* **バックエンド**: Node.js + TypeScript + `ws`（Render 無料枠）。マッチング・シグナリングと、P2P接続失敗時の画像中継を担当する。
* **外部DB / 外部ストレージ**: **使用しない**（状態はすべてインメモリ管理、画像は保存せず即破棄する）

### なぜこの構成か
* 通常は P2P で画像を送り、サーバーの帯域・転送負荷を抑える。NAT/FW 等で P2P 接続が成立しない場合は WSS 中継にフォールバックし、利用者が納品できる経路を確保する。
* ICE には無料の公開 STUN サービスを使い、`VITE_STUN_URL` で設定する（`.env.example` の例: `stun:stun.l.google.com:19302`）。未設定の場合は host candidate のみで接続を試みる。外部 TURN サービスは使わず、DataChannel が10秒以内に確立しない場合や ICE 接続が失敗した場合は WSS 中継へ切り替える。
* STUN 事業者とシグナリングサーバーには接続元 IP アドレスを含む ICE 情報が伝わり、ICE candidate は通信相手にも共有される。P2P 接続を使う際のこの点を利用者向けに説明する。
* Supabase等のDB無料枠の制約を回避し、180秒で完結する使い捨てマッチに特化。

---

## 3. 画像データ仕様（512x512・1bit白黒・最小バイナリ）

* **キャンバス**: `512px × 512px`
* **色数**: 白と黒の2色（1bit）
  * 非圧縮時: $512 \times 512 \div 8 = 32,768\text{ bytes}$（約32KB）
  * ピクセルは左上から行優先で詰め、各バイトの上位ビットから順に格納する。bit が `1` は黒、`0` は白とする。
* **圧縮戦略（クライアント側で実施）**:
  * 連続値（余白やベタ塗り）が多いため、`[連続数 (1〜255), 値]` の2バイトで1ランを表すRLE（ランレングス符号化）で圧縮する。
  * **重要**: 市松模様やノイズでRLEが非圧縮（32,768 bytes）を上回る場合があるため、**圧縮後サイズと生データサイズを比較し、小さい方を採用**する。
* **サーバー側の扱い**:
  * P2P 送信時は画像データをサーバーへ送らない。フォールバック時はサーバー（Render）が画像のエンコード/デコード/Base64変換を行わず、受信したバイナリフレーム（`ArrayBuffer`）を相手ソケットへ**そのままパススルー中継**してメモリ参照を即破棄する。

### 最小バイナリヘッダ案
| バイト位置 | 項目 | 内容 |
| :--- | :--- | :--- |
| 0 | `version` | プロトコルバージョン（例: `0x01`） |
| 1 | `encoding` | `0`: raw 1bit (32768B), `1`: RLE圧縮 |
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
  * `rtc_signal`: `{ type: "rtc_signal", matchId: string, signal: offer | answer | ice_candidate }`（マッチ相手との WebRTC シグナリング）
  * `request_relay`: `{ type: "request_relay", matchId: string }`（P2P 接続失敗時の中継切替要求）
  * `begin_p2p_delivery`: `{ type: "begin_p2p_delivery", matchId: string }`（P2P 納品開始のサーバー確認）
  * `cancel_p2p_delivery`: `{ type: "cancel_p2p_delivery", matchId: string }`（DataChannel 送信前に接続が切れた場合の開始取消）
  * `p2p_delivery_received`: `{ type: "p2p_delivery_received", matchId: string }`（依頼側が P2P 画像を受信・検証後に送る完了通知）
* **Server -> Client**
  * `tick_sync`: `{ type: "tick_sync", serverTime: number, nextBatchInMs: number }`
  * `matched`: `{ type: "matched", matchId: string, role: "requester" | "painter", text?: string, endsAt: number }`（`text`は絵描き側にのみ送る）
  * `match_timeout`: `{ type: "match_timeout", matchId: string }`（180秒超過・未納品時）
  * `peer_disconnected`: `{ type: "peer_disconnected", matchId: string }`（相手切断時）
  * `delivered`: `{ type: "delivered", matchId: string }`（納品完了通知）
  * `rtc_signal`: `{ type: "rtc_signal", matchId: string, from: role, signal: ... }`（同一マッチ相手からのシグナリング）
  * `p2p_delivery_ready`: `{ type: "p2p_delivery_ready", matchId: string }`（P2P 納品開始を許可）
  * `p2p_delivery_cancelled`: `{ type: "p2p_delivery_cancelled", matchId: string }`（P2P 開始の取消完了）
  * `relay_fallback`: `{ type: "relay_fallback", matchId: string }`（両クライアントで中継へ切替）

### 画像送信（Binaryフレーム）
* 絵描き側が完成ボタン押下時にバイナリフレームを1回だけ送信する。P2P 接続が利用可能なら、サーバーの `p2p_delivery_ready` を受けてから WebRTC DataChannel で依頼者へ直接送る。接続失敗時は両クライアントが `relay_fallback` を受けて WSS 中継へ切り替える。
* サーバー中継時はバージョン・符号化方式・サイズ上限を確認し、ペアの依頼者へそのまま転送する。どちらの経路でも二重納品を防ぎ、双方へ `delivered` を通知して `matchId` を解放する。
* P2P 納品は依頼側がフレームを検証した後に `p2p_delivery_received` を送る。画像送信開始後は中継への切替を拒否し、経路の競合を防ぐ。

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
   * **メモリ 512MB / 0.1 vCPU（共有）**: P2P でサーバーの画像転送負荷を抑え、フォールバック中継時も画像をメモリに溜め込まない・Base64化しない。同時到着時のバッファ膨張を防ぎつつ raw 画像を扱えるよう、`maxPayload` はヘッダーを含む最大フレーム長（32,770 bytes）に設定する。
   * **15分無通信スリープ**: クライアント側で定期 `ping` を送りつつ、サーバー復帰（コールドスタート数十秒）に備えた自動再接続UIを実装する。
   * **再起動時の状態消失**: インメモリ管理のため、サーバー再起動時は全待機・進行中マッチがリセットされる前提でクライアントを設計する。
2. **GitHub Pages × Render 接続**:
   * フロントエンドは `VITE_WS_URL` と `VITE_STUN_URL` を環境ごとに設定する。GitHub Actions では同名の Repository Variables を利用する。
   * GitHub Pagesがサブパス配信になる場合は `vite.config.ts` の `base` を正しく設定する。
   * サーバー側で `Origin` ヘッダを検証し、想定外のサイトからのWebSocket接続を弾く。
   * 認証にCookieを使わず、WebSocket接続IDまたはインメモリトークンで管理する。