import { dedupeUsageRules } from './identity';
import type { FamicDataset, NormalizedPesticide, NormalizedUsageRule } from './types';

export type UsageSnapshot = NormalizedUsageRule & { id: string };

export type DbSnapshot = {
  pesticides: NormalizedPesticide[];
  usageRules: UsageSnapshot[];
};

export type FieldChange = {
  field: string;
  before: string | null;
  after: string | null;
};

export type FamicDiffSource = {
  name: string;
  sha256: string;
  sourceDate: string | null;
};

export type UsageChange = {
  registrationNumber: string;
  pesticideName: string;
  kind: 'added' | 'removed' | 'changed';
  /** 削除・変更はデータベース側の ID。追加はファイル側の ID */
  usageRuleId: string;
  /** 変更後の ID。追加・削除では null。同じ ID の項目差だけなら usageRuleId と同じ */
  nextUsageRuleId: string | null;
  crop: string;
  pests: string | null;
  changes: FieldChange[];
};

export type FamicDiffReport = {
  version: 1;
  generatedAt: string;
  readOnly: true;
  sources: FamicDiffSource[];
  summary: {
    filePesticides: number;
    dbPesticides: number;
    added: number;
    expired: number;
    changed: number;
    unchanged: number;
    pesticideFieldChanges: number;
    usageAdded: number;
    usageRemoved: number;
    usageChanged: number;
    /** usageChanged のうち、表示項目は同じで適用ルール ID だけが作り直される件数 */
    usageIdRewrites: number;
    addedUsageRules: number;
    expiredUsageRules: number;
    duplicateUsageRulesSkipped: number;
    usageRulesSkipped: number;
  };
  added: { registrationNumber: string; name: string; usageRules: number }[];
  expired: { registrationNumber: string; name: string; usageRules: number }[];
  pesticideChanges: { registrationNumber: string; name: string; changes: FieldChange[] }[];
  /** ファイルとデータベースの両方にある農薬の適用差。新規・失効の農薬の適用は件数だけ summary に出す */
  usageChanges: UsageChange[];
  changedRegistrationNumbers: string[];
};

const USAGE_FIELD_LABELS = {
  crop: '作物',
  pests: '病害虫',
  dilution: '希釈倍数',
  liquidAmount: '散布液量',
  timing: '使用時期',
  maxApplications: '本剤の使用回数',
  ingredientTotals: '有効成分の総使用回数',
  place: '適用場所',
  purpose: '使用目的',
  method: '使用方法',
  zone: '適用地帯名',
  soil: '適用土壌',
  appliedName: '適用農薬名',
  fumigationTime: 'くん蒸時間',
  fumigationTemperature: 'くん蒸温度',
} as const;

type UsageField = keyof typeof USAGE_FIELD_LABELS;

const USAGE_FIELDS = Object.keys(USAGE_FIELD_LABELS) as UsageField[];

/** ID に含まれないため、同じ適用ルール ID のまま上書きされる項目 */
const NON_IDENTITY_FIELDS = [
  'liquidAmount',
  'maxApplications',
  'ingredientTotals',
  'fumigationTime',
  'fumigationTemperature',
] as const satisfies readonly UsageField[];

/** この件数を超える項目差は、別ルールの追加と削除として残す */
const MAX_PAIR_DISTANCE = 3;

type UsageView = {
  id: string;
  registrationNumber: string;
  fields: Record<UsageField, string | null>;
};

