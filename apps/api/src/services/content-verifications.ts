import type {
  ContentCheckResult,
  ContentCheckScope,
  ContentVerificationRecord,
  ContentVerificationSummary,
} from '@pesticide/api-contract';
import { agrDataVerifications, agrFamicImports, agrPesticides, type Database } from '@pesticide/db';
import { and, count, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';

export type ContentVerificationQuery = {
  registrationNumber?: string;
  scope?: ContentCheckScope;
  result?: ContentCheckResult;
  stale: 'current' | 'stale' | 'all';
  limit: number;
  offset: number;
};

export type ContentVerificationInput = {
  registrationNumber: string;
  scope: ContentCheckScope;
  result: ContentCheckResult;
  famicImportId?: string | null;
  sourceUrl?: string | null;
  sourceSha256?: string | null;
  note?: string | null;
  checkedBy: string;
};

function filters(query: ContentVerificationQuery): SQL {
  const conditions: SQL[] = [];
  if (query.registrationNumber) conditions.push(eq(agrDataVerifications.registrationNumber, query.registrationNumber));
  if (query.scope) conditions.push(eq(agrDataVerifications.scope, query.scope));
  if (query.result) conditions.push(eq(agrDataVerifications.result, query.result));
  if (query.stale === 'current') conditions.push(isNull(agrDataVerifications.staleAt));
  if (query.stale === 'stale') conditions.push(sql`${agrDataVerifications.staleAt} IS NOT NULL`);
  return conditions.length ? and(...conditions)! : sql`true`;
}

function toRecord(row: {
  id: string;
  registrationNumber: string;
  pesticideName: string;
  scope: ContentCheckScope;
  result: ContentCheckResult;
  famicImportId: string | null;
  sourceUrl: string | null;
  sourceSha256: string | null;
  note: string | null;
  checkedBy: string;
  checkedAt: Date;
  staleAt: Date | null;
  staleImportId: string | null;
}): ContentVerificationRecord {
  return {
    ...row,
    checkedAt: row.checkedAt.toISOString(),
    staleAt: row.staleAt ? row.staleAt.toISOString() : null,
  };
}

export async function listContentVerifications(
  db: Database,
  query: ContentVerificationQuery,
): Promise<{ total: number; items: ContentVerificationRecord[] }> {
  const where = filters(query);
  const [counted, rows] = await Promise.all([
    db.select({ value: count() }).from(agrDataVerifications).where(where),
    db
      .select({
        id: agrDataVerifications.id,
        registrationNumber: agrDataVerifications.registrationNumber,
        pesticideName: agrPesticides.name,
        scope: agrDataVerifications.scope,
        result: agrDataVerifications.result,
        famicImportId: agrDataVerifications.famicImportId,
        sourceUrl: agrDataVerifications.sourceUrl,
        sourceSha256: agrDataVerifications.sourceSha256,
        note: agrDataVerifications.note,
        checkedBy: agrDataVerifications.checkedBy,
        checkedAt: agrDataVerifications.checkedAt,
        staleAt: agrDataVerifications.staleAt,
        staleImportId: agrDataVerifications.staleImportId,
      })
      .from(agrDataVerifications)
      .innerJoin(agrPesticides, eq(agrPesticides.registrationNumber, agrDataVerifications.registrationNumber))
      .where(where)
      .orderBy(desc(agrDataVerifications.checkedAt), desc(agrDataVerifications.id))
      .limit(query.limit)
      .offset(query.offset),
  ]);
  return { total: Number(counted[0]?.value ?? 0), items: rows.map(toRecord) };
}

export async function createContentVerification(
  db: Database,
  input: ContentVerificationInput,
): Promise<{ ok: true; record: ContentVerificationRecord } | { ok: false; error: string }> {
  const [pesticide] = await db
    .select({ name: agrPesticides.name })
    .from(agrPesticides)
    .where(eq(agrPesticides.registrationNumber, input.registrationNumber));
  if (!pesticide) return { ok: false, error: `登録番号 ${input.registrationNumber} の農薬は見つかりません` };
  if (input.famicImportId) {
    const [imported] = await db
      .select({ id: agrFamicImports.id })
      .from(agrFamicImports)
      .where(eq(agrFamicImports.id, input.famicImportId));
    if (!imported) return { ok: false, error: '指定した FAMIC 取込記録が見つかりません' };
  }
  const [inserted] = await db
    .insert(agrDataVerifications)
    .values({
      registrationNumber: input.registrationNumber,
      scope: input.scope,
      result: input.result,
      famicImportId: input.famicImportId ?? null,
      sourceUrl: input.sourceUrl ?? null,
      sourceSha256: input.sourceSha256 ? input.sourceSha256.toLowerCase() : null,
      note: input.note?.trim() ? input.note.trim() : null,
      checkedBy: input.checkedBy,
    })
    .returning({
      id: agrDataVerifications.id,
      registrationNumber: agrDataVerifications.registrationNumber,
      scope: agrDataVerifications.scope,
      result: agrDataVerifications.result,
      famicImportId: agrDataVerifications.famicImportId,
      sourceUrl: agrDataVerifications.sourceUrl,
      sourceSha256: agrDataVerifications.sourceSha256,
      note: agrDataVerifications.note,
      checkedBy: agrDataVerifications.checkedBy,
      checkedAt: agrDataVerifications.checkedAt,
      staleAt: agrDataVerifications.staleAt,
      staleImportId: agrDataVerifications.staleImportId,
    });
  if (!inserted) throw new Error('照合記録を保存できませんでした');
  return { ok: true, record: toRecord({ ...inserted, pesticideName: pesticide.name }) };
}

export async function getContentVerificationSummary(db: Database): Promise<ContentVerificationSummary> {
  const result = await db.execute<{
    total: number | string;
    mismatched: number | string;
    needs_review: number | string;
    verified: number | string;
    stale_records: number | string;
  }>(sql`
    WITH current AS (
      SELECT ${agrDataVerifications.registrationNumber} AS registration_number,
             bool_or(${agrDataVerifications.result} = 'mismatch') AS mismatched,
             bool_or(${agrDataVerifications.result} = 'needs_review') AS needs_review,
             bool_or(${agrDataVerifications.result} = 'match') AS matched
      FROM ${agrDataVerifications}
      WHERE ${agrDataVerifications.staleAt} IS NULL
      GROUP BY ${agrDataVerifications.registrationNumber}
    )
    SELECT
      (SELECT count(*)::int FROM ${agrPesticides}) AS total,
      (SELECT count(*)::int FROM current WHERE mismatched) AS mismatched,
      (SELECT count(*)::int FROM current WHERE NOT mismatched AND needs_review) AS needs_review,
      (SELECT count(*)::int FROM current WHERE NOT mismatched AND NOT needs_review AND matched) AS verified,
      (SELECT count(*)::int FROM ${agrDataVerifications} WHERE ${agrDataVerifications.staleAt} IS NOT NULL) AS stale_records
  `);
  const row = result.rows[0];
  const total = Number(row?.total ?? 0);
  const mismatched = Number(row?.mismatched ?? 0);
  const needsReview = Number(row?.needs_review ?? 0);
  const verified = Number(row?.verified ?? 0);
  return {
    total,
    verified,
    mismatched,
    needsReview,
    unchecked: total - mismatched - needsReview - verified,
    staleRecords: Number(row?.stale_records ?? 0),
  };
}
