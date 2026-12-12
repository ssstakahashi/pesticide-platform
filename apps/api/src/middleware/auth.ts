import { timingSafeEqual } from 'node:crypto';
import { createMiddleware } from 'hono/factory';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Env } from '../env';

export type FirebasePrincipal = { type: 'firebase'; uid: string; email?: string; isAnonymous: boolean };

export type ApiClientScope = 'catalog:read' | 'verify:use';

export type ApiClientPrincipal = {
  type: 'api_client';
  clientId: string;
  slug: string;
  scopes: ApiClientScope[];
  rateLimitPerMinute: number;
  keyId: string;
};

export type AuthPrincipal =
  { type: 'api_key'; keyIndex: number } | FirebasePrincipal | ApiClientPrincipal | { type: 'dev' };

export type AuthVariables = { principal: AuthPrincipal };
export type UserVariables = { principal: FirebasePrincipal };
/** 検索系の任意認証。鍵が無いリクエストでは principal を置かない */
export type OptionalAuthVariables = { principal?: AuthPrincipal };

export type ClientKeyLookup = (token: string) => Promise<ApiClientPrincipal | null>;

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

/** ローカル開発（AUTH_MODE=disabled）で /api/me/* を使うときの固定ユーザー */
const DEV_USER: FirebasePrincipal = { type: 'firebase', uid: 'dev-user', isAnonymous: false };

/** 連携アプリ向けに発行する鍵の接頭辞。Firebase の ID トークンとは重ならない */
export const API_CLIENT_KEY_PREFIX = 'ppk_';

function findApiKey(token: string, apiKeys: string[]): number {
  const input = Buffer.from(token);
  return apiKeys.findIndex((key) => {
    const expected = Buffer.from(key);
    return expected.length === input.length && timingSafeEqual(expected, input);
  });
}

function readBearer(header: string | undefined): string {
  const value = header ?? '';
  return value.startsWith('Bearer ') ? value.slice('Bearer '.length).trim() : '';
}

/** Firebase Auth の ID トークンを検証する。不正なら null */
export async function verifyFirebaseToken(token: string, projectId: string): Promise<FirebasePrincipal | null> {
  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    });
    if (!payload.sub) return null;
    const firebase = payload.firebase as { sign_in_provider?: unknown } | undefined;
    return {
      type: 'firebase',
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      isAnonymous: firebase?.sign_in_provider === 'anonymous',
    };
  } catch {
    return null;
  }
}

type AuthEnv = Pick<Env, 'API_KEYS' | 'FIREBASE_PROJECT_ID'>;

/** 社内 APIキー、連携アプリの鍵、Firebase の ID トークンの順に主体を決める */
async function resolveBearer(token: string, env: AuthEnv, lookup: ClientKeyLookup): Promise<AuthPrincipal | null> {
  const keyIndex = findApiKey(token, env.API_KEYS);
  if (keyIndex >= 0) return { type: 'api_key', keyIndex };

  if (token.startsWith(API_CLIENT_KEY_PREFIX)) return lookup(token);

  if (env.FIREBASE_PROJECT_ID) return verifyFirebaseToken(token, env.FIREBASE_PROJECT_ID);
  return null;
}

/**
 * システム間連携は APIキー（Bearer）、Web/モバイルからは Firebase Auth の ID トークンで認証する。
 * 連携アプリの ppk_ 鍵もここを通る。匿名ログインのユーザーも通るため、管理系は requireAdmin を併用する。
 */
export function bearerAuth(env: Pick<Env, 'AUTH_MODE' | 'API_KEYS' | 'FIREBASE_PROJECT_ID'>, lookup: ClientKeyLookup) {
  return createMiddleware<{ Variables: AuthVariables }>(async (c, next) => {
    if (env.AUTH_MODE === 'disabled') {
      c.set('principal', { type: 'dev' });
      return next();
    }

    const token = readBearer(c.req.header('Authorization'));
    if (!token) return c.json({ error: '認証が必要です' }, 401);

    const principal = await resolveBearer(token, env, lookup);
    if (!principal) return c.json({ error: '認証に失敗しました' }, 401);
    c.set('principal', principal);
    return next();
  });
}