function blank(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function formatPests(pests: string[]): string | null {
  const names = [...new Set(pests.map((pest) => pest.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
  return names.length ? names.join('、') : null;
}

function formatLimits(texts: (string | null)[]): string | null {
  const parts: string[] = [];
  texts.forEach((text, index) => {
    const value = blank(text);
    if (value) parts.push(`${index + 1}:${value}`);
  });
  return parts.length ? parts.join(' / ') : null;
}

function formatIngredients(items: { name: string; concentrationText: string | null }[]): string | null {
  if (items.length === 0) return null;
  return items
    .map((item) => (blank(item.concentrationText) ? `${item.name} ${item.concentrationText!.trim()}` : item.name))
    .join('、');
}

function compareReg(a: string, b: string): number {
  return a.localeCompare(b, 'ja', { numeric: true });
}

function toView(rule: UsageSnapshot): UsageView {
  return {
    id: rule.id,
    registrationNumber: rule.registrationNumber,
    fields: {
      crop: blank(rule.rawCropName) ?? '',
      pests: formatPests(rule.pests),
      dilution: blank(rule.dilutionText),
      liquidAmount: blank(rule.liquidAmount),
      timing: blank(rule.usageTimingText),
      maxApplications: blank(rule.maxApplicationsText),
      ingredientTotals: formatLimits(rule.ingredientLimitTexts),
      place: blank(rule.applicationPlace),
      purpose: blank(rule.purpose),
      method: blank(rule.applicationMethod),
      zone: blank(rule.zoneName),
      soil: blank(rule.soilType),
      appliedName: blank(rule.appliedPesticideName),
      fumigationTime: blank(rule.fumigationTime),
      fumigationTemperature: blank(rule.fumigationTemperature),
    },
  };
}

function fieldDistance(left: UsageView, right: UsageView): number {
  let distance = 0;
  for (const key of USAGE_FIELDS) if (left.fields[key] !== right.fields[key]) distance++;
  return distance;
}

function diffFields(before: UsageView, after: UsageView, keys: readonly UsageField[]): FieldChange[] {
  const changes: FieldChange[] = [];
  if (before.id !== after.id) changes.push({ field: '適用ルールID', before: before.id, after: after.id });
  for (const key of keys) {
    if (before.fields[key] !== after.fields[key]) {
      changes.push({ field: USAGE_FIELD_LABELS[key], before: before.fields[key], after: after.fields[key] });
    }
  }
  return changes;
}

function snapshotChanges(view: UsageView, kind: 'added' | 'removed'): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const key of USAGE_FIELDS) {
    const value = view.fields[key];
    if (value == null && key !== 'crop') continue;
    changes.push(
      kind === 'added'
        ? { field: USAGE_FIELD_LABELS[key], before: null, after: value }
        : { field: USAGE_FIELD_LABELS[key], before: value, after: null },
    );
  }
  return changes;
}

type BestMatch = { id: string; distance: number; tied: boolean };

function bestMatches(from: UsageView[], to: UsageView[]): Map<string, BestMatch> {
  const matches = new Map<string, BestMatch>();
  for (const source of from) {
    let best: { id: string; distance: number } | undefined;
    let tied = false;
    for (const target of to) {
      const distance = fieldDistance(source, target);
      if (distance > MAX_PAIR_DISTANCE) continue;
      if (!best || distance < best.distance) {
        best = { id: target.id, distance };
        tied = false;
      } else if (distance === best.distance) {
        tied = true;
      }
    }
    if (best) matches.set(source.id, { ...best, tied });
  }
  return matches;
}

/** 同じ ID を優先し、残った行は項目差が小さい相互最近傍だけを変更として結ぶ */
function pairUnmatched(dbRules: UsageView[], fileRules: UsageView[]): { db: UsageView; file: UsageView }[] {
  const dbToFile = bestMatches(dbRules, fileRules);
  const fileToDb = bestMatches(fileRules, dbRules);
  const fileById = new Map(fileRules.map((rule) => [rule.id, rule]));
  const pairs: { db: UsageView; file: UsageView }[] = [];
  for (const dbRule of dbRules) {
    const forward = dbToFile.get(dbRule.id);
    if (!forward || forward.tied) continue;
    const back = fileToDb.get(forward.id);
    if (!back || back.tied || back.id !== dbRule.id) continue;
    const fileRule = fileById.get(forward.id);
    if (fileRule) pairs.push({ db: dbRule, file: fileRule });
  }
  return pairs;
}

function pesticideFieldChanges(before: NormalizedPesticide, after: NormalizedPesticide): FieldChange[] {
  const fields: { label: string; before: string | null; after: string | null }[] = [
    { label: '名称', before: blank(before.name), after: blank(after.name) },
    { label: '登録者', before: blank(before.registrantName), after: blank(after.registrantName) },
    { label: '剤型', before: blank(before.formulationType), after: blank(after.formulationType) },
    {
      label: '有効成分',
      before: formatIngredients(before.ingredients),
      after: formatIngredients(after.ingredients),
    },
    { label: '農薬の種類', before: blank(before.pesticideType), after: blank(after.pesticideType) },
    { label: '用途', before: blank(before.usageCategory), after: blank(after.usageCategory) },
    {
      label: '混合数',
      before: before.mixtureCount == null ? null : String(before.mixtureCount),
      after: after.mixtureCount == null ? null : String(after.mixtureCount),
    },
    { label: '登録年月日', before: blank(before.registeredDate), after: blank(after.registeredDate) },
  ];
  return fields
    .filter((field) => field.before !== field.after)
    .map((field) => ({ field: field.label, before: field.before, after: field.after }));
}

function countByReg(rules: { registrationNumber: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const rule of rules) counts.set(rule.registrationNumber, (counts.get(rule.registrationNumber) ?? 0) + 1);
  return counts;
}

function groupByReg(rules: UsageView[]): Map<string, UsageView[]> {
  const groups = new Map<string, UsageView[]>();
  for (const rule of rules) {
    const list = groups.get(rule.registrationNumber);
    if (list) list.push(rule);
    else groups.set(rule.registrationNumber, [rule]);
  }
  return groups;
}

function usageChange(
  kind: UsageChange['kind'],
  dbRule: UsageView | null,
  fileRule: UsageView | null,
  changes: FieldChange[],
  names: Map<string, string>,
): UsageChange {
  const view = (kind === 'added' ? fileRule : dbRule)!;
  const next = fileRule && kind === 'changed' ? fileRule : null;
  return {
    registrationNumber: view.registrationNumber,
    pesticideName: names.get(view.registrationNumber) ?? '',
    kind,
    usageRuleId: view.id,
    nextUsageRuleId: next ? next.id : null,
    crop: (next ?? view).fields.crop ?? '',
    pests: (next ?? view).fields.pests,
    changes,
  };
}

export function compareFamicDataset(
  dataset: FamicDataset,
  db: DbSnapshot,
): Omit<FamicDiffReport, 'version' | 'generatedAt' | 'readOnly' | 'sources'> {
  const known = new Set(dataset.pesticides.map((pesticide) => pesticide.registrationNumber));
  const prepared = dedupeUsageRules(dataset.usageRules, known);
  const fileUsage: UsageSnapshot[] = prepared.rules.map(({ id, rule }) => ({ id, ...rule }));

  const dbByReg = new Map(db.pesticides.map((pesticide) => [pesticide.registrationNumber, pesticide]));
  const fileByReg = new Map(dataset.pesticides.map((pesticide) => [pesticide.registrationNumber, pesticide]));
  const names = new Map<string, string>();
  for (const pesticide of db.pesticides) names.set(pesticide.registrationNumber, pesticide.name);
  for (const pesticide of dataset.pesticides) names.set(pesticide.registrationNumber, pesticide.name);

  const fileUsageCounts = countByReg(fileUsage);
  const dbUsageCounts = countByReg(db.usageRules);
  const addedRegs = [...fileByReg.keys()].filter((reg) => !dbByReg.has(reg)).sort(compareReg);
  const expiredRegs = [...dbByReg.keys()].filter((reg) => !fileByReg.has(reg)).sort(compareReg);
  const sharedRegs = new Set([...fileByReg.keys()].filter((reg) => dbByReg.has(reg)));

  const added = addedRegs.map((registrationNumber) => ({
    registrationNumber,
    name: fileByReg.get(registrationNumber)!.name,
    usageRules: fileUsageCounts.get(registrationNumber) ?? 0,
  }));
  const expired = expiredRegs.map((registrationNumber) => ({
    registrationNumber,
    name: dbByReg.get(registrationNumber)!.name,
    usageRules: dbUsageCounts.get(registrationNumber) ?? 0,
  }));

  const pesticideChanges = [...sharedRegs].sort(compareReg).flatMap((registrationNumber) => {
    const changes = pesticideFieldChanges(dbByReg.get(registrationNumber)!, fileByReg.get(registrationNumber)!);
    if (changes.length === 0) return [];
    return [{ registrationNumber, name: names.get(registrationNumber) ?? '', changes }];
  });

  const fileViews = fileUsage.filter((rule) => sharedRegs.has(rule.registrationNumber)).map(toView);
  const dbViews = db.usageRules.filter((rule) => sharedRegs.has(rule.registrationNumber)).map(toView);
  const fileViewById = new Map(fileViews.map((rule) => [rule.id, rule]));
  const matchedFileIds = new Set<string>();
  const usageChanges: UsageChange[] = [];

  const unmatchedDb: UsageView[] = [];
  for (const dbRule of dbViews) {
    const fileRule = fileViewById.get(dbRule.id);
    if (!fileRule) {
      unmatchedDb.push(dbRule);
      continue;
    }
    matchedFileIds.add(fileRule.id);
    const changes = diffFields(dbRule, fileRule, NON_IDENTITY_FIELDS);
    if (changes.length > 0) usageChanges.push(usageChange('changed', dbRule, fileRule, changes, names));
  }
  const unmatchedFile = fileViews.filter((rule) => !matchedFileIds.has(rule.id));
  const unmatchedDbByReg = groupByReg(unmatchedDb);
  const unmatchedFileByReg = groupByReg(unmatchedFile);
  const regs = new Set([...unmatchedDbByReg.keys(), ...unmatchedFileByReg.keys()]);

  for (const registrationNumber of regs) {
    const dbRules = unmatchedDbByReg.get(registrationNumber) ?? [];
    const fileRules = unmatchedFileByReg.get(registrationNumber) ?? [];
    const pairs = pairUnmatched(dbRules, fileRules);
    const pairedDb = new Set(pairs.map((pair) => pair.db.id));
    const pairedFile = new Set(pairs.map((pair) => pair.file.id));
    for (const pair of pairs) {
      const changes = diffFields(pair.db, pair.file, USAGE_FIELDS);
      if (changes.length > 0) usageChanges.push(usageChange('changed', pair.db, pair.file, changes, names));
    }
    for (const dbRule of dbRules) {
      if (!pairedDb.has(dbRule.id)) {
        usageChanges.push(usageChange('removed', dbRule, null, snapshotChanges(dbRule, 'removed'), names));
      }
    }
    for (const fileRule of fileRules) {
      if (!pairedFile.has(fileRule.id)) {
        usageChanges.push(usageChange('added', null, fileRule, snapshotChanges(fileRule, 'added'), names));
      }
    }
  }

  usageChanges.sort((a, b) => {
    const byReg = compareReg(a.registrationNumber, b.registrationNumber);
    if (byReg !== 0) return byReg;
    const kindOrder = { changed: 0, added: 1, removed: 2 };
    const byKind = kindOrder[a.kind] - kindOrder[b.kind];
    if (byKind !== 0) return byKind;
    return a.crop.localeCompare(b.crop, 'ja') || (a.pests ?? '').localeCompare(b.pests ?? '', 'ja');
  });

  const changedRegs = new Set<string>([
    ...pesticideChanges.map((change) => change.registrationNumber),
    ...usageChanges.map((change) => change.registrationNumber),
  ]);
  const usageIdRewrites = usageChanges.filter(
    (change) => change.kind === 'changed' && change.changes.length === 1 && change.changes[0]?.field === '適用ルールID',
  ).length;

  return {
    summary: {
      filePesticides: dataset.pesticides.length,
      dbPesticides: db.pesticides.length,
      added: added.length,
      expired: expired.length,
      changed: changedRegs.size,
      unchanged: sharedRegs.size - changedRegs.size,
      pesticideFieldChanges: pesticideChanges.length,
      usageAdded: usageChanges.filter((change) => change.kind === 'added').length,
      usageRemoved: usageChanges.filter((change) => change.kind === 'removed').length,
      usageChanged: usageChanges.filter((change) => change.kind === 'changed').length,
      usageIdRewrites,
      addedUsageRules: added.reduce((sum, pesticide) => sum + pesticide.usageRules, 0),
      expiredUsageRules: expired.reduce((sum, pesticide) => sum + pesticide.usageRules, 0),
      duplicateUsageRulesSkipped: prepared.duplicates,
      usageRulesSkipped: prepared.skipped,
    },
    added,
    expired,
    pesticideChanges,
    usageChanges,
    changedRegistrationNumbers: [...changedRegs].sort(compareReg),
  };
}

export function buildFamicDiffReport(input: {
  generatedAt: string;
  sources: FamicDiffSource[];
  dataset: FamicDataset;
  db: DbSnapshot;
}): FamicDiffReport {
  return {
    version: 1,
    generatedAt: input.generatedAt,
    readOnly: true,
    sources: input.sources,
    ...compareFamicDataset(input.dataset, input.db),
  };
}

function show(value: string | null): string {
  return value == null || value === '' ? '（空）' : value;
}

export function renderFamicDiffMarkdown(report: FamicDiffReport): string {
  const { summary } = report;
  const lines: string[] = [
    '# FAMIC 差分レポート',
    '',
    'データベースは読み取りのみで、このコマンドは何も書き込みません。',
    '',
    `- 比較日時: ${report.generatedAt}`,
  ];
  if (report.sources.length === 0) lines.push('- 入力: （テストまたは未指定）');
  for (const source of report.sources) {
    lines.push(`- 入力: ${source.name}`);
    lines.push(`  - sha256: ${source.sha256}`);
    lines.push(`  - ファイル名から読んだ時点: ${source.sourceDate ?? '不明'}`);
  }
  lines.push(
    '',
    '## 概要',
    '',
    '| 項目 | 件数 |',
    '| --- | ---: |',
    `| ファイルの農薬 | ${summary.filePesticides} |`,
    `| データベースの農薬 | ${summary.dbPesticides} |`,
    `| 新規の登録番号 | ${summary.added} |`,
    `| ファイルに無い登録番号 | ${summary.expired} |`,
    `| 内容が変わった農薬 | ${summary.changed} |`,
    `| 変わっていない農薬 | ${summary.unchanged} |`,
    `| 登録情報の項目が変わった農薬 | ${summary.pesticideFieldChanges} |`,
    `| 適用の変更（両方にある農薬） | ${summary.usageChanged} |`,
    `| 適用の追加（両方にある農薬） | ${summary.usageAdded} |`,
    `| 適用の削除（両方にある農薬） | ${summary.usageRemoved} |`,
    `| うち適用IDだけの作り直し | ${summary.usageIdRewrites} |`,
    `| 新規農薬に含まれる適用 | ${summary.addedUsageRules} |`,
    `| ファイルに無い農薬に含まれる適用 | ${summary.expiredUsageRules} |`,
    `| 基本部に無いため読み飛ばした適用 | ${summary.usageRulesSkipped} |`,
    `| 同一IDで重複した適用 | ${summary.duplicateUsageRulesSkipped} |`,
    '',
    '## 新規の登録番号',
    '',
  );
  if (report.added.length === 0) lines.push('なし', '');
  else {
    for (const pesticide of report.added) {
      lines.push(`- ${pesticide.registrationNumber} ${pesticide.name}（適用 ${pesticide.usageRules} 件）`);
    }
    lines.push('');
  }

  lines.push('## ファイルに無い登録番号', '');
  if (report.expired.length === 0) lines.push('なし', '');
  else {
    for (const pesticide of report.expired) {
      lines.push(`- ${pesticide.registrationNumber} ${pesticide.name}（適用 ${pesticide.usageRules} 件）`);
    }
    lines.push('');
  }

  lines.push('## 登録情報の変更', '');
  if (report.pesticideChanges.length === 0) lines.push('なし', '');
  else {
    for (const pesticide of report.pesticideChanges) {
      lines.push(`### ${pesticide.registrationNumber} ${pesticide.name}`, '');
      for (const change of pesticide.changes) {
        lines.push(`- ${change.field}: ${show(change.before)} → ${show(change.after)}`);
      }
      lines.push('');
    }
  }

  lines.push('## 適用・使用方法の変更', '');
  if (report.usageChanges.length === 0) lines.push('なし', '');
  else {
    let current = '';
    for (const change of report.usageChanges) {
      if (change.registrationNumber !== current) {
        current = change.registrationNumber;
        lines.push(`### ${change.registrationNumber} ${change.pesticideName}`, '');
      }
      const kindLabel = change.kind === 'added' ? '追加' : change.kind === 'removed' ? '削除' : '変更';
      lines.push(`#### ${kindLabel}（作物: ${show(change.crop)} / 病害虫: ${show(change.pests)}）`, '');
      if (change.kind === 'changed') {
        for (const field of change.changes) {
          lines.push(`- ${field.field}: ${show(field.before)} → ${show(field.after)}`);
        }
      } else {
        for (const field of change.changes) {
          lines.push(`- ${field.field}: ${show(change.kind === 'added' ? field.after : field.before)}`);
        }
      }
      lines.push('');
    }
  }

  lines.push(
    '## 読み方',
    '',
    '- 新規と「ファイルに無い登録番号」は登録番号単位です。その農薬の適用は1行ずつ並べず、件数だけを示します。',
    '- 適用ルールの ID は、登録番号・作物・病害虫・希釈倍数・使用時期・使用方法などから決まります。これらが変わると別 ID になります。',
    '- 散布液量・本剤の使用回数・有効成分の総使用回数・くん蒸時間・くん蒸温度は ID に含まれません。同じ ID のまま同期で上書きされます。',
    '- 同じ ID が無い行は、項目の差が 3 以内で、互いに最も近い相手が一人だけのとき「変更」にまとめます。それ以外は追加と削除です。',
    '- 病害虫の並びだけが違う場合は、表示は同じでも ID が作り直されます。同期すると古い行は削除され、新しい ID が入ります。',
    '',
  );
  return lines.join('\n');
}

export function renderFamicDiffSummary(report: FamicDiffReport): string {
  const { summary } = report;
  return [
    'FAMIC 差分（データベースは変更していません）',
    `新規 ${summary.added} / 変更 ${summary.changed} / ファイルに無い ${summary.expired} / 変更なし ${summary.unchanged}`,
    `登録情報の変更 ${summary.pesticideFieldChanges} 件`,
    `適用: 変更 ${summary.usageChanged}（うち ID のみ ${summary.usageIdRewrites}） / 追加 ${summary.usageAdded} / 削除 ${summary.usageRemoved}`,
  ].join('\n');
}
