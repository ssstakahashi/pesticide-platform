# pesticide-platform

FAMIC 農薬登録情報にもとづく農薬検索・使用回数検証プラットフォーム（Turborepo + pnpm モノレポ）。

| パス                    | 内容                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| `apps/web`              | 検索フロントエンド（React + Vite + TanStack Router/Query/Table + shadcn/ui → Firebase Hosting） |
| `apps/api`              | API（Hono + @hono/zod-openapi + Drizzle → 自社 Ubuntu / PM2 / Cloudflare Tunnel）               |
| `packages/api-contract` | Zod スキーマ・OpenAPI ルート定義・OpenAPI から生成した型                                        |
| `packages/db`           | Drizzle スキーマ・マイグレーション（pg_trgm / 検索関数）・FAMIC 同期バッチ                      |
| `packages/collector`    | 検証用データ（公式ページ・PDF資料・商品画像）の収集・自動検証 bot                               |
| `infra`                 | PM2 / Cloudflare Tunnel / Docker(PostgreSQL) の設定例                                           |

## セットアップ

```bash
pnpm install
cp packages/db/.env.example packages/db/.env
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
cp packages/collector/.env.example packages/collector/.env

pnpm db:migrate               # 未適用のマイグレーションのみ適用（履歴は drizzle.__pesticide_platform_migrations）
pnpm dev                      # web: http://localhost:5173 / api: http://localhost:8790
```

接続先は既存の PostgreSQL `agri` DB の public スキーマです（データ投入済み・他プロジェクトと共有）。

- `agri` ではテーブルと `search_agr_pesticides` が既存のため、0000〜0002 は適用済みとして記録し、0003（補助関数）以降を適用しています
- 取込記録と照合記録（0007）も、同じ `pnpm db:migrate` で未適用分だけ入ります。本番データベースへの適用はこのリポジトリの操作では行いません
- `pnpm db:seed` は空の DB 専用です（実データが入っている DB では中断します）
- 空の DB から作る場合: `createdb <name>` → `DATABASE_URL` を変更 → `pnpm db:migrate && pnpm db:seed`

## API

- `GET /api/pesticides/search?crop=すいか&pest=アブラムシ&category=殺虫` … 上位分類（果菜類・野菜類）の登録・除外作物を考慮した適用検索
- `GET /api/{pesticides|crops|pests}/suggest?q=...` … pg_trgm によるインクリメンタルサーチ
- `GET /api/pesticides/{registrationNumber}` … 農薬詳細
- `GET /api/dataset` … 直近の FAMIC 取り込み（ファイル名・時点・sha256・件数）。未取込なら各項目は null
- `POST /api/verify` … 散布履歴から本剤・有効成分ごとの残り使用回数を判定（要 Bearer 認証）
- `GET /api/pesticides/{registrationNumber}/assets` … 採用済みの公式ページ・PDF資料・商品画像（最大5枚）
- `GET /api/files/{document|image}/{id}?exp=&sig=` … 保存ファイルの取得（上記などが返す署名付きURLのみ有効）
- `/api/admin/collection/*` … 収集データのレビュー・候補URL登録・巡回の優先実行・公式ドメイン設定・集計（要 Bearer 認証）
- `GET /api/admin/collection/unverified?limit=20` … 公式ページが無く探索も未了の農薬を登録番号順に最大20件（要 Bearer 認証）
- `POST /api/admin/collection/unverified/checked` … 候補URLが無かった農薬を探索済みにし、次回の未検証一覧から外す（要 Bearer 認証）
- `GET /api/admin/verifications` … 登録情報・適用・公式資料の照合記録（結果・対象・失効・登録番号で絞れる。要 Bearer 認証）
- `POST /api/admin/verifications` … 照合記録を追加する（要 Bearer 認証）
- `GET /api/admin/verifications/summary` … 一致・不一致・要確認・未照合の農薬数（要 Bearer 認証）
- `GET /api/admin/health/pipeline` … 収集 bot・要確認の滞留・未検証の公式ページ総数・直近の FAMIC 取込・照合の集計（要 Bearer 認証。監視 bot の毎日の確認用）
- `GET /api/me` … ログイン中の利用者（匿名を含む）と記録件数（Firebase の ID トークンが必要）
- `/api/me/seasons`・`/api/me/seasons/{id}/records`・`/api/me/records/{id}` … 作付けと散布記録の CRUD
- `POST /api/me/seasons/{id}/verify` … 保存済みの散布記録から残り使用回数を判定
- `POST /api/me/merge` … 匿名ユーザーの記録を、ログインした既存アカウントへ移す
- `GET /doc` … OpenAPI 3.1 JSON / `GET /ui` … Swagger UI

### 呼び出し方

