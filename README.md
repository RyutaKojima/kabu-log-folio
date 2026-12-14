# Kabu Log Folio

日本株・米国株・投資信託の保有銘柄、配当金・分配金、価格推移と売買タイミングを一元管理するための個人用Webアプリケーションです。

外部データベースは使用せず、**ブラウザ内（`localStorage` ＋ `IndexedDB`）のみで完結するローカルファースト設計**を採用しています。

## 主な機能

- **保有銘柄・ポートフォリオ分析**: 口座別／銘柄合算表示、米国株の株価損益・為替損益分離、トータルリターン（含み損益＋実現損益＋累計受取配当）、構成比ドーナツグラフ（資産区分・口座区分・通貨・セクター・個別銘柄・利回り別、**セクター自動取得・補完**対応）
- **ウォッチリスト＆目標買値ハイライト**: 購入検討銘柄の目標買値・予想配当・メモ管理、現在値の目標買値到達／+5%以内ハイライト、ワンクリックでの銘柄情報自動取得＆保有銘柄への変換登録
- **資産推移グラフ＆インデックス比較（`/analytics`）**: 日次ローカルスナップショット記録と過去株価からの遡及推定を組み合わせたハイブリッド資産推移、S&P 500・日経平均・TOPIXとの時間加重収益率（%）比較
- **新NISA 非課税枠トラッカー（`/analytics`）**: 年間投資枠（360万円：成長投資枠240万・つみたて投資枠120万）と生涯非課税保有限度額（1,800万円／成長上限1,200万円、旧NISA自動除外・手動微調整対応）の進捗管理
- **年次パフォーマンスレポート＆損出しシミュレーター（`/analytics`）**: 年別の実現損益（課税・NISA別）と受取配当集計、特定口座の含み損銘柄を選択して損益通算時の概算還付税額（20.315%）と繰越控除額を試算
- **株価・為替のワンクリック更新**: Yahoo Finance 経由で日本株・米国株の現在値（前日比）および USD/JPY レートを一括更新
- **配当管理**: 年間予想配当・取得利回り（YOC）・月別配当カレンダー・受取実績管理（7日間キャッシュ付き自動取得対応）
- **価格推移・売買チャート**: 株価推移に買付・売却マーカーと平均取得単価ラインを重ねて振り返り
- **売買記録・投資ノート**: 手動登録・編集・削除、戦略タグ・売買メモ、銘柄ごとの投資仮説・目標株価・見直しライン記録
- **SBI証券 CSVインポート**: 保有証券・約定履歴・配当履歴CSVの自動判別（Shift_JIS / UTF-8 対応、直前インポートの取り消し対応）
- **プライバシー＆ローカルデータ保全**: ワンクリック金額マスク（プライバシーモード）、全データの JSON バックアップ書き出し・復元、**IndexedDB 自動世代スナップショット（最大10世代）**、定期バックアップリマインド、ダークモード、PWA 対応

## データ保存・プライバシー方針（ローカル動作のみ）

- **外部DB・認証なし**: 外部データベース（クラウドDB等）やログイン機構は使用しません。保有銘柄・ウォッチリスト・売買履歴・配当データ・メモ・設定はすべてお使いのブラウザの `localStorage`（および自動世代履歴用の `IndexedDB`）にのみ保存されます。
- **データ移行・バックアップ**: 端末間のデータ移行やブラウザデータ消去への備えには、アプリ内の **「JSONバックアップ / 復元」** 機能（および直近操作を取り消せるローカル世代スナップショット機能）を使用します。
- **市場データ取得API**: サーバーサイドの Route Handler（`/api/quotes`, `/api/price-history`, `/api/portfolio-history`, `/api/dividend-info`, `/api/sector-info`）は証券コード／ティッカーをもとに公開市場データを取得・中継するのみで、個人の資産額・保有数量・取引履歴を外部サーバーに保存することはありません。
- **環境変数不要**: APIキーやDB接続情報などの環境変数設定なしで動作します。

## 技術スタック

- **フレームワーク**: Next.js 16（App Router / TypeScript）
- **UI / スタイリング**: React 19 + Tailwind CSS v4
- **データ保存**: ブラウザ `localStorage` + `IndexedDB`（世代履歴） + JSON エクスポート／インポート
- **パッケージマネージャ**: npm
- **Lint**: ESLint（`eslint-config-next`）
- **CI**: GitHub Actions（PR作成時・`main` ブランチへのプッシュ時に `npm ci` / `npm run lint` / `npm run build` を実行）

## ディレクトリ構成

```text
.
├── .github/workflows/ci.yml      # GitHub Actions CI設定
├── public/icons/                 # PWA・アプリアイコン一式
├── src/
│   ├── app/
│   │   ├── analytics/page.tsx    # 資産推移・新NISA枠・年次損益＆損出し分析画面
│   │   ├── api/                  # 市場データ取得中継API (quotes / price-history / portfolio-history / dividend-info / sector-info)
│   │   ├── charts/page.tsx       # 価格推移・売買チャート画面
│   │   ├── dividends/page.tsx    # 配当管理画面
│   │   ├── import/page.tsx       # SBI証券CSV取込 & JSONバックアップ・世代復元画面
│   │   ├── trades/page.tsx       # 売買記録画面
│   │   ├── globals.css           # テーマトークン・ダークモード定義
│   │   ├── layout.tsx            # ルートレイアウト・メタデータ
│   │   ├── manifest.ts           # PWA Web App Manifest
│   │   └── page.tsx              # 保有銘柄・ウォッチリスト画面
│   ├── components/               # 各画面ビュー・チャート・共通シェル
│   └── lib/                      # 型定義・評価計算・CSVパーサー・IndexedDB世代管理・ローカル状態管理
├── package.json
└── vercel.json                   # Vercel デプロイ設定（東京リージョン: hnd1）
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

## デプロイ（Vercel / GitHub 連携）

データベースや環境変数の設定は不要なため、Vercel の GitHub 連携のみでそのまま公開できます（`vercel.json` で東京リージョン `hnd1`、`package.json` で Node.js `22.x` を指定）。

### 初回公開手順

1. [Vercel](https://vercel.com/new) に GitHub アカウントでログインする
2. **Import Git Repository** から `RyutaKojima/kabu-log-folio` を選択する
3. Framework Preset が **Next.js** と自動認識されていることを確認し、環境変数等の追加設定なしでそのまま **Deploy** をクリックする

### 自動デプロイの挙動

- `main` ブランチへのマージ／プッシュ：本番環境（Production）へ自動デプロイ
- PR の作成／更新：プレビュー環境（Preview URL）を自動発行
