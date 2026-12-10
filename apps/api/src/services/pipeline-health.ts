import type { PipelineHealth } from '@pesticide/api-contract';
import { agrPesticideDocuments, agrPesticideImages, agrPesticideWebPages, type Database } from '@pesticide/db';
import { eq, sql } from 'drizzle-orm';
import { countUnverifiedOfficialPages, getCollectionStats } from './collection';
import { getContentVerificationSummary } from './content-verifications';
import { getLatestFamicDataset } from './dataset';

const pendingTables = [agrPesticideWebPages, agrPesticideDocuments, agrPesticideImages] as const;

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function oldestPendingAt(db: Database): Promise<Date | null> {
  const dates = await Promise.all(
    pendingTables.map(async (table) => {
      const [row] = await db
        .select({ oldest: sql<Date | string | null>`min(${table.createdAt})` })
        .from(table)
        .where(eq(table.status, 'pending'));
      return asDate(row?.oldest);
    }),
  );
  const valid = dates.filter((date): date is Date => date !== null);
  if (valid.length === 0) return null;
  return new Date(Math.min(...valid.map((date) => date.getTime())));
}

/** 監視 bot 向け。行の中身は返さず、件数と時刻だけを集める */
export async function getPipelineHealth(db: Database): Promise<PipelineHealth> {
  const checkedAt = new Date();
  const [stats, oldest, unverifiedOfficialPages, famic, verification] = await Promise.all([
    getCollectionStats(db),
    oldestPendingAt(db),
    countUnverifiedOfficialPages(db),
    getLatestFamicDataset(db),
    getContentVerificationSummary(db),
  ]);
  const pendingCount = stats.assets
    .filter((asset) => asset.status === 'pending')
    .reduce((sum, asset) => sum + Number(asset.count), 0);
  return {
    checkedAt: checkedAt.toISOString(),
    collector: {
      lastRunAt: stats.jobs.lastRunAt,
      dueJobs: stats.jobs.due,
      failingJobs: stats.jobs.failing,
    },
    review: {
      pendingCount,
      oldestPendingAt: oldest ? oldest.toISOString() : null,
      oldestPendingAgeSeconds: oldest ? Math.max(0, Math.floor((checkedAt.getTime() - oldest.getTime()) / 1000)) : null,
    },
    unverifiedOfficialPages,
    famic: {
      id: famic.id,
      importedAt: famic.importedAt,
      sourceDate: famic.sourceDate,
      fileName: famic.fileName,
    },
    verification,
  };
}