- モノレポ内の TypeScript アプリ: `hc<AppType>()`（`import type { AppType } from '@pesticide/api/rpc'`）
- 別リポジトリ・他言語のアプリ: `/doc` の OpenAPI から型やクライアントを生成する
  - `pnpm openapi:generate` で `apps/api/openapi.json` と `packages/api-contract/src/generated/openapi.d.ts` を更新

### 認証

`POST /api/verify` と `/api/admin/*` は `Authorization: Bearer <token>` が必要です。トークンは次のいずれかです。

- `API_KEYS` … 社内用。管理APIも使える。連携先には渡さない
- 連携アプリの APIキー（`ppk_` で始まる）… 登録したアプリだけが、許可された範囲で検索と使用回数検証を呼べる
- Firebase Auth の ID トークン（`FIREBASE_PROJECT_ID` を設定）

`AUTH_MODE=disabled` はローカル開発専用です。

- `/api/admin/*` は社内の APIキーか、`ADMIN_UIDS` に含まれる登録済みの Firebase ユーザーだけが使えます（匿名ログインも連携アプリの鍵も不可）。Web の「収集データ確認」も、この利用者のときだけ表示します
- `/api/me/*` は Firebase のユーザー（匿名を含む）だけが使えます。`AUTH_MODE=disabled` のときは固定の `dev-user` として動きます
- 農薬検索・候補・詳細と作物・病害虫の候補は、いままでどおり鍵なしで呼べます。連携アプリの鍵を付けると、そのアプリの利用範囲と1分あたりの上限が適用されます

### 連携アプリへの公開

他の農業日誌アプリへ渡せるのは、農薬の検索・候補・詳細、作物・病害虫の候補、使用回数検証です。散布記録、管理API、収集した公式ページ・PDF・画像は公開しません。

アプリごとに鍵を発行します。データベースには SHA-256 だけを保存し、完全な鍵は発行時の一度だけ表示します。停止したアプリと、失効または期限切れの鍵は使えません。

```bash
pnpm clients:create -- --name "○○日誌" --slug example-diary --scopes catalog:read,verify:use --origins https://diary.example --rate 120
pnpm clients:revoke -- --slug example-diary          # アプリを停止
pnpm clients:revoke -- --key-id <鍵のUUID>            # 鍵だけ失効
```

- `catalog:read` … `GET /api/pesticides/search`、`/suggest`、`/{登録番号}` と `GET /api/crops/suggest`、`GET /api/pests/suggest`
- `verify:use` … `POST /api/verify`
- `--origins` … ブラウザから検索APIを読むオリジン。空ならサーバーからの呼び出しだけを想定し、CORS は増やしません
- 同じ操作は管理者向けの `/api/admin/clients` でもできます（社内の APIキー、または `ADMIN_UIDS` のユーザー）

呼び出しは `Authorization: Bearer <発行した鍵>` です。鍵は連携アプリのサーバーに置き、ブラウザへ埋め込まないでください。

### 匿名ログインと散布記録

Web は初回アクセス時に Firebase の匿名ログインを行い、登録しなくても散布記録を保存できます。
Google またはメールアドレスで登録すると、同じ uid のまま記録が引き継がれます。既存アカウントにログインした場合は `POST /api/me/merge` で記録を移します。

- Firebase コンソール > Authentication > ログイン方法 で「匿名」「Google」「メール/パスワード」を有効にする
- Authentication > 設定 > 承認済みドメイン に Hosting のドメインを追加する
- Web の `.env`（本番は `.env.production`）に `VITE_FIREBASE_*` を設定する。未設定ならログインせずに動く
- `pnpm users:cleanup -- [--days 90] [--dry-run]` … 最終利用から一定日数たち、記録の無い匿名ユーザーを `app_users` から削除する（Firebase 側の匿名アカウントは残る）

## FAMIC データ同期

```bash
pnpm famic:diff -- ./famic.zip                         # DB と項目ごとに比較（書き込まない）
pnpm famic:diff -- ./famic.zip --out ./famic-reports   # Markdown と JSON の出力先
pnpm famic:sync -- --dry-run ./famic.zip               # 取込内容の確認（ロールバック）
pnpm famic:sync -- ./famic.zip                         # 差分 Upsert。取込記録を残す
pnpm famic:sync -- --expire ./famic.zip                # データに無い登録番号（失効）を削除
```

- ZIP/CSV のパスまたは URL を指定（`famic:sync` は省略時 `FAMIC_SOURCES`）。Shift_JIS / UTF-8 は自動判定
- CSV の列名は `packages/db/src/famic/mapping.ts` で対応付け。作物階層と有効成分の RAC コードは
  `crop-hierarchy.ts` / `ingredient-meta.ts` で補完
