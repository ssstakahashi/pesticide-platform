import { asc, eq } from 'drizzle-orm';
import type { Database } from '../client';
import {
  agrIngredients,
  agrPesticideIngredients,
  agrPesticides,
  agrPests,
  agrUsageIngredientLimits,
  agrUsagePests,
  agrUsageRules,
} from '../schema';
import type { DbSnapshot, UsageSnapshot } from './diff';
import type { NormalizedPesticide } from './types';

/**
 * 差分比較用に現在の登録情報と適用を読み出す。SELECT のみ。
 */
export async function loadFamicDbSnapshot(db: Database): Promise<DbSnapshot> {
  const [pesticideRows, ingredientRows, usageRows, pestRows, limitRows] = await Promise.all([
    db
      .select({
        registrationNumber: agrPesticides.registrationNumber,
        name: agrPesticides.name,
        pesticideType: agrPesticides.pesticideType,
        registrantName: agrPesticides.registrantName,
        usageCategory: agrPesticides.usageCategory,
        formulationType: agrPesticides.formulationType,
        mixtureCount: agrPesticides.mixtureCount,
        registeredDate: agrPesticides.registeredDate,
      })
      .from(agrPesticides),
    db
      .select({
        registrationNumber: agrPesticideIngredients.registrationNumber,
        ordinalPosition: agrPesticideIngredients.ordinalPosition,
        name: agrIngredients.name,
        concentrationText: agrPesticideIngredients.concentrationText,
      })
      .from(agrPesticideIngredients)
      .innerJoin(agrIngredients, eq(agrIngredients.id, agrPesticideIngredients.ingredientId))
      .orderBy(asc(agrPesticideIngredients.ordinalPosition)),
    db
      .select({
        id: agrUsageRules.id,
        registrationNumber: agrUsageRules.registrationNumber,
        rawCropName: agrUsageRules.rawCropName,
        applicationPlace: agrUsageRules.applicationPlace,
        purpose: agrUsageRules.purpose,
        applicationMethod: agrUsageRules.applicationMethod,
        dilutionText: agrUsageRules.dilutionText,
        liquidAmount: agrUsageRules.liquidAmount,
        usageTimingText: agrUsageRules.usageTimingText,
        maxApplicationsText: agrUsageRules.maxApplicationsText,
        fumigationTime: agrUsageRules.fumigationTime,
        fumigationTemperature: agrUsageRules.fumigationTemperature,
        soilType: agrUsageRules.soilType,
        zoneName: agrUsageRules.zoneName,
        appliedPesticideName: agrUsageRules.appliedPesticideName,
      })
      .from(agrUsageRules),
    db
      .select({ usageRuleId: agrUsagePests.usageRuleId, name: agrPests.name })
      .from(agrUsagePests)
      .innerJoin(agrPests, eq(agrPests.id, agrUsagePests.pestId)),
    db
      .select({
        usageRuleId: agrUsageIngredientLimits.usageRuleId,
        ordinalPosition: agrUsageIngredientLimits.ordinalPosition,
        limitText: agrUsageIngredientLimits.limitText,
      })
      .from(agrUsageIngredientLimits)
      .orderBy(asc(agrUsageIngredientLimits.ordinalPosition)),
  ]);

  const ingredientsByReg = new Map<string, NormalizedPesticide['ingredients']>();
  for (const row of ingredientRows) {
    const list = ingredientsByReg.get(row.registrationNumber) ?? [];
    list.push({ name: row.name, concentrationText: row.concentrationText });
    ingredientsByReg.set(row.registrationNumber, list);
  }

  const pestsByRule = new Map<string, string[]>();
  for (const row of pestRows) {
    const list = pestsByRule.get(row.usageRuleId) ?? [];
    list.push(row.name);
    pestsByRule.set(row.usageRuleId, list);
  }

  const limitsByRule = new Map<string, { ordinalPosition: number; limitText: string }[]>();
  for (const row of limitRows) {
    const list = limitsByRule.get(row.usageRuleId) ?? [];
    list.push({ ordinalPosition: row.ordinalPosition, limitText: row.limitText });
    limitsByRule.set(row.usageRuleId, list);
  }

  const pesticides: NormalizedPesticide[] = pesticideRows.map((row) => ({
    ...row,
    ingredients: ingredientsByReg.get(row.registrationNumber) ?? [],
  }));

  const usageRules: UsageSnapshot[] = usageRows.map((row) => {
    const limits = limitsByRule.get(row.id) ?? [];
    const maxOrdinal = limits.reduce((max, limit) => Math.max(max, limit.ordinalPosition), 0);
    const ingredientLimitTexts: (string | null)[] = Array.from({ length: maxOrdinal }, () => null);
    for (const limit of limits) ingredientLimitTexts[limit.ordinalPosition - 1] = limit.limitText;
    return { ...row, pests: pestsByRule.get(row.id) ?? [], ingredientLimitTexts };
  });

  return { pesticides, usageRules };
}
