# ローカル手動確認手順

この手順は、クライアントとWebSocketサーバーを同じPC上で起動し、描画・P2P納品・サーバー中継フォールバックを手動確認するためのものです。RenderやGitHub Pagesには接続せず、サーバーは `127.0.0.1` だけで待ち受けます。

## 起動前の確認

- Node.jsとnpmがインストール済みであること。
- 初回起動時、依存パッケージが未導入ならリポジトリルートで `npm install --prefix server` と `npm install --prefix client` を実行すること。
- ターミナルを2つ開くこと。

## 1. WebSocketサーバーを起動

1つ目のPowerShellで実行します。

```powershell
Set-Location 'C:\Users\bigmameman\Documents\Programing\Web\180sec_commission\server'
$env:HOST = '127.0.0.1'
$env:PORT = '3000'
npm run dev
```

起動ログに `server_listening`、`host` が `127.0.0.1`、`port` が `3000` と表示されることを確認します。別のPowerShellからhealth checkも確認できます。

```powershell
Invoke-RestMethod http://127.0.0.1:3000/health
```

`status` が `ok` ならサーバーは起動しています。

## 2. クライアントを起動

2つ目のPowerShellで実行します。

```powershell
Set-Location 'C:\Users\bigmameman\Documents\Programing\Web\180sec_commission\client'
$env:VITE_WS_URL = 'ws://127.0.0.1:3000/ws'
$env:VITE_STUN_URL = 'stun:stun.l.google.com:19302'
npm run dev -- --host 127.0.0.1 --port 5174 --strictPort --bypass-lock
```

表示されたローカルURL、通常は `http://127.0.0.1:5174/` をブラウザーで開きます。画面上部の接続表示が「サーバー接続中」になれば接続完了です。`--strictPort` を付けているため、5174番ポートが使用中なら別ポートへ移動せず起動に失敗します。`--bypass-lock` は既存のViteプロセスを止めずに別ポートで起動するための指定です。

## 3. 描画と納品を確認

同じブラウザーの別タブ、または別ウィンドウで同じローカルURLを開きます。各ページは独立したWebSocket接続になります。

1. 片方で「絵を描く」を選んで「待機を開始」します。
2. もう片方で「依頼する」を選び、依頼文を入力して「抽選に参加」します。
3. 抽選はサーバー時刻の30秒境界で行われるため、マッチ成立まで最大約30秒待ちます。
4. 絵描き側でCanvasに描き、「消しゴム」と「全消去」も確認します。
5. 「完成して納品」を押し、依頼側で「絵が届きました」と画像が表示されることを確認します。
6. 接続できた場合は「P2P接続が確立しました。画像は直接送信されます。」と表示されます。完成ボタンを押すまでは画像が送信されません。納品後は絵描き側が待機画面に戻り、依頼側では次の依頼を入力できます。

### 中継フォールバックの確認

各ページでお題に参加する前に、開発者ツールのConsoleで以下を実行すると、そのページの WebRTC を無効にできます。依頼側・絵描き側の両方で実行してから抽選を行います。

```javascript
Object.defineProperty(window, 'RTCPeerConnection', {
  configurable: true,
  value: undefined,
})
```

両画面にサーバー中継への切替が表示され、絵描き側からの納品画像が依頼側に届くことを確認します。通常の利用ではブラウザーが使える P2P 接続を優先し、接続失敗時のみ中継します。

公開 STUN サービスを使用するため、STUN 事業者とシグナリングサーバーには接続元 IP アドレスを含む ICE 情報が伝わります。また、P2P 接続では通信相手にも ICE candidate が共有されます。

## 終了方法

各起動用PowerShellで `Ctrl+C` を押して、クライアントとサーバーを停止します。

別プロセスとして起動した場合は、まず対象ポートのPIDを確認し、そのPIDだけを停止します。

```powershell
Get-NetTCPConnection -State Listen -LocalPort 3000,5174 |
  Select-Object LocalAddress,LocalPort,OwningProcess
Stop-Process -Id <停止するPID>
```

`<停止するPID>` は確認したPIDに置き換えてください。クライアント（5174）とWebSocketサーバー（3000）のPIDを別々に停止します。

## 接続できない場合

- サーバー側に `server_listening` が出ているか、`/health` が `ok` を返すか確認します。
- ブラウザーのURLが `http://127.0.0.1:5174/` であること、クライアント側の `VITE_WS_URL` が `ws://127.0.0.1:3000/ws` であることを確認します。
- 3000番ポートが使用中なら、両方のターミナルでポートを同じ別番号に変更します（サーバーの `PORT` とクライアントの `VITE_WS_URL`）。
- 開発サーバーを別ポートで起動する場合は、Origin許可リストに含まれる `5173` または `5174` を使用してください。

サーバー・Viteともにloopbackアドレスへbindするため、LANやインターネットには公開されません。本番のRender/GitHub Pages設定やデータは変更しません。
