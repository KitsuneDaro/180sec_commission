# 本番公開手順

このアプリはクライアントを GitHub Pages、WebSocket サーバーを Render に公開する。

## Render の作成

1. Render にGitHubアカウントでログインする。
2. Dashboard → Blueprints → New Blueprint Instance を開く。
3. `KitsuneDaro/180sec_commission` リポジトリを選び、ルートの `render.yaml` を検出させる。
4. サービス名が表示されたら作成する。
5. Environment に `ALLOWED_ORIGINS` を設定する。値は `https://kitsunedaro.github.io` とし、Pages のカスタムドメインを使う場合はその正確な Origin にする。
6. Deploy → Manual Deploy → Deploy latest commit を実行する。
7. Build が完了したら `https://<Renderサービス名>.onrender.com/health` をブラウザーまたは `curl` で開き、`{"status":"ok"}` を確認する。
8. WebSocket URL は `wss://<Renderサービス名>.onrender.com/ws` とする。

Render 側の作業中はリポジトリへのコード変更を止める必要はないが、サーバー再起動を伴うため公開中の利用者が切断される。作業前に利用者へ告知する。

## Render ビルド失敗時

`Cannot find type definition file for 'node'` が表示された場合は、ビルド時に開発依存が省略されている。リポジトリの `render.yaml` は次のビルドコマンドを使う。

```text
npm ci --include=dev && npm run build
```

修正をpushした後は Render の **Manual Deploy → Clear build cache & deploy** を実行する。

## GitHub Pages の設定

1. GitHub のリポジトリ → Settings → Pages を開く。
2. Source を GitHub Actions にする。
3. Settings → Secrets and variables → Actions → Variables を開く。
4. `VITE_WS_URL` に `wss://<Renderサービス名>.onrender.com/ws` を登録する。
5. `VITE_STUN_URL` に `stun:stun.l.google.com:19302` を登録する。
6. `develop/main` または `master` をpushすると、ワークフローがテスト・本番build・Pages deployを実行する。
7. Pages の公開 URL は `https://kitsunedaro.github.io/180sec_commission/` を確認する。
8. SNS共有カードはHTMLのOGP/Twitter metadataと `client/public/preview-card.png` から配信する。変更を公開した後、SNS側のカードキャッシュ更新ツールで再取得させる。

`VITE_WS_URL` を設定後に反映されない場合は、GitHub Actions → Deploy workflow を開き、失敗や警告がないか確認する。設定はリポジトリ変数または `github-pages` Environment変数に登録できる。`VITE_WS_URL` が空ならビルドはエラーで停止する。設定後は **Run workflow** または対象ブランチへのpushで再ビルドする。

ALLOWED_ORIGINS は GitHub Pages の Origin に完全一致させる。末尾スラッシュは含めない。

## 公開後の確認

1. 開発者ツールで Pages の公開 URLを開く。
2. WebSocket 接続表示がエラーではなく接続済みになることを確認する。
3. 別タブで依頼側と絵描き側を開き、抽選・描画・納品を確認する。
4. P2Pが接続できない環境ではサーバー中継へ切り替わることを確認する。
5. Render の `/health`、再接点、再起動時の待機/進行中matchがリセットされることを確認する。
