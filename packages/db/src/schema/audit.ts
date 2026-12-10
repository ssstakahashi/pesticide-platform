import { relations } from 'drizzle-orm';
import { boolean, date, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { agrPesticides } from './agr';

export const contentCheckScopes = ['registration', 'usage_rules', 'official_material'] as const;
export type ContentCheckScope = (typeof contentCheckScopes)[number];

export const contentCheckResults = ['match', 'mismatch', 'needs_review'] as const;
export type ContentCheckResult = (typeof contentCheckResults)[number];

export type FamicImportFile = {
  name: string;
  sha256: string;
  sourceDate: string | null;
};

// (17) FAMIC 取り込みの記録。famic:sync が書き込んだときだけ増える
export const agrFamicImports = pgTable(
  'agr_famic_imports',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fileName: text('file_name').notNull(),
    sourceDate: date('source_date'),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    importedAt: timestamp('imported_at', { withTimezone: true }).defaultNow().notNull(),
    sha256: varchar('sha256', { length: 64 }).notNull(),
    files: jsonb('files').$type<FamicImportFile[]>().notNull(),
    pesticideCount: integer('pesticide_count').notNull(),
    usageRuleCount: integer('usage_rule_count').notNull(),
    addedCount: integer('added_count').notNull(),
    changedCount: integer('changed_count').notNull(),
    expiredCount: integer('expired_count').notNull(),
    expireApplied: boolean('expire_applied').notNull(),
  },
  (table) => [index('idx_agr_famic_imports_imported_at').on(table.importedAt)],
);

// (18) 登録番号ごとの照合記録。後の FAMIC 取り込みで内容が変わると stale_at が付く
export const agrDataVerifications = pgTable(
  'agr_data_verifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    registrationNumber: varchar('registration_number', { length: 10 })
      .notNull()
      .references(() => agrPesticides.registrationNumber, { onDelete: 'cascade' }),
    scope: varchar('scope', { length: 30 }).$type<ContentCheckScope>().notNull(),
    result: varchar('result', { length: 20 }).$type<ContentCheckResult>().notNull(),
    famicImportId: uuid('famic_import_id').references(() => agrFamicImports.id, { onDelete: 'set null' }),
    sourceUrl: text('source_url'),
    sourceSha256: varchar('source_sha256', { length: 64 }),
    note: text('note'),
    checkedBy: text('checked_by').notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).defaultNow().notNull(),
    staleAt: timestamp('stale_at', { withTimezone: true }),
    staleImportId: uuid('stale_import_id').references(() => agrFamicImports.id, { onDelete: 'set null' }),
  },
  (table) => [
    index('idx_agr_data_verifications_reg_stale').on(table.registrationNumber, table.staleAt),
    index('idx_agr_data_verifications_checked_at').on(table.checkedAt),
  ],
);

export const agrFamicImportsRelations = relations(agrFamicImports, ({ many }) => ({
  verifications: many(agrDataVerifications, { relationName: 'verification_source_import' }),
  staleVerifications: many(agrDataVerifications, { relationName: 'verification_stale_import' }),
}));

export const agrDataVerificationsRelations = relations(agrDataVerifications, ({ one }) => ({
  pesticide: one(agrPesticides, {
    fields: [agrDataVerifications.registrationNumber],
    references: [agrPesticides.registrationNumber],
  }),
  famicImport: one(agrFamicImports, {
    fields: [agrDataVerifications.famicImportId],
    references: [agrFamicImports.id],
    relationName: 'verification_source_import',
  }),
  staleImport: one(agrFamicImports, {
    fields: [agrDataVerifications.staleImportId],
    references: [agrFamicImports.id],
    relationName: 'verification_stale_import',
  }),
}));