- 適用ルールの ID は、登録番号・作物・病害虫・希釈倍数・使用時期などから決まる。これらが変わると別 ID になり、古い行は削除される。散布液量・本剤の使用回数・有効成分の総使用回数・くん蒸条件は ID に含まれず、同じ ID のまま上書きされる
- そのため **定期実行はしない**。手動の `famic:sync` も、既存の `agr_usage_rules.id` を参照している場合は実行しない
- 毎月、新しい FAMIC ファイルを `pnpm famic:diff` で比べる。データベースは更新されない。`famic-diff.md`（人が読む差分）と `famic-diff.json`（同じ内容の JSON）が出る。標準の出力先は `famic-diff-reports/`
- 内容を確認したうえで `pnpm famic:sync` を実行すると、`agr_famic_imports` にファイル名・時点・取得時刻・sha256・新規/変更/ファイルに無い件数を残す。`--dry-run` では残さない
- その取り込みで登録情報か適用が変わった農薬の照合記録は失効になる。公開画面の末尾には、ファイル名から読めた時点（無ければ取込日）を小さく出す

## 登録情報の照合

管理者の「収集データ確認」（`/review`）に「登録情報の照合」がある。登録番号ごとに、登録情報・適用・使用方法・公式資料のどれを、どの出典（FAMIC の取込 ID、URL、sha256）と照合し、一致・不一致・要確認のどれだったかを残す。収集データの承認・却下や、公式ページが無い農薬の未検証一覧とは別の記録です。

監視 bot は `GET /api/admin/health/pipeline` を毎日見る。収集 bot の最終実行、実行待ちと失敗、要確認の件数と最古の経過秒、公式ページ未検証の総数（20件の上限なし）、直近の FAMIC 取込、照合の集計だけを返す。

## 検証用データの収集 bot

農薬ごとに、製造会社の公式製品ページ・仕様書などの PDF・商品画像（最大5枚）を少しずつ収集し、ルールベースで自動検証します。

```bash
pnpm collect -- --reg 23623                                   # 1件だけ収集
pnpm collect -- --reg 23623 --url https://example.co.jp/p/1   # 候補URLを指定して収集
pnpm collect -- --batch 10                                    # 実行時期が来た農薬を10件処理
pnpm --filter @pesticide/collector collector:cron              # 定期実行（COLLECTOR_CRON, 既定は毎時15分）
```

1. URL の発見: 既存の候補（管理画面で登録した URL）＋ Web 検索 API（`SEARCH_PROVIDER=google_cse|brave`）
   - 検索 API を設定しない（`none`）場合は、管理画面で登録した候補 URL のみを巡回します
2. 取得: robots.txt を守り、同一ホストへは `COLLECTOR_HOST_INTERVAL_MS` 間隔でアクセス（社内・プライベート IP へのアクセスは拒否）
3. 検証: 公式ドメイン・登録番号・農薬名・製造会社名の一致をスコア化し、`AUTO_APPROVE_SCORE`（既定90）以上は自動採用、それ未満は「要確認」
4. 確認: 管理者だけが見られる Web の「収集データ確認」（`/review`）で承認・却下。公式ページを承認するとそのドメインを製造会社の公式ドメインとして学習し、
   以降は同じ会社の資料が自動採用されやすくなります
5. 再巡回: 成功した農薬は `COLLECTOR_RECHECK_DAYS` 日後、失敗した農薬は 1時間〜最大7日の間隔で再試行

ファイルは `STORAGE_DIR/pesticides/{登録番号}/{documents|images}/{sha256}.{ext}` に保存され、API の署名付き URL
（`FILE_URL_SECRET`, 有効期間 `FILE_URL_TTL_SECONDS`）で配信します。API と collector の `STORAGE_DIR` は同じ場所を指定してください。
PDF の本文抽出（unpdf）には Node.js 24 以上が必要です。

> 収集した PDF・画像の著作権は各製造会社にあります。社内での検証・確認用途にとどめ、外部公開する場合は各社の利用規約を確認してください。

## デプロイ

```bash
pm2 start infra/ecosystem.config.cjs           # API + 収集 bot
bun run deploy                                 # build → commit → push → Firebase Hosting
```

`apps/web/.env` の `VITE_*` は Hosting 用ビルドに埋め込まれます。本番ビルドだけ変える値は `.env.production`、デプロイ先プロジェクトだけ変える値は `.env.<プロジェクトID>` に書きます。プロジェクトは `FIREBASE_PROJECT_ID`（空なら `.firebaserc`）です。

API は `127.0.0.1` で待ち受けるため、外部公開は Cloudflare Tunnel（`infra/cloudflared/config.example.yml`）経由で行います。