/**
 * 検索・候補・詳細の任意認証。
 * 認証ヘッダーが無ければ通し、ある場合は社内鍵・Firebase・catalog:read を持つ連携アプリだけを通す。
 */
export function catalogAuth(env: Pick<Env, 'AUTH_MODE' | 'API_KEYS' | 'FIREBASE_PROJECT_ID'>, lookup: ClientKeyLookup) {
  return createMiddleware<{ Variables: OptionalAuthVariables }>(async (c, next) => {
    if (env.AUTH_MODE === 'disabled') {
      c.set('principal', { type: 'dev' });
      return next();
    }

    const token = readBearer(c.req.header('Authorization'));
    if (!token) return next();

    const principal = await resolveBearer(token, env, lookup);
    if (!principal) return c.json({ error: '認証に失敗しました' }, 401);
    if (principal.type === 'api_client' && !principal.scopes.includes('catalog:read')) {
      return c.json({ error: 'この操作を行う権限がありません' }, 403);
    }
    c.set('principal', principal);
    return next();
  });
}

/** bearerAuth の後に置く。連携アプリは verify:use があるときだけ使用回数検証を使える */
export function requireVerifyAccess() {
  return createMiddleware<{ Variables: AuthVariables }>(async (c, next) => {
    const principal = c.get('principal');
    if (principal.type === 'api_client' && !principal.scopes.includes('verify:use')) {
      return c.json({ error: 'この操作を行う権限がありません' }, 403);
    }
    return next();
  });
}

/** 登録済みかつ ADMIN_UIDS に含まれる Firebase ユーザーか */
export function isListedAdmin(env: Pick<Env, 'ADMIN_UIDS'>, principal: FirebasePrincipal): boolean {
  return !principal.isAnonymous && env.ADMIN_UIDS.includes(principal.uid);
}

/**
 * Web に返す管理権限。AUTH_MODE=disabled では requireAdmin と同じく開発ユーザーを管理者として扱う。
 */
export function isAdminUser(env: Pick<Env, 'AUTH_MODE' | 'ADMIN_UIDS'>, principal: FirebasePrincipal): boolean {
  if (env.AUTH_MODE === 'disabled') return true;
  return isListedAdmin(env, principal);
}

/** bearerAuth の後に置く。APIキーか ADMIN_UIDS に含まれる登録済みユーザーだけを通す */
export function requireAdmin(env: Pick<Env, 'ADMIN_UIDS'>) {
  return createMiddleware<{ Variables: AuthVariables }>(async (c, next) => {
    const principal = c.get('principal');
    const allowed =
      principal.type === 'dev' ||
      principal.type === 'api_key' ||
      (principal.type === 'firebase' && isListedAdmin(env, principal));
    if (!allowed) return c.json({ error: 'この操作を行う権限がありません' }, 403);
    return next();
  });
}

/** bearerAuth の後に置く。Firebase のユーザー（匿名を含む）だけを通す */
export function requireUser() {
  return createMiddleware<{ Variables: UserVariables }>(async (c, next) => {
    const principal = c.get('principal') as AuthPrincipal;
    if (principal.type === 'dev') {
      c.set('principal', DEV_USER);
      return next();
    }
    if (principal.type !== 'firebase') return c.json({ error: 'ユーザーとしてのログインが必要です' }, 403);
    return next();
  });
}

/** 監査ログに残す操作者名 */
export function principalName(principal: AuthPrincipal | undefined): string {
  switch (principal?.type) {
    case 'firebase':
      return principal.email ?? `firebase:${principal.uid}`;
    case 'api_key':
      return `api_key#${principal.keyIndex}`;
    case 'api_client':
      return `api_client:${principal.slug}`;
    default:
      return 'dev';
  }
}
