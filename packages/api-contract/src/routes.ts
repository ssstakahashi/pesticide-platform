import { createRoute, z } from '@hono/zod-openapi';
import {
  CandidateUrlRequestSchema,
  CollectionStatsSchema,
  EnqueueJobRequestSchema,
  ErrorSchema,
  FileParamsSchema,
  FileQuerySchema,
  ManufacturerDomainsRequestSchema,
  ManufacturerDomainsSchema,
  MarkPageFinderCheckedRequestSchema,
  MarkPageFinderCheckedResponseSchema,
  PesticideAssetsSchema,
  ReviewActionRequestSchema,
  ReviewActionResponseSchema,
  ReviewListQuerySchema,
  ReviewListResponseSchema,
  UnverifiedPesticidesQuerySchema,
  UnverifiedPesticidesResponseSchema,
  ContentVerificationCreateSchema,
  ContentVerificationListQuerySchema,
  ContentVerificationListResponseSchema,
  ContentVerificationRecordSchema,
  ContentVerificationSummarySchema,
  FamicDatasetSchema,
  PipelineHealthSchema,
  PesticideDetailParamsSchema,
  PesticideDetailSchema,
  PesticideSearchQuerySchema,
  PesticideSearchResponseSchema,
  SuggestQuerySchema,
  SuggestResponseSchema,
  VerifyRequestSchema,
  VerifyResponseSchema,
  ApiClientKeyParamsSchema,
  ApiClientListResponseSchema,
  ApiClientSchema,
  CreateApiClientRequestSchema,
  CreateApiClientResponseSchema,
  CropSeasonInputSchema,
  CropSeasonListResponseSchema,
  CropSeasonSchema,
  IdParamsSchema,
  IssueApiClientKeyRequestSchema,
  IssuedApiClientKeySchema,
  MeSchema,
  MergeAccountRequestSchema,
  MergeAccountResponseSchema,
  RevokeApiClientKeyResponseSchema,
  SeasonVerifyRequestSchema,
  SprayRecordCreateRequestSchema,
  SprayRecordListResponseSchema,
  UpdateApiClientRequestSchema,
} from './schemas';

const json = <T>(schema: T, description: string) => ({
  content: { 'application/json': { schema } },
  description,
});

export const BEARER_SECURITY_SCHEME = 'Bearer';

/** 鍵なしでも呼べる。Bearer を付けた場合は連携アプリの利用範囲と上限を適用する */
const optionalBearerSecurity: { [name: string]: string[] }[] = [{}, { [BEARER_SECURITY_SCHEME]: [] }];
const catalogAuthDescription =
  '認証なしで呼び出せる。連携アプリの APIキー（catalog:read）を付けると、そのアプリの呼び出し上限が適用される。';

export const searchPesticidesRoute = createRoute({
  method: 'get',
  path: '/search',
  tags: ['pesticides'],
  summary: '作物・病害虫・用途から適用可能な農薬を検索（上位分類の登録も含む）',
  description: catalogAuthDescription,
  security: optionalBearerSecurity,
  request: { query: PesticideSearchQuerySchema },
  responses: {
    200: json(PesticideSearchResponseSchema, '検索結果'),
    400: json(ErrorSchema, '入力エラー'),
  },
});

export const suggestPesticidesRoute = createRoute({
  method: 'get',
  path: '/suggest',
  tags: ['pesticides'],
  summary: '農薬名のあいまい検索（pg_trgm によるインクリメンタルサーチ）',
  description: catalogAuthDescription,
  security: optionalBearerSecurity,
  request: { query: SuggestQuerySchema },
  responses: {
    200: json(SuggestResponseSchema, '候補一覧'),
    400: json(ErrorSchema, '入力エラー'),
  },
});

export const getPesticideRoute = createRoute({
  method: 'get',
  path: '/{registrationNumber}',
  tags: ['pesticides'],
  summary: '登録番号から農薬の基本情報と有効成分を取得',
  description: catalogAuthDescription,
  security: optionalBearerSecurity,
  request: { params: PesticideDetailParamsSchema },
  responses: {
    200: json(PesticideDetailSchema, '農薬詳細'),
    400: json(ErrorSchema, '入力エラー'),
    404: json(ErrorSchema, '該当なし'),
  },
});

export const suggestCropsRoute = createRoute({
  method: 'get',
  path: '/suggest',
  tags: ['crops'],
  summary: '作物名のあいまい検索（別名・ひらがな/カタカナ表記ゆれ対応）',
  description: catalogAuthDescription,
  security: optionalBearerSecurity,
  request: { query: SuggestQuerySchema },
  responses: {
    200: json(SuggestResponseSchema, '候補一覧'),
    400: json(ErrorSchema, '入力エラー'),
  },
});

