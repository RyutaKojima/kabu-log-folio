# 保有銘柄・ウォッチリスト UI統一開発ポリシー

`kabu-log-folio` では、**保有中銘柄（`HoldingsView`）** と **ウォッチリスト（`WatchlistPanel`）** のカード表示および詳細モーダルにおいて、**それぞれの状態に固有の情報（取得単価・保有数量・目標買値など）を除き、表示項目・レイアウト・操作感・セクション順序を完全に統一する**ことを開発ポリシーとします。

今後の機能追加・改善・リファクタリング時は、必ず本ポリシーを遵守してください。

---

## 1. 共通情報と固有情報の切り分け

| 区分 | 保有中銘柄（固有） | ウォッチリスト（固有） | 共通（必ず統一する） |
| --- | --- | --- | --- |
| **識別・バッジ** | 口座区分（特定 / NISA等）、`N口座合算`、利回りチップ（`優待込` / `配当`） | 目標到達・接近シグナル（`目標買値到達` / `あと +X%`）、`優待あり` | 証券コード/ティッカー、市場区分（`FUND` は teal）、セクター、`ノート` バッジ |
| **主要KPI** | 評価額（円換算）、評価損益・損益率、前日比（円換算）、米国株の為替損益内訳 | 現在値（＋前日比）、目標買値、目標までの乖離、想定利回り（総合 / 配当のみ切替） | 数値の `tabular-nums` 揃え、損益・上昇下落カラー（`text-gain` / `text-loss`）、マスク対応、利回り表示切替（`総合利回り` / `配当のみ`） |
| **カード3列指標** | 保有株数（口数） / 取得単価 / 現在値（基準価額）＋前日比 | 目標買値 / 目標までの乖離 / 想定利回り（総合 / 配当のみ切替・現在値 / 目標時） | 3列グリッド、`rounded-lg bg-subtle/60 p-2.5 text-xs`、ラベル `text-[10px]`、値 `font-semibold` |
| **詳細ヘッダー操作** | 編集 / 削除（インライン確認） / 閉じる | 保有へ登録 / 編集 / 削除（インライン確認） / 閉じる | `StockDetailHeader` 使用（スクロール時も証券コード/投資信託は市場区分・銘柄名・SVG `×` 閉じるボタンを上部固定） |
| **メモ・ノート** | 口座別内訳（合算時のみ） | ウォッチメモ（`item.memo`） | 銘柄投資ノート（`SymbolNoteSection`・閲覧＋インライン編集対応） |
| **外部連携・分析** | — | — | 外部サイトリンク（`ExternalStockLinks`）、価格推移・売買チャート（`StockPriceChart`） |
| **配当・優待** | 保有株数ベース年間予想（税引後）、YOC / 時価利回り | 1株年間予想、想定配当利回り（現在値 / 目標時）、単元株（必要株数/100株）基準の優待試算 | 配当情報（受取累計実績・支払月・`/dividends` 遷移含む）、株主優待（`YutaiSection`・個別/一括/登録時の自動取得） |
| **メタ情報・履歴** | 取得総額・構成比・分配金受取方法など | 登録日・最終更新日・株価更新日時 | `<dl className="tabular-nums mt-4 divide-y divide-hairline text-sm">` の後に直近売買記録（`StockRecentTradesSection`） |

---

## 2. 共通コンポーネント一覧と利用ルール

片方の画面にだけ JSX をベタ書きして差異を生まないよう、以下の共通コンポーネントを必ず再利用してください。

| コンポーネント | ファイル | 用途 |
| --- | --- | --- |
| `StockIdentityBadges` | `src/components/stock-detail-parts.tsx` | 証券コード・市場区分・セクター・各種状態バッジの統一描画（`size="card" \| "detail"`） |
| `StockDetailHeader` | `src/components/stock-detail-parts.tsx` | 詳細モーダルのヘッダー（保有・ウォッチ・売買記録共通）。1段目に証券コード（`FUND` またはコード空時は市場区分）・銘柄名・SVG閉じるボタンを `sticky top-0` で上部固定し、2段目に補助バッジ・操作ボタンを配置。`sticky` 動作と上端密着のため **必ず `overflow-y-auto` スクロールコンテナの直接の子要素** として配置し、スクロールコンテナの上パディングは `pt-0`（上余白は `PullToCloseHandle` 側で確保）とする |
| `YieldDisplayToggle` | `src/components/stock-detail-parts.tsx` | 一覧の利回り表示切替セグメントボタン（`総合利回り` / `配当のみ`、状態は `YIELD_DISPLAY_STATE_KEY` で共有） |
| `SymbolNoteSection` | `src/components/symbol-note-section.tsx` | 銘柄投資ノート（投資仮説・目標株価・撤退ライン）の閲覧・追加・編集フォーム（`key={symbolKey}` を付与） |
| `ExternalStockLinks` | `src/components/external-stock-links.tsx` | 四季報・優待・銘柄評価など外部サイトへのリンクチップ群 |
| `YutaiSection` | `src/components/yutai-section.tsx` | 日本株の株主優待・総合利回り表示、編集、削除、自動取得（`key` を付与し、ウォッチリストでは `costYieldLabel` / `referenceNote` で試算基準を明示） |
| `StockPriceChart` | `src/components/stock-price-chart.tsx` | 価格推移・売買タイミング埋め込みチャート（平均取得単価＋目標株価・見直しライン・目標買値の水平参照ライン描画・トグル対応） |
| `DividendSafetySection` | `src/components/dividend-safety-section.tsx` | 配当の安全性（履歴ベース: 連続増配・減配回数・年平均増配率・年別配当推移）。詳細モーダル §7「配当情報」ブロック内に両画面共通で配置 |
| `BuySimulatorSection` | `src/components/buy-simulator-section.tsx` | 買い増し・ナンピン／新規購入シミュレーター（株数/予算指定、想定単価、口座区分、平均取得単価・配当・構成比・NISA残枠・優待条件達成試算）。詳細モーダル §8 直後に配置 |
| `StockCompareModal` | `src/components/stock-compare-modal.tsx` | 保有銘柄・ウォッチリストを横断して 2〜4 銘柄を比較する横並び比較モーダル（正規化価格推移・利回り・優待・配当安全性・52週レンジ） |
| `StockRecentTradesSection` | `src/components/stock-detail-parts.tsx` | 直近売買記録リスト（日付・売買区分・数量×単価・受渡金額、全件リンク付き） |
| `useBodyScrollLock` | `src/lib/use-body-scroll-lock.ts` / `src/lib/modal-history.ts` | モーダル・ダイアログ共通の背景スクロールロック（参照カウント）、最前面 `Esc` キー閉じ、およびブラウザバック時のモーダル閉じ（積み重ね対応・内部 `<Link>` 遷移保護） |

