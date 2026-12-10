import { and, inArray, isNull } from 'drizzle-orm';
import type { Database } from '../client';
import { agrDataVerifications, agrFamicImports, type FamicImportFile } from '../schema';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

export type FamicImportRecordInput = {
  fileName: string;
  sourceDate: string | null;
  fetchedAt: Date;
  sha256: string;
  files: FamicImportFile[];
  pesticideCount: number;
  usageRuleCount: number;
  addedCount: number;
  changedCount: number;
  expiredCount: number;
  expireApplied: boolean;
  /** 登録情報または適用が変わった登録番号。この取り込みで照合記録を失効させる */
  changedRegistrationNumbers: string[];
};

function chunks<T>(items: T[], size = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** 取り込みと同じトランザクションで記録し、内容が変わった農薬の照合を失効させる */
export async function persistFamicImport(tx: Tx, input: FamicImportRecordInput): Promise<string> {
  const [row] = await tx
    .insert(agrFamicImports)
    .values({
      fileName: input.fileName,
      sourceDate: input.sourceDate,
      fetchedAt: input.fetchedAt,
      sha256: input.sha256,
      files: input.files,
      pesticideCount: input.pesticideCount,
      usageRuleCount: input.usageRuleCount,
      addedCount: input.addedCount,
      changedCount: input.changedCount,
      expiredCount: input.expiredCount,
      expireApplied: input.expireApplied,
    })
    .returning({ id: agrFamicImports.id });
  const importId = row!.id;
  const changed = [...new Set(input.changedRegistrationNumbers)];
  for (const part of chunks(changed)) {
    await tx
      .update(agrDataVerifications)
      .set({ staleAt: new Date(), staleImportId: importId })
      .where(and(inArray(agrDataVerifications.registrationNumber, part), isNull(agrDataVerifications.staleAt)));
  }
  return importId;
}
