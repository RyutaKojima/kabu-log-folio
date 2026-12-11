# Kabu Log Folio（仮）

株式の売買記録と保有銘柄を管理するための個人用Webアプリケーションです。

## 技術スタック

- **フレームワーク**: Next.js（App Router / TypeScript）
- **スタイリング**: Tailwind CSS
- **パッケージマネージャ**: npm
- **Lint**: ESLint（`eslint-config-next`）
- **CI**: GitHub Actions（PR作成時・`main` ブランチへのプッシュ時に `npm ci` / `npm run lint` / `npm run build` を実行）

## ディレクトリ構成

```text
.
├── .github/workflows/ci.yml  # GitHub Actions CI設定
├── .env.example              # 環境変数テンプレート（将来のSupabase連携用）
├── src/
│   └── app/
│       ├── globals.css
│       ├── layout.tsx
│       └── page.tsx          # トップページ
└── package.json
```

## 開発コマンド

```bash
# 依存関係のインストール
npm install

# 開発サーバーの起動 (http://localhost:3000)
npm run dev

# ESLint の実行
npm run lint

# 本番ビルド
npm run build

# 本番ビルド後のサーバー起動
npm start
```

## 環境変数

将来の Supabase 連携用に `.env.example` を用意しています。実値を設定する場合は `.env.local` にコピーして使用してください（`.env*` は `.gitignore` で除外対象です）。

```bash
cp .env.example .env.local
```
