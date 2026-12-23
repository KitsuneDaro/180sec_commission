# GitHub Pages 本番変数の反映

| 優先度 | 作業 | 完了条件 | 状態 |
| --- | --- | --- | --- |
| P0 | 本番ビルドでVITE_WS_URLを検証する | 未設定時はビルドを失敗させ、設定時はGitHub Pages成果物へ埋め込む | 完了 |
| P0 | 手動workflow実行でもPagesへデプロイする | workflow_dispatchでもbuildとdeployが実行される | 完了 |
| P1 | Repository/Environment変数へ対応する | buildジョブがgithub-pages Environment変数を参照できる | 完了 |
