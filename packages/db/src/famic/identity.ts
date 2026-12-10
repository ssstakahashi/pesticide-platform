import { createHash } from 'node:crypto';
import type { NormalizedUsageRule } from './types';

/** 同じ入力文字列から常に同じ UUID を得る（FAMIC 同期の適用ルール ID） */
export function deterministicUuid(input: string): string {
  const h = createHash('sha1').update(input).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * 適用ルールの ID。登録番号・作物・病害虫・希釈・使用時期などが材料。
 * 散布液量・本剤の使用回数・有効成分の総使用回数・くん蒸条件は含めない（同期時は同じ ID のまま上書きされる）。
 */
export function usageRuleId(
  rule: Pick<
    NormalizedUsageRule,
    | 'registrationNumber'
    | 'rawCropName'
    | 'pests'
    | 'applicationPlace'
    | 'purpose'
    | 'applicationMethod'
    | 'dilutionText'
    | 'usageTimingText'
    | 'zoneName'
    | 'soilType'
    | 'appliedPesticideName'
  >,
): string {
  return deterministicUuid(
    JSON.stringify([
      rule.registrationNumber,
      rule.rawCropName,
      rule.pests,
      rule.applicationPlace,
      rule.purpose,
      rule.applicationMethod,
      rule.dilutionText,
      rule.usageTimingText,
      rule.zoneName,
      rule.soilType,
      rule.appliedPesticideName,
    ]),
  );
}

/** 同期と同じ順で、基本部に無い行を除き、同じ ID は先勝ちで1件にまとめる */
export function dedupeUsageRules(
  rules: NormalizedUsageRule[],
  knownRegistrationNumbers: Set<string>,
): { rules: { id: string; rule: NormalizedUsageRule }[]; skipped: number; duplicates: number } {
  let skipped = 0;
  let duplicates = 0;
  const seen = new Set<string>();
  const out: { id: string; rule: NormalizedUsageRule }[] = [];
  for (const rule of rules) {
    if (!knownRegistrationNumbers.has(rule.registrationNumber)) {
      skipped++;
      continue;
    }
    const id = usageRuleId(rule);
    if (seen.has(id)) {
      duplicates++;
      continue;
    }
    seen.add(id);
    out.push({ id, rule });
  }
  return { rules: out, skipped, duplicates };
}
