import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { buildFamicDiffReport, compareFamicDataset, renderFamicDiffMarkdown, type UsageSnapshot } from './diff';
import { usageRuleId } from './identity';
import { bundleSha256, deriveSourceDate } from './source';
import type { FamicDataset, NormalizedPesticide, NormalizedUsageRule } from './types';

const GOLDEN_RULE: NormalizedUsageRule = {
  registrationNumber: '23623',
  rawCropName: 'すいか',
  pests: ['アブラムシ'],
  applicationPlace: null,
  purpose: null,
  applicationMethod: null,
  dilutionText: '1000倍',
  liquidAmount: null,
  usageTimingText: '収穫7日前まで',
  maxApplicationsText: null,
  fumigationTime: null,
  fumigationTemperature: null,
  soilType: null,
  zoneName: null,
  appliedPesticideName: null,
  ingredientLimitTexts: [],
};

function pesticide(
  over: Partial<NormalizedPesticide> & Pick<NormalizedPesticide, 'registrationNumber' | 'name'>,
): NormalizedPesticide {
  return {
    pesticideType: null,
    registrantName: null,
    usageCategory: null,
    formulationType: null,
    mixtureCount: null,
    registeredDate: null,
    ingredients: [],
    ...over,
  };
}

function rule(
  over: Partial<NormalizedUsageRule> & Pick<NormalizedUsageRule, 'registrationNumber' | 'rawCropName'>,
): UsageSnapshot {
  const base: NormalizedUsageRule = {
    ...GOLDEN_RULE,
    ingredientLimitTexts: [],
    pests: [],
    ...over,
  };
  return { ...base, id: usageRuleId(base) };
}

function dataset(pesticides: NormalizedPesticide[], usageRules: NormalizedUsageRule[] = []): FamicDataset {
  return { pesticides, usageRules };
}

describe('usage rule id', () => {
  it('同期と同じ材料から同じ UUID を作る', () => {
    assert.equal(usageRuleId(GOLDEN_RULE), '3b80226f-34ac-5c69-9f1d-e1238f0ddd82');
  });
});

describe('source date and hash', () => {
  it('ファイル名の日付を読む', () => {
    assert.equal(deriveSourceDate('noyaku_20261201.zip'), '2026-12-01');
    assert.equal(deriveSourceDate('noyaku-2026-12-01.csv'), '2026-12-01');
    assert.equal(deriveSourceDate('https://example.com/data/2026_12_01/famic.zip?dl=1'), '2026-12-01');
    assert.equal(deriveSourceDate('20240101_rev_20260202.zip'), '2026-02-02');
    assert.equal(deriveSourceDate('readme.txt'), null);
    assert.equal(deriveSourceDate('2026-13-01.zip'), null);
    assert.equal(deriveSourceDate('2026-02-31.zip'), null);
  });

  it('複数ファイルの sha256 を束ねる', () => {
    assert.equal(bundleSha256(['abc']), 'abc');
    assert.notEqual(bundleSha256(['abc', 'def']), 'abc');
    assert.equal(bundleSha256(['abc', 'def']), bundleSha256(['abc', 'def']));
  });
});