export const suggestPestsRoute = createRoute({
  method: 'get',
  path: '/suggest',
  tags: ['pests'],
  summary: '病害虫・雑草名のあいまい検索',
  description: catalogAuthDescription,
  security: optionalBearerSecurity,
  request: { query: SuggestQuerySchema },
  responses: {
    200: json(SuggestResponseSchema, '候補一覧'),
    400: json(ErrorSchema, '入力エラー'),
  },
});

export const getPesticideAssetsRoute = createRoute({
  method: 'get',
  path: '/{registrationNumber}/assets',
  tags: ['pesticides'],
  summary: '採用済みの検証用データ（製造会社の公式ページ・PDF資料・商品画像）を取得',
  request: { params: PesticideDetailParamsSchema },
  responses: {
    200: json(PesticideAssetsSchema, '検証用データ'),
    400: json(ErrorSchema, '入力エラー'),
    404: json(ErrorSchema, '該当なし'),
  },
});

export const getFileRoute = createRoute({
  method: 'get',
  path: '/{type}/{id}',
  tags: ['files'],
  summary: '保存済みの PDF・画像を取得（署名付きURLのみ有効）',
  request: { params: FileParamsSchema, query: FileQuerySchema },
  responses: {
    200: {
      description: 'ファイル本体',
      content: {
        'application/pdf': { schema: z.string().openapi({ format: 'binary' }) },
        'image/*': { schema: z.string().openapi({ format: 'binary' }) },
      },
    },
    400: json(ErrorSchema, '入力エラー'),
    403: json(ErrorSchema, '署名が不正、または期限切れ'),
    404: json(ErrorSchema, '該当なし'),
  },
});

const adminSecurity = [{ [BEARER_SECURITY_SCHEME]: [] }];
const adminErrors = {
  400: json(ErrorSchema, '入力エラー'),
  401: json(ErrorSchema, '認証エラー'),
  403: json(ErrorSchema, '権限エラー'),
};

export const listReviewItemsRoute = createRoute({
  method: 'get',
  path: '/review',
  tags: ['admin'],
  summary: '収集データのレビュー一覧（既定は要確認のみ、スコアの高い順）',
  security: adminSecurity,
  request: { query: ReviewListQuerySchema },
  responses: { 200: json(ReviewListResponseSchema, 'レビュー対象'), ...adminErrors },
});