---

## 3. 一覧カードの標準レイアウト

- コンテナ: `rounded-xl border border-hairline bg-card p-4 shadow-2xs`（到達・接近強調のみ `border-emerald-300` / `border-amber-200` 等で差し替え）
- 上段: `flex items-start justify-between gap-3`
  - 左: `StockIdentityBadges`（`size="card"`）＋ 銘柄名（`mt-1 line-clamp-2 text-sm font-bold text-ink`）
  - 右: 主数値（`text-sm font-bold text-ink`）＋ 副数値（`mt-0.5 text-xs font-semibold`）
- 中段: 3列指標ボックス（`tabular-nums mt-3 grid grid-cols-3 gap-2 rounded-lg bg-subtle/60 p-2.5 text-xs`）
  - ラベル: `text-[10px] text-ink-muted`
  - 値: `mt-0.5 font-semibold`

---

## 4. 詳細モーダルの標準セクション順序

保有中銘柄・ウォッチリストの両詳細モーダルは、以下の **1〜10 の順序** を守って配置します（該当しない項目は省略可）。

1. **ヘッダー**（`StockDetailHeader`）
2. **主要 KPI サマリーボックス**（`mt-4 rounded-xl bg-subtle/70 p-4`）
3. **外部サイトリンク**（`ExternalStockLinks`）
4. **状態固有の補助パネル**（保有: 米国株の為替損益内訳・口座別内訳 / ウォッチ: ウォッチメモ）
5. **銘柄投資ノート**（`SymbolNoteSection`・インライン編集対応）
6. **価格推移・売買タイミング**（`mt-5 border-t border-hairline pt-4` ＋ `StockPriceChart`）
7. **配当情報**（`mt-5 border-t border-hairline pt-4` ＋ 3列 `rounded-xl bg-subtle/60 p-3 text-xs` ＋ `/dividends` リンク）
8. **株主優待・総合利回り**（`item.market === "JP"` 時、`YutaiSection`）＋ **買い増し・新規購入シミュレーター**（`BuySimulatorSection`）
9. **メタ情報一覧**（`dl.tabular-nums.mt-4.divide-y.divide-hairline.text-sm`）
10. **この銘柄の直近売買記録**（`StockRecentTradesSection`）

---

## 5. 今後の追加開発チェックリスト

新しい項目や機能を銘柄カード・詳細モーダルに追加する際は、PR 作成前に以下を確認してください。

- [ ] **片方だけに追加していないか？**（保有銘柄・ウォッチリストの両方に適用すべき情報・機能ではないか検討し、原則両方へ同時反映する）
- [ ] **共通コンポーネントを優先利用・拡張したか？**（`stock-detail-parts.tsx` や `symbol-note-section.tsx` 等に統合し、コピペ実装を避ける）
- [ ] **データストアを共有できるか？**（`symbolKey = getDividendSymbolKey(...)` で共有し、「保有へ登録」後にデータがそのまま引き継がれる設計にする）
- [ ] **固有情報のみ差分になっているか？**（保有固有＝取得単価/数量/口座/損益、ウォッチ固有＝目標買値/乖離/ウォッチメモ）
- [ ] **Android 等モバイルブラウザで URL バー表示時にモーダル上部が隠れないか？**（ブラウザ表示時は外側ダイアログに `h-dvh overflow-hidden pt-[calc(env(safe-area-inset-top,0px)+1rem)]`、内側シートに `vh` ではなく `max-h-[min(100%,85dvh)] sm:max-h-[90dvh]` と下部セーフエリア余白を使用。PWA `standalone` 時（`@custom-variant standalone`）はモバイルで `max-sm:standalone:pt-[calc(env(safe-area-inset-top,0px)+0.5rem)]` / `max-sm:standalone:max-h-[min(100%,96dvh)]`（モバイル専用シートは `standalone:`）に拡大する）
- [ ] **プライバシーマスク・ダークモード・モバイル表示に対応しているか？**
- [ ] **`npm test` / `npm run lint` / `npm run build` がすべて通っているか？**

---

## 6. 補足: ウォッチリスト固有のシグナル・スクリーニング

- 52週高値/安値圏・25日線・前日比急変動のアラート（`src/lib/watchlist-alerts.ts`）とスクリーニング条件（`src/lib/watchlist-screening.ts`）は、目標買値という「ウォッチ固有情報」を起点とした機能のため、現状ウォッチリストのみに表示します。保有銘柄にも展開する場合は、同じ `computeWatchlistAlerts` を再利用してください。
- 損益色は `text-gain` / `text-loss` / `bg-gain-bg` / `bg-loss-bg` のトークンを必ず使用し、`text-emerald-*` / `text-rose-*` を損益表現に直書きしないでください（損益の配色切替が効かなくなります）。
