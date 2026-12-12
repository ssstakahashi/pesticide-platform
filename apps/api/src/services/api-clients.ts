import { createHash, randomBytes } from 'node:crypto';
import type { CreateApiClientRequest, IssueApiClientKeyRequest, UpdateApiClientRequest } from '@pesticide/api-contract';
import { API_CLIENT_SCOPES, appApiClientKeys, appApiClients, type ApiClientScope, type Database } from '@pesticide/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { API_CLIENT_KEY_PREFIX, type ApiClientPrincipal } from '../middleware/auth';

const LAST_USED_INTERVAL_MS = 5 * 60 * 1000;
const ORIGIN_CACHE_MS = 60_000;

type ClientRow = typeof appApiClients.$inferSelect;
type KeyRow = typeof appApiClientKeys.$inferSelect;

export class ApiClientSlugConflictError extends Error {
  constructor() {
    super('この slug は既に使われています');
    this.name = 'ApiClientSlugConflictError';
  }
}

let originCache: { values: Set<string>; expiresAt: number } | null = null;

/** 許可オリジンのキャッシュを捨てる。アプリの登録・更新・停止の直後に呼ぶ */
export function invalidateAllowedOriginCache(): void {
  originCache = null;
}

/** 稼働中の連携アプリに登録されたオリジンか。結果は短時間キャッシュする */
export async function isAllowedClientOrigin(db: Database, origin: string): Promise<boolean> {
  if (!origin) return false;
  const now = Date.now();
  if (!originCache || originCache.expiresAt <= now) {
    try {
      const rows = await db
        .select({ allowedOrigins: appApiClients.allowedOrigins })
        .from(appApiClients)
        .where(eq(appApiClients.status, 'active'));
      originCache = {
        values: new Set(rows.flatMap((row) => row.allowedOrigins ?? [])),
        expiresAt: now + ORIGIN_CACHE_MS,
      };
    } catch (error) {
      console.error(error);
      return false;
    }
  }
  return originCache.values.has(origin);
}