export const reviewItemRoute = createRoute({
  method: 'post',
  path: '/review',
  tags: ['admin'],
  summary: '収集データを承認・却下（公式ページの承認時は製造会社の公式ドメインとして学習）',
  security: adminSecurity,
  request: { body: { content: { 'application/json': { schema: ReviewActionRequestSchema } }, required: true } },
  responses: {
    200: json(ReviewActionResponseSchema, '更新結果'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const addCandidateUrlRoute = createRoute({
  method: 'post',
  path: '/candidates',
  tags: ['admin'],
  summary: '公式ページの候補URLを登録し、次回の bot 実行で優先的に検証させる',
  security: adminSecurity,
  request: { body: { content: { 'application/json': { schema: CandidateUrlRequestSchema } }, required: true } },
  responses: {
    200: json(z.object({ url: z.string() }), '登録したURL'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const enqueueJobRoute = createRoute({
  method: 'post',
  path: '/jobs',
  tags: ['admin'],
  summary: '指定した農薬の収集を次回の bot 実行で最優先にする',
  security: adminSecurity,
  request: { body: { content: { 'application/json': { schema: EnqueueJobRequestSchema } }, required: true } },
  responses: {
    200: json(z.object({ registrationNumber: z.string(), queued: z.literal(true) }), '登録結果'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const putManufacturerDomainsRoute = createRoute({
  method: 'put',
  path: '/domains',
  tags: ['admin'],
  summary: '製造会社（登録者）の公式ドメインを設定（自動検証の基準になる）',
  security: adminSecurity,
  request: {
    body: { content: { 'application/json': { schema: ManufacturerDomainsRequestSchema } }, required: true },
  },
  responses: { 200: json(ManufacturerDomainsSchema, '設定結果'), ...adminErrors },
});

export const listUnverifiedPesticidesRoute = createRoute({
  method: 'get',
  path: '/unverified',
  tags: ['admin'],
  summary: '公式ページの検証が始まっていない農薬を登録番号順に取得',
  description:
    '公式ページが1件もなく、探索 bot が未確認の農薬だけを登録番号の昇順で返す。採用済み・確認待ち・却下済みのページがある農薬、および探索済みの農薬は含まない。',
  security: adminSecurity,
  request: { query: UnverifiedPesticidesQuerySchema },
  responses: { 200: json(UnverifiedPesticidesResponseSchema, '未検証の農薬'), ...adminErrors },
});

export const markPageFinderCheckedRoute = createRoute({
  method: 'post',
  path: '/unverified/checked',
  tags: ['admin'],
  summary: '候補URLが無かった農薬を探索済みにする',
  description: '次回の未検証一覧から外す。候補URLを登録できた農薬には使わない。',
  security: adminSecurity,
  request: {
    body: { content: { 'application/json': { schema: MarkPageFinderCheckedRequestSchema } }, required: true },
  },
  responses: {
    200: json(MarkPageFinderCheckedResponseSchema, '記録結果'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const getCollectionStatsRoute = createRoute({
  method: 'get',
  path: '/stats',
  tags: ['admin'],
  summary: '収集状況の集計',
  security: adminSecurity,
  responses: {
    200: json(CollectionStatsSchema, '集計'),
    401: json(ErrorSchema, '認証エラー'),
    403: json(ErrorSchema, '権限エラー'),
  },
});

export const verifyRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['verify'],
  summary: '散布履歴から「本剤」「有効成分ごと」の残り使用回数を判定',
  description: '社内の APIキー、Firebase の ID トークン、または verify:use を持つ連携アプリの APIキーが必要。',
  security: [{ [BEARER_SECURITY_SCHEME]: [] }],
  request: {
    body: { content: { 'application/json': { schema: VerifyRequestSchema } }, required: true },
  },
  responses: {
    200: json(VerifyResponseSchema, '判定結果'),
    400: json(ErrorSchema, '入力エラー'),
    401: json(ErrorSchema, '認証エラー'),
    403: json(ErrorSchema, '権限エラー'),
  },
});

const userSecurity = [{ [BEARER_SECURITY_SCHEME]: [] }];
const userErrors = {
  400: json(ErrorSchema, '入力エラー'),
  401: json(ErrorSchema, '認証エラー'),
  403: json(ErrorSchema, 'Firebase のユーザーではない'),
};
const jsonBody = <T>(schema: T) => ({ body: { content: { 'application/json': { schema } }, required: true } });

export const getMeRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['me'],
  summary: 'ログイン中の利用者（匿名を含む）を登録・更新し、記録件数を返す',
  security: userSecurity,
  responses: { 200: json(MeSchema, '利用者'), ...userErrors },
});

export const listSeasonsRoute = createRoute({
  method: 'get',
  path: '/seasons',
  tags: ['me'],
  summary: '作付けの一覧（作期の新しい順）',
  security: userSecurity,
  responses: { 200: json(CropSeasonListResponseSchema, '作付け一覧'), ...userErrors },
});

export const createSeasonRoute = createRoute({
  method: 'post',
  path: '/seasons',
  tags: ['me'],
  summary: '作付けを作成',
  security: userSecurity,
  request: jsonBody(CropSeasonInputSchema),
  responses: { 200: json(CropSeasonSchema, '作成した作付け'), ...userErrors },
});

export const updateSeasonRoute = createRoute({
  method: 'put',
  path: '/seasons/{id}',
  tags: ['me'],
  summary: '作付けを更新',
  security: userSecurity,
  request: { params: IdParamsSchema, ...jsonBody(CropSeasonInputSchema) },
  responses: { 200: json(CropSeasonSchema, '更新した作付け'), ...userErrors, 404: json(ErrorSchema, '該当なし') },
});

export const deleteSeasonRoute = createRoute({
  method: 'delete',
  path: '/seasons/{id}',
  tags: ['me'],
  summary: '作付けと、その散布記録を削除',
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    200: json(z.object({ id: z.string(), deleted: z.literal(true) }), '削除結果'),
    ...userErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const listRecordsRoute = createRoute({
  method: 'get',
  path: '/seasons/{id}/records',
  tags: ['me'],
  summary: '作付けの散布記録（散布日の古い順）',
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    200: json(SprayRecordListResponseSchema, '散布記録'),
    ...userErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const createRecordsRoute = createRoute({
  method: 'post',
  path: '/seasons/{id}/records',
  tags: ['me'],
  summary: '作付けに散布記録を追加（複数件まとめて登録できる）',
  security: userSecurity,
  request: { params: IdParamsSchema, ...jsonBody(SprayRecordCreateRequestSchema) },
  responses: {
    200: json(SprayRecordListResponseSchema, '追加した散布記録'),
    ...userErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const deleteRecordRoute = createRoute({
  method: 'delete',
  path: '/records/{id}',
  tags: ['me'],
  summary: '散布記録を削除',
  security: userSecurity,
  request: { params: IdParamsSchema },
  responses: {
    200: json(z.object({ id: z.string(), deleted: z.literal(true) }), '削除結果'),
    ...userErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const verifySeasonRoute = createRoute({
  method: 'post',
  path: '/seasons/{id}/verify',
  tags: ['me'],
  summary: '保存済みの散布記録から残り使用回数を判定',
  security: userSecurity,
  request: { params: IdParamsSchema, ...jsonBody(SeasonVerifyRequestSchema) },
  responses: { 200: json(VerifyResponseSchema, '判定結果'), ...userErrors, 404: json(ErrorSchema, '該当なし') },
});

export const getFamicDatasetRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['dataset'],
  summary: '直近の FAMIC 取り込み（データの時点）',
  description: '認証不要。取り込みが一度も無ければ各項目は null。',
  responses: { 200: json(FamicDatasetSchema, '直近の取込記録') },
});

export const listContentVerificationsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['admin'],
  summary: '登録情報・適用・公式資料の照合記録',
  security: adminSecurity,
  request: { query: ContentVerificationListQuerySchema },
  responses: { 200: json(ContentVerificationListResponseSchema, '照合記録'), ...adminErrors },
});

export const createContentVerificationRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['admin'],
  summary: '照合記録を追加する',
  description: '後の FAMIC 取り込みでその農薬の内容が変わると、記録は失効になる。',
  security: adminSecurity,
  request: { body: { content: { 'application/json': { schema: ContentVerificationCreateSchema } }, required: true } },
  responses: {
    200: json(ContentVerificationRecordSchema, '追加した照合記録'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const getContentVerificationSummaryRoute = createRoute({
  method: 'get',
  path: '/summary',
  tags: ['admin'],
  summary: '照合済み・不一致・未照合の農薬数',
  security: adminSecurity,
  responses: { 200: json(ContentVerificationSummarySchema, '集計'), ...adminErrors },
});

export const getPipelineHealthRoute = createRoute({
  method: 'get',
  path: '/pipeline',
  tags: ['admin'],
  summary: '収集・照合・FAMIC 取り込みの停滞確認',
  description: '監視用。件数だけの JSON で、毎日のポーリングを想定している。',
  security: adminSecurity,
  responses: { 200: json(PipelineHealthSchema, 'パイプラインの状態'), ...adminErrors },
});

export const mergeAccountRoute = createRoute({
  method: 'post',
  path: '/merge',
  tags: ['me'],
  summary: '匿名ユーザーの記録を、ログイン中の登録済みアカウントに移す',
  description:
    '匿名ユーザーが既存アカウントにひも付けられなかった（credential-already-in-use）ときに使う。登録済みのアカウントでのみ呼び出せる。',
  security: userSecurity,
  request: jsonBody(MergeAccountRequestSchema),
  responses: { 200: json(MergeAccountResponseSchema, '移した作付けの件数'), ...userErrors },
});

export const listApiClientsRoute = createRoute({
  method: 'get',
  path: '/',
  tags: ['admin'],
  summary: '連携アプリの一覧（APIキーの実体は含まない）',
  security: adminSecurity,
  responses: { 200: json(ApiClientListResponseSchema, '連携アプリ'), ...adminErrors },
});

export const createApiClientRoute = createRoute({
  method: 'post',
  path: '/',
  tags: ['admin'],
  summary: '連携アプリを登録し、最初のAPIキーを発行する',
  description: '完全なAPIキーはこの応答で一度だけ返す。',
  security: adminSecurity,
  request: jsonBody(CreateApiClientRequestSchema),
  responses: { 200: json(CreateApiClientResponseSchema, '登録したアプリとAPIキー'), ...adminErrors },
});

export const updateApiClientRoute = createRoute({
  method: 'patch',
  path: '/{id}',
  tags: ['admin'],
  summary: '連携アプリの名前、状態、利用範囲、上限、許可オリジンを更新する',
  security: adminSecurity,
  request: { params: IdParamsSchema, ...jsonBody(UpdateApiClientRequestSchema) },
  responses: {
    200: json(ApiClientSchema, '更新したアプリ'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const issueApiClientKeyRoute = createRoute({
  method: 'post',
  path: '/{id}/keys',
  tags: ['admin'],
  summary: '連携アプリにAPIキーを追加発行する',
  description: '完全なAPIキーはこの応答で一度だけ返す。',
  security: adminSecurity,
  request: { params: IdParamsSchema, ...jsonBody(IssueApiClientKeyRequestSchema) },
  responses: {
    200: json(IssuedApiClientKeySchema, '発行したAPIキー'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});

export const revokeApiClientKeyRoute = createRoute({
  method: 'post',
  path: '/{id}/keys/{keyId}/revoke',
  tags: ['admin'],
  summary: '連携アプリのAPIキーを失効させる',
  security: adminSecurity,
  request: { params: ApiClientKeyParamsSchema },
  responses: {
    200: json(RevokeApiClientKeyResponseSchema, '失効した結果'),
    ...adminErrors,
    404: json(ErrorSchema, '該当なし'),
  },
});
