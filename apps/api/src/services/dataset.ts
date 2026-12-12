import type { FamicDataset } from '@pesticide/api-contract';
import { agrFamicImports, type Database } from '@pesticide/db';
import { desc } from 'drizzle-orm';

export async function getLatestFamicDataset(db: Database): Promise<FamicDataset> {
  const [row] = await db.select().from(agrFamicImports).orderBy(desc(agrFamicImports.importedAt)).limit(1);
  if (!row) {
    return {
      id: null,
      fileName: null,
      sourceDate: null,
      fetchedAt: null,
      importedAt: null,
      sha256: null,
      files: [],
      pesticideCount: null,
      usageRuleCount: null,
      addedCount: null,
      changedCount: null,
      expiredCount: null,
      expireApplied: null,
    };
  }
  return {
    id: row.id,
    fileName: row.fileName,
    sourceDate: row.sourceDate,
    fetchedAt: row.fetchedAt.toISOString(),
    importedAt: row.importedAt.toISOString(),
    sha256: row.sha256,
    files: row.files,
    pesticideCount: row.pesticideCount,
    usageRuleCount: row.usageRuleCount,
    addedCount: row.addedCount,
    changedCount: row.changedCount,
    expiredCount: row.expiredCount,
    expireApplied: row.expireApplied,
  };
}
