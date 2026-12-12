import { relations, sql } from 'drizzle-orm';
import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';

/** 連携アプリに許可できる操作 */
export const API_CLIENT_SCOPES = ['catalog:read', 'verify:use'] as const;
export type ApiClientScope = (typeof API_CLIENT_SCOPES)[number];
/** active=利用可 / suspended=停止中（発行済みの鍵も使えない） */
export type ApiClientStatus = 'active' | 'suspended';

// (17) 農薬検索・使用回数検証を利用する連携アプリ
export const appApiClients = pgTable(
  'app_api_clients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: varchar('slug', { length: 64 }).notNull(),
    status: varchar('status', { length: 20 }).$type<ApiClientStatus>().default('active').notNull(),
    scopes: text('scopes').array().$type<ApiClientScope[]>().notNull(),
    rateLimitPerMinute: integer('rate_limit_per_minute').default(120).notNull(),
    allowedOrigins: text('allowed_origins')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    note: text('note'),
    createdBy: text('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('uq_app_api_clients_slug').on(table.slug)],
);

// (18) 連携アプリの APIキー。実体は保存せず SHA-256 だけを残す
export const appApiClientKeys = pgTable(
  'app_api_client_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => appApiClients.id, { onDelete: 'cascade' }),
    prefix: varchar('prefix', { length: 16 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_app_api_client_keys_hash').on(table.keyHash),
    index('idx_app_api_client_keys_client').on(table.clientId),
  ],
);

export const appApiClientsRelations = relations(appApiClients, ({ many }) => ({
  keys: many(appApiClientKeys),
}));

export const appApiClientKeysRelations = relations(appApiClientKeys, ({ one }) => ({
  client: one(appApiClients, { fields: [appApiClientKeys.clientId], references: [appApiClients.id] }),
}));
