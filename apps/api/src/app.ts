import { swaggerUI } from '@hono/swagger-ui';
import { BEARER_SECURITY_SCHEME } from '@pesticide/api-contract';
import type { Database } from '@pesticide/db';
import type { Context, Env as HonoEnv, MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { logger } from 'hono/logger';
import { secureHeaders } from 'hono/secure-headers';
import type { Env } from './env';
import {
  bearerAuth,
  catalogAuth,
  isAdminUser,
  requireAdmin,
  requireUser,
  requireVerifyAccess,
  verifyFirebaseToken,
  type AuthVariables,
  type OptionalAuthVariables,
  type UserVariables,
} from './middleware/auth';
import { rateLimit, requestAddress } from './middleware/rate-limit';
import { createRouter } from './router';
import { collectionAdminRoutes } from './routes/admin';
import { apiClientAdminRoutes } from './routes/api-clients';
import { contentVerificationRoutes } from './routes/content-verifications';
import { datasetRoutes } from './routes/dataset';
import { filesRoutes } from './routes/files';
import { pipelineHealthRoutes } from './routes/pipeline-health';
import { meRoutes } from './routes/me';
import { cropsRoutes, pestsRoutes } from './routes/masters';
import { pesticidesRoutes } from './routes/pesticides';
import { verifyRoutes } from './routes/verify';
import { findApiClientByToken, isAllowedClientOrigin } from './services/api-clients';
import { createFileUrlSigner } from './services/file-url';

/** 連携アプリへ公開する検索・候補・詳細。収集ファイル（.../assets）は含めない */
function isCatalogPath(path: string): boolean {
  return path === '/api/crops/suggest' || path === '/api/pests/suggest' || /^\/api\/pesticides\/[^/]+$/.test(path);
}

/** 経路ごとの Context 型が違っても、同じリクエストにミドルウェアを重ねる */
function loosen<E extends HonoEnv>(handler: MiddlewareHandler<E>): MiddlewareHandler {
  return (c, next) => handler(c as Context<E>, next);
}

export function createApp({ db, env }: { db: Database; env: Env }) {
  const app = createRouter();

  app.use('*', logger());
  const defaultSecureHeaders = secureHeaders();
  // 保存ファイルは Firebase Hosting など別オリジンの <img>/<a> から読まれるため CORP を緩める
  const fileSecureHeaders = secureHeaders({ crossOriginResourcePolicy: 'cross-origin' });
  app.use('*', (c, next) =>
    c.req.path.startsWith('/api/files/') ? fileSecureHeaders(c, next) : defaultSecureHeaders(c, next),
  );
  app.use(
    '/api/*',
    cors({
      origin: async (origin) => {
        if (!origin) return undefined;
        if (env.CORS_ORIGINS.includes(origin)) return origin;
        if (await isAllowedClientOrigin(db, origin)) return origin;
        return undefined;
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 600,
    }),
  );

  const lookupClientKey = (token: string) => findApiClientByToken(db, token);
  const authenticate = bearerAuth(env, lookupClientKey);
  const guardCatalog = loosen(catalogAuth(env, lookupClientKey));
  const ipLimiter = loosen(rateLimit({ limit: env.RATE_LIMIT_PER_MINUTE }));
  const catalogLimiter = loosen(
    rateLimit<{ Variables: OptionalAuthVariables }>({
      limit: (c) => {
        const principal = c.get('principal');
        return principal?.type === 'api_client' ? principal.rateLimitPerMinute : env.RATE_LIMIT_PER_MINUTE;
      },
      key: (c) => {
        const principal = c.get('principal');
        return principal?.type === 'api_client' ? `client:${principal.clientId}` : requestAddress(c);
      },
    }),
  );
  const verifyClientLimiter = loosen(
    rateLimit<{ Variables: AuthVariables }>({
      limit: (c) => {
        const principal = c.get('principal');
        return principal.type === 'api_client' ? principal.rateLimitPerMinute : env.RATE_LIMIT_PER_MINUTE;
      },
      key: (c) => {
        const principal = c.get('principal');
        return principal.type === 'api_client' ? `verify:${principal.clientId}` : 'verify:other';
      },
    }),
  );

  const catalogAccess: MiddlewareHandler = async (c, next) => {
    if (!isCatalogPath(c.req.path)) return ipLimiter(c, next);
    let limited: Response | undefined;
    const authed = await guardCatalog(c, async () => {
      const result = await catalogLimiter(c, next);
      if (result) limited = result;
    });
    return authed ?? limited;
  };
  app.use('/api/pesticides/*', catalogAccess);
  app.use('/api/crops/*', catalogAccess);
  app.use('/api/pests/*', catalogAccess);
  app.use('/api/files/*', ipLimiter);
  app.use('/api/dataset', ipLimiter);
  app.use('/api/dataset/*', ipLimiter);
  app.use('/api/verify/*', authenticate, requireVerifyAccess(), async (c, next) => {
    if (c.get('principal').type !== 'api_client') return next();
    return verifyClientLimiter(c, next);
  });
  app.use('/api/verify', authenticate, requireVerifyAccess(), async (c, next) => {
    if (c.get('principal').type !== 'api_client') return next();
    return verifyClientLimiter(c, next);
  });
  app.use('/api/admin/*', authenticate, requireAdmin(env));
  app.use(
    '/api/me/*',
    authenticate,
    requireUser(),
    rateLimit<{ Variables: UserVariables }>({
      limit: env.RATE_LIMIT_PER_MINUTE,
      key: (c) => c.get('principal').uid,
    }),
  );
  app.use('/api/me', authenticate, requireUser());

  const signer = createFileUrlSigner(env);
  const firebaseProjectId = env.FIREBASE_PROJECT_ID;

  app.openAPIRegistry.registerComponent('securitySchemes', BEARER_SECURITY_SCHEME, {
    type: 'http',
    scheme: 'bearer',
    description: '社内の APIキー、連携アプリの APIキー、または Firebase Auth の ID トークン',
  });

  const routes = app
    .get('/health', (c) => c.json({ status: 'ok' as const }, 200))
    .route('/api/pesticides', pesticidesRoutes(db, signer))
    .route('/api/crops', cropsRoutes(db))
    .route('/api/pests', pestsRoutes(db))
    .route('/api/verify', verifyRoutes(db))
    .route('/api/files', filesRoutes(db, signer, env.STORAGE_DIR))
    .route('/api/admin/collection', collectionAdminRoutes(db, signer))
    .route('/api/admin/clients', apiClientAdminRoutes(db))
    .route('/api/admin/verifications', contentVerificationRoutes(db))
    .route('/api/admin/health', pipelineHealthRoutes(db))
    .route('/api/dataset', datasetRoutes(db))
    .route(
      '/api/me',
      meRoutes(db, firebaseProjectId ? (token) => verifyFirebaseToken(token, firebaseProjectId) : null, (principal) =>
        isAdminUser(env, principal),
      ),
    );

  app.doc31('/doc', {
    openapi: '3.1.0',
    info: {
      title: 'Pesticide Platform API',
      version: '0.1.0',
      description: 'FAMIC 農薬登録情報にもとづく農薬検索・使用回数検証 API',
    },
  });
  app.get('/ui', swaggerUI({ url: '/doc' }));

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    console.error(err);
    return c.json({ error: 'サーバーエラーが発生しました' }, 500);
  });
  app.notFound((c) => c.json({ error: 'Not Found' }, 404));

  return routes;
}

export type AppType = ReturnType<typeof createApp>;