function generateApiKey(): { secret: string; prefix: string; keyHash: string } {
  const secret = `${API_CLIENT_KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  return {
    secret,
    prefix: secret.slice(0, 12),
    keyHash: createHash('sha256').update(secret).digest('hex'),
  };
}

function timestamp(value: Date | string | null): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function timeOf(value: Date | string | null): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(time) ? null : time;
}

function toScopes(values: readonly string[]): ApiClientScope[] {
  return values.filter((value): value is ApiClientScope => (API_CLIENT_SCOPES as readonly string[]).includes(value));
}

function toKey(row: KeyRow) {
  return {
    id: row.id,
    prefix: row.prefix,
    expiresAt: timestamp(row.expiresAt),
    revokedAt: timestamp(row.revokedAt),
    lastUsedAt: timestamp(row.lastUsedAt),
    createdAt: timestamp(row.createdAt) ?? new Date(0).toISOString(),
  };
}

function toClient(row: ClientRow, keys: KeyRow[]) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    status: row.status,
    scopes: toScopes(row.scopes),
    rateLimitPerMinute: row.rateLimitPerMinute,
    allowedOrigins: row.allowedOrigins ?? [],
    note: row.note,
    createdBy: row.createdBy,
    createdAt: timestamp(row.createdAt) ?? new Date(0).toISOString(),
    updatedAt: timestamp(row.updatedAt) ?? new Date(0).toISOString(),
    keys: keys.map(toKey),
  };
}

function isUniqueViolation(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    if ('code' in current && current.code === '23505') return true;
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

async function keysOf(db: Database, clientId: string): Promise<KeyRow[]> {
  return db
    .select()
    .from(appApiClientKeys)
    .where(eq(appApiClientKeys.clientId, clientId))
    .orderBy(asc(appApiClientKeys.createdAt));
}

/** 有効な連携アプリの鍵なら主体を返す。停止・失効・期限切れは null */
export async function findApiClientByToken(db: Database, token: string): Promise<ApiClientPrincipal | null> {
  if (!token.startsWith(API_CLIENT_KEY_PREFIX)) return null;
  const keyHash = createHash('sha256').update(token).digest('hex');
  const [row] = await db
    .select({
      clientId: appApiClients.id,
      slug: appApiClients.slug,
      scopes: appApiClients.scopes,
      rateLimitPerMinute: appApiClients.rateLimitPerMinute,
      keyId: appApiClientKeys.id,
      expiresAt: appApiClientKeys.expiresAt,
      lastUsedAt: appApiClientKeys.lastUsedAt,
    })
    .from(appApiClientKeys)
    .innerJoin(appApiClients, eq(appApiClientKeys.clientId, appApiClients.id))
    .where(
      and(
        eq(appApiClientKeys.keyHash, keyHash),
        isNull(appApiClientKeys.revokedAt),
        eq(appApiClients.status, 'active'),
      ),
    )
    .limit(1);
  if (!row) return null;
  const expiresAt = timeOf(row.expiresAt);
  if (expiresAt !== null && expiresAt <= Date.now()) return null;

  const lastUsed = timeOf(row.lastUsedAt);
  if (lastUsed === null || Date.now() - lastUsed >= LAST_USED_INTERVAL_MS) {
    try {
      await db.update(appApiClientKeys).set({ lastUsedAt: new Date() }).where(eq(appApiClientKeys.id, row.keyId));
    } catch (error) {
      console.error(error);
    }
  }

  return {
    type: 'api_client',
    clientId: row.clientId,
    slug: row.slug,
    scopes: toScopes(row.scopes),
    rateLimitPerMinute: row.rateLimitPerMinute,
    keyId: row.keyId,
  };
}

export async function listApiClients(db: Database) {
  const clients = await db.select().from(appApiClients).orderBy(asc(appApiClients.createdAt), asc(appApiClients.slug));
  const keys = await db.select().from(appApiClientKeys).orderBy(asc(appApiClientKeys.createdAt));
  const byClient = new Map<string, KeyRow[]>();
  for (const key of keys) {
    const list = byClient.get(key.clientId) ?? [];
    list.push(key);
    byClient.set(key.clientId, list);
  }
  return clients.map((client) => toClient(client, byClient.get(client.id) ?? []));
}

export async function createApiClient(db: Database, input: CreateApiClientRequest, createdBy: string) {
  const generated = generateApiKey();
  try {
    const created = await db.transaction(async (tx) => {
      const [client] = await tx
        .insert(appApiClients)
        .values({
          name: input.name,
          slug: input.slug,
          scopes: input.scopes,
          rateLimitPerMinute: input.rateLimitPerMinute,
          allowedOrigins: input.allowedOrigins,
          note: input.note ?? null,
          createdBy,
        })
        .returning();
      if (!client) throw new Error('連携アプリを登録できませんでした');
      const [key] = await tx
        .insert(appApiClientKeys)
        .values({
          clientId: client.id,
          prefix: generated.prefix,
          keyHash: generated.keyHash,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
        })
        .returning();
      if (!key) throw new Error('APIキーを発行できませんでした');
      return { client, key };
    });
    invalidateAllowedOriginCache();
    return { client: toClient(created.client, [created.key]), apiKey: generated.secret };
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiClientSlugConflictError();
    throw error;
  }
}

export async function updateApiClient(db: Database, id: string, input: UpdateApiClientRequest) {
  const patch: Partial<typeof appApiClients.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) patch.name = input.name;
  if (input.status !== undefined) patch.status = input.status;
  if (input.scopes !== undefined) patch.scopes = input.scopes;
  if (input.rateLimitPerMinute !== undefined) patch.rateLimitPerMinute = input.rateLimitPerMinute;
  if (input.allowedOrigins !== undefined) patch.allowedOrigins = input.allowedOrigins;
  if (input.note !== undefined) patch.note = input.note;

  const [client] = await db.update(appApiClients).set(patch).where(eq(appApiClients.id, id)).returning();
  if (!client) return null;
  invalidateAllowedOriginCache();
  return toClient(client, await keysOf(db, id));
}

export async function issueApiClientKey(db: Database, clientId: string, input: IssueApiClientKeyRequest) {
  const [client] = await db
    .select({ id: appApiClients.id })
    .from(appApiClients)
    .where(eq(appApiClients.id, clientId))
    .limit(1);
  if (!client) return null;

  const generated = generateApiKey();
  const [key] = await db
    .insert(appApiClientKeys)
    .values({
      clientId,
      prefix: generated.prefix,
      keyHash: generated.keyHash,
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    })
    .returning();
  if (!key) throw new Error('APIキーを発行できませんでした');
  return {
    id: key.id,
    prefix: key.prefix,
    apiKey: generated.secret,
    expiresAt: timestamp(key.expiresAt),
    createdAt: timestamp(key.createdAt) ?? new Date().toISOString(),
  };
}

export async function revokeApiClientKey(db: Database, clientId: string, keyId: string) {
  const [existing] = await db
    .select()
    .from(appApiClientKeys)
    .where(and(eq(appApiClientKeys.id, keyId), eq(appApiClientKeys.clientId, clientId)))
    .limit(1);
  if (!existing) return null;
  const already = timestamp(existing.revokedAt);
  if (already) return { id: existing.id, revokedAt: already };

  const revokedAt = new Date();
  await db.update(appApiClientKeys).set({ revokedAt }).where(eq(appApiClientKeys.id, keyId));
  return { id: keyId, revokedAt: revokedAt.toISOString() };
}

/** コマンドからアプリ全体を停止する */
export async function suspendApiClientBySlug(db: Database, slug: string) {
  const [client] = await db
    .update(appApiClients)
    .set({ status: 'suspended', updatedAt: new Date() })
    .where(eq(appApiClients.slug, slug))
    .returning({ id: appApiClients.id, slug: appApiClients.slug, name: appApiClients.name });
  if (!client) return null;
  invalidateAllowedOriginCache();
  return client;
}

/** コマンドから鍵だけを失効させる */
export async function revokeApiClientKeyById(db: Database, keyId: string) {
  const [existing] = await db.select().from(appApiClientKeys).where(eq(appApiClientKeys.id, keyId)).limit(1);
  if (!existing) return null;
  const already = timestamp(existing.revokedAt);
  if (already) return { id: existing.id, revokedAt: already, alreadyRevoked: true as const };

  const revokedAt = new Date();
  await db.update(appApiClientKeys).set({ revokedAt }).where(eq(appApiClientKeys.id, keyId));
  return { id: keyId, revokedAt: revokedAt.toISOString(), alreadyRevoked: false as const };
}
