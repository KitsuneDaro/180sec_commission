# 命名規則

- TypeScript の変数・関数・メソッドは `camelCase`、React コンポーネント・クラス・型・interface は `PascalCase`、変更しない定数は `UPPER_SNAKE_CASE` とする。
- React コンポーネントのファイルは `PascalCase.tsx`、その他のモジュールは `kebab-case.ts` とする。CSS は対応するコンポーネント名に合わせ、例として `DrawingCanvas.tsx` と `DrawingCanvas.css` を使う。
- CSS クラスは `kebab-case`、定数やプロトコル上の固定値には意味が分かる名前を付ける。`any`、意味の曖昧な略語、1文字の識別子は避ける。
- JSON メッセージの `type` 値は仕様書の文字列をそのまま使い、TypeScript では `type` を判別子にした discriminated union で表現する。
- 環境変数は `VITE_` 接頭辞をクライアント公開用に限定する。秘密情報やサーバー設定をクライアントへ含めない。
