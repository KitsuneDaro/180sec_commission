# 実装前に確定する仕様

- 依頼文の「100 字」を Unicode コードポイント数で数えるか、見た目の文字数で数えるかを決める。
- 同一抽選内の requester/painter の選び方、待機順の公平性、次バッチへ残す条件を決める。
- GitHub Actions の本番 build、Render の起動コマンド、許可 Origin と `VITE_WS_URL` / `VITE_STUN_URL` を環境ごとに設定する。
