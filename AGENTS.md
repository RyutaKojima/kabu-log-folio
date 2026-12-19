# AI エージェント開発・PR作成ワークフロールール

本ドキュメントは、`kabu-log-folio` で AI エージェントが実装・修正・ドキュメント更新を行う際の共通ルールです。単一の信頼できる情報源（Single Source of Truth）としてリポジトリルートに配置しています。

## 1. 基本方針（実装から PR 作成までの自律完遂）

- 機能追加・バグ修正・リファクタリング・ドキュメント更新など、ファイル変更を伴う依頼を受けた場合、ユーザーから「PR 不要」「ローカル確認のみ」「コミットしない」などの明示的な指示がない限り、以下のフローを **都度確認せず自律的に完遂** します。
  1. 作業ブランチ作成
  2. 実装・テスト・必要に応じたドキュメント更新
  3. 品質ゲート検証（`npm run lint` / `npm test` / `npm run build`）
  4. コミット
  5. リモートへの push
  6. GitHub Pull Request（PR）の作成
  7. PR URL・ブランチ名・変更の要点・検証結果の報告
- 質問・調査・設計相談・レビューのみなど、ファイル変更を伴わない依頼ではブランチ作成・コミット・PR 作成を行いません。
- **PR の自動マージは禁止** です。マージはユーザーから明示的な指示があった場合のみ実施します。

## 2. Git・ブランチ運用ルール

- `main` ブランチへの直接コミット・直接 push は禁止します。
- 作業開始前に `git status` と `origin/main` との差分を確認し、最新の `main` から作業ブランチを作成します（すでに当該タスク用の作業ブランチにいる場合はそのまま継続します）。
  ```bash
  git status -s
  git fetch origin main
  git checkout -b <type>/<kebab-case-summary> origin/main
  ```
- ブランチ命名規則: `<type>/<kebab-case-summary>`
  - `feat/` : 機能追加
  - `fix/` : バグ修正
  - `refactor/` : リファクタリング
  - `docs/` : ドキュメント更新
  - `test/` : テスト追加・修正
  - `chore/` : 依存関係・設定・雑務

## 3. 実装・テスト・ドキュメント同期ルール

- **UI 統一ポリシーの遵守**: 保有中銘柄（`src/components/holdings-view.tsx`）またはウォッチリスト（`src/components/watchlist-panel.tsx`）のカード・詳細モーダル・機能を変更する場合は、必ず `docs/ui-consistency-policy.md` を参照・遵守します。
- **テストの追加・更新**: `src/lib/` 等のロジックを追加・変更した場合は、原則として Vitest テスト（`src/lib/__tests__/*.test.ts`）を追加・更新します。
- **ドキュメントの同期**: 仕様・共通コンポーネント・開発運用に変更があれば、必要に応じて `docs/ui-consistency-policy.md` や `README.md` も同じ PR 内で更新します。
- **機密・不要ファイルの除外**: `.env`、認証情報・トークン、一時ファイル・ビルド生成物をコミットに含めないでください。

## 4. PR 作成前の必須品質ゲート（CI と同一）

コミット・push・PR 作成の前に、`.github/workflows/ci.yml` と同一の以下 3 コマンドをすべて実行し、すべてパスさせてください。

```bash
npm run lint
npm test
npm run build
```

- 失敗した場合は原因を修正し、再度パスするまで実行します。
- 実行したコマンドの結果（テストファイル数・件数、lint / build の成否）は PR 本文の「検証結果」にそのまま記載します。

## 5. コミット規約

- Conventional Commits 形式 + 日本語の簡潔な要約を使用します。
  - 形式: `<type>: <日本語の要約>`
  - 例: `feat: 一覧の利回り表示を総合利回りと配当利回りのみで切替可能に`
  - 利用する type: `feat` / `fix` / `refactor` / `docs` / `test` / `chore`
- コミット前に `git status` および `git diff --staged` で意図しない変更や不要ファイルが含まれていないことを確認します。

## 6. Push & PR 作成手順

1. リモートへ push します。
   ```bash
   git push -u origin <branch-name>
   ```
2. `.github/pull_request_template.md` の構成（`## 概要` / `## 変更内容` / `## 検証結果`）に従い、`main` をベースブランチとして PR を作成します。
   ```bash
   gh pr create \
     --base main \
     --title "<type>: <日本語の要約>" \
     --body "<テンプレートに沿った本文>"
   ```
3. 同一ブランチの PR が既に存在する場合は、新規作成せず追加コミットを push し、必要に応じて `gh pr edit` で本文を更新します。
4. PR 本文の「検証結果」には、実際に実行したコマンドと結果（例: `npm test: 14 files / 85 tests passed`、`npm run lint: passed`、`npm run build: passed`）を明記します。
5. 最終報告には以下を必ず含めます。
   - PR の URL
   - 作業ブランチ名
   - 変更の要点
   - 検証結果（lint / test / build）

## 7. 自律実行を中断してユーザーへ確認・報告すべき条件

以下のいずれかに該当する場合は、無理に進行・回避せず中断して状況をユーザーへ報告・確認します。

- 要件に重大な曖昧さがある、または破壊的変更（既存 `localStorage` / `IndexedDB` データの互換性破壊、大きな設計分岐など）を伴う場合。
- 認証・権限・ネットワーク等の理由で `git push` や `gh pr create` が失敗した場合（ローカルのブランチとコミットは削除せず保持し、失敗原因と手動実行用コマンドを報告します）。
- 今回の変更と無関係な既存エラーにより、必須品質ゲート（`lint` / `test` / `build`）を通せない場合。