describe('compareFamicDataset', () => {
  const basePesticide = pesticide({
    registrationNumber: '23623',
    name: 'ダコニール1000',
    registrantName: '株式会社エス・ディー・エス バイオテック',
    formulationType: '水和剤',
    ingredients: [{ name: 'TPN', concentrationText: '40%' }],
  });
  const baseRule = rule({
    registrationNumber: '23623',
    rawCropName: 'すいか',
    pests: ['アブラムシ'],
    dilutionText: '1000倍',
    liquidAmount: '200L/10a',
    usageTimingText: '収穫7日前まで',
    maxApplicationsText: '3回以内',
    ingredientLimitTexts: ['4回以内'],
  });

  it('同じ内容なら差が無い', () => {
    const report = compareFamicDataset(dataset([basePesticide], [baseRule]), {
      pesticides: [basePesticide],
      usageRules: [baseRule],
    });
    assert.equal(report.summary.changed, 0);
    assert.equal(report.summary.unchanged, 1);
    assert.equal(report.summary.added, 0);
    assert.equal(report.summary.expired, 0);
    assert.deepEqual(report.pesticideChanges, []);
    assert.deepEqual(report.usageChanges, []);
  });

  it('新規とファイルに無い登録番号を分ける', () => {
    const incoming = pesticide({ registrationNumber: '100', name: '新規剤' });
    const current = pesticide({ registrationNumber: '200', name: '失効剤' });
    const currentRule = rule({ registrationNumber: '200', rawCropName: 'キャベツ', pests: ['アブラムシ'] });
    const report = compareFamicDataset(
      dataset([incoming], [rule({ registrationNumber: '100', rawCropName: 'トマト' })]),
      {
        pesticides: [current],
        usageRules: [currentRule],
      },
    );
    assert.deepEqual(
      report.added.map((row) => row.registrationNumber),
      ['100'],
    );
    assert.equal(report.added[0]?.usageRules, 1);
    assert.equal(report.summary.addedUsageRules, 1);
    assert.deepEqual(
      report.expired.map((row) => row.registrationNumber),
      ['200'],
    );
    assert.equal(report.expired[0]?.usageRules, 1);
    assert.equal(report.usageChanges.length, 0);
  });

  it('名称・登録者・剤型・有効成分の差を出す', () => {
    const next = pesticide({
      ...basePesticide,
      name: 'ダコニール1000フロアブル',
      registrantName: '別会社',
      formulationType: 'フロアブル',
      ingredients: [
        { name: 'TPN', concentrationText: '40%' },
        { name: 'マンゼブ', concentrationText: null },
      ],
    });
    const report = compareFamicDataset(dataset([next]), { pesticides: [basePesticide], usageRules: [] });
    const fields = report.pesticideChanges[0]?.changes.map((change) => change.field);
    assert.deepEqual(fields, ['名称', '登録者', '剤型', '有効成分']);
    assert.deepEqual(report.changedRegistrationNumbers, ['23623']);
  });

  it('散布液量・使用回数・総使用回数は同じ ID の変更として出す', () => {
    const next = rule({
      ...baseRule,
      liquidAmount: '300L/10a',
      maxApplicationsText: '2回以内',
      ingredientLimitTexts: ['3回以内'],
    });
    const report = compareFamicDataset(dataset([basePesticide], [next]), {
      pesticides: [basePesticide],
      usageRules: [baseRule],
    });
    assert.equal(report.summary.usageChanged, 1);
    assert.equal(report.summary.usageIdRewrites, 0);
    assert.equal(report.usageChanges[0]?.usageRuleId, baseRule.id);
    assert.equal(report.usageChanges[0]?.nextUsageRuleId, baseRule.id);
    assert.deepEqual(
      report.usageChanges[0]?.changes.map((change) => change.field),
      ['散布液量', '本剤の使用回数', '有効成分の総使用回数'],
    );
  });

  it('くん蒸条件も ID に無いので同じ ID の変更になる', () => {
    const current = rule({ registrationNumber: '1', rawCropName: '倉庫', fumigationTime: '24時間' });
    const next = rule({ registrationNumber: '1', rawCropName: '倉庫', fumigationTime: '48時間' });
    const report = compareFamicDataset(dataset([pesticide({ registrationNumber: '1', name: 'くん蒸剤' })], [next]), {
      pesticides: [pesticide({ registrationNumber: '1', name: 'くん蒸剤' })],
      usageRules: [current],
    });
    assert.equal(report.usageChanges[0]?.changes[0]?.field, 'くん蒸時間');
    assert.equal(report.usageChanges[0]?.changes[0]?.before, '24時間');
    assert.equal(report.usageChanges[0]?.changes[0]?.after, '48時間');
  });

  it('作物・病害虫・希釈・使用時期の変更を適用の変更として出す', () => {
    const current = rule({
      registrationNumber: '23623',
      rawCropName: 'すいか',
      pests: ['アブラムシ'],
      dilutionText: '1000倍',
      usageTimingText: '収穫7日前まで',
    });
    const nextCrop = rule({ ...current, rawCropName: 'メロン' });
    const cropDiff = compareFamicDataset(dataset([basePesticide], [nextCrop]), {
      pesticides: [basePesticide],
      usageRules: [current],
    });
    assert.equal(cropDiff.summary.usageChanged, 1);
    assert.equal(cropDiff.usageChanges[0]?.changes.find((change) => change.field === '作物')?.after, 'メロン');

    const nextPest = rule({ ...current, pests: ['ハダニ'] });
    const pestDiff = compareFamicDataset(dataset([basePesticide], [nextPest]), {
      pesticides: [basePesticide],
      usageRules: [current],
    });
    assert.equal(pestDiff.usageChanges[0]?.changes.find((change) => change.field === '病害虫')?.after, 'ハダニ');

    const nextDilution = rule({ ...current, dilutionText: '2000倍' });
    const dilutionDiff = compareFamicDataset(dataset([basePesticide], [nextDilution]), {
      pesticides: [basePesticide],
      usageRules: [current],
    });
    assert.equal(dilutionDiff.usageChanges[0]?.changes.find((change) => change.field === '希釈倍数')?.before, '1000倍');

    const nextTiming = rule({ ...current, usageTimingText: '収穫前日まで' });
    const timingDiff = compareFamicDataset(dataset([basePesticide], [nextTiming]), {
      pesticides: [basePesticide],
      usageRules: [current],
    });
    assert.equal(
      timingDiff.usageChanges[0]?.changes.find((change) => change.field === '使用時期')?.after,
      '収穫前日まで',
    );
  });

  it('病害虫の並びだけ違うときは ID の作り直しとして出す', () => {
    const current = rule({ registrationNumber: '23623', rawCropName: 'すいか', pests: ['うどんこ病', 'アブラムシ'] });
    const next = rule({ registrationNumber: '23623', rawCropName: 'すいか', pests: ['アブラムシ', 'うどんこ病'] });
    assert.notEqual(current.id, next.id);
    const report = compareFamicDataset(dataset([basePesticide], [next]), {
      pesticides: [basePesticide],
      usageRules: [current],
    });
    assert.equal(report.summary.usageIdRewrites, 1);
    assert.deepEqual(
      report.usageChanges[0]?.changes.map((change) => change.field),
      ['適用ルールID'],
    );
  });

  it('項目が離れすぎている適用は追加と削除のまま残す', () => {
    const current = rule({
      registrationNumber: '23623',
      rawCropName: 'すいか',
      pests: ['アブラムシ'],
      dilutionText: '1000倍',
      usageTimingText: '収穫7日前まで',
      applicationMethod: '散布',
    });
    const next = rule({
      registrationNumber: '23623',
      rawCropName: 'キャベツ',
      pests: ['ヨトウムシ'],
      dilutionText: '500倍',
      usageTimingText: '定植時',
      applicationMethod: '株元灌注',
    });
    const report = compareFamicDataset(dataset([basePesticide], [next]), {
      pesticides: [basePesticide],
      usageRules: [current],
    });
    assert.equal(report.summary.usageAdded, 1);
    assert.equal(report.summary.usageRemoved, 1);
    assert.equal(report.summary.usageChanged, 0);
  });

  it('重複と基本部に無い適用を数える', () => {
    const duplicated = rule({ registrationNumber: '23623', rawCropName: 'すいか', pests: ['アブラムシ'] });
    const report = compareFamicDataset(
      dataset(
        [basePesticide],
        [
          duplicated,
          { ...duplicated, liquidAmount: '別の値' },
          rule({ registrationNumber: '999', rawCropName: 'ばら' }),
        ],
      ),
      { pesticides: [basePesticide], usageRules: [duplicated] },
    );
    assert.equal(report.summary.duplicateUsageRulesSkipped, 1);
    assert.equal(report.summary.usageRulesSkipped, 1);
    assert.equal(report.summary.changed, 0);
  });

  it('Markdown は読み取り専用であることと変わった項目を書く', () => {
    const next = rule({ ...baseRule, liquidAmount: '300L/10a' });
    const report = buildFamicDiffReport({
      generatedAt: '2026-12-10T00:00:00.000Z',
      sources: [{ name: 'famic_20261201.zip', sha256: 'abc', sourceDate: '2026-12-01' }],
      dataset: dataset([basePesticide], [next]),
      db: { pesticides: [basePesticide], usageRules: [baseRule] },
    });
    const markdown = renderFamicDiffMarkdown(report);
    assert.match(markdown, /データベースは読み取りのみ/);
    assert.match(markdown, /散布液量: 200L\/10a → 300L\/10a/);
    assert.match(markdown, /2026-12-01/);
    assert.equal(report.readOnly, true);
  });
});

describe('diff command stays read-only', () => {
  it('差分コマンドとスナップショット読み出しに書き込みが無い', () => {
    const command = readFileSync(new URL('../../scripts/famic-diff.ts', import.meta.url), 'utf8');
    const snapshot = readFileSync(new URL('./snapshot.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(command, /importFamicDataset|persistFamicImport|\.insert\(|\.update\(|\.delete\(/);
    assert.doesNotMatch(snapshot, /\.insert\(|\.update\(|\.delete\(|\.execute\(/);
  });
});
