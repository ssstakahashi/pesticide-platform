import { parseArgs } from 'node:util';
import { createDb } from '../src/client';
import { loadEnvFile, requireDatabaseUrl } from '../src/env';
import {
  CROP_HIERARCHY,
  INGREDIENT_META,
  bundleSha256,
  compareFamicDataset,
  dedupeUsageRules,
  importFamicDataset,
  latestSourceDate,
  loadFamicDbSnapshot,
  loadFamicSource,
  mapFamicTables,
} from '../src/famic';

/**
 * FAMIC 農薬登録情報の同期バッチ
 *   pnpm famic:sync -- [--expire] [--dry-run] <ZIP/CSVのパスまたはURL ...>
 * 引数省略時は FAMIC_SOURCES（カンマ区切り）を使う。
 * dry-run 以外では取込記録を残し、内容が変わった農薬の照合記録を失効させる。
 */
export async function runFamicSync(argv = process.argv.slice(2)) {
  loadEnvFile();
  const { values, positionals } = parseArgs({
    args: argv[0] === '--' ? argv.slice(1) : argv,
    allowPositionals: true,
    options: {
      expire: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
    },
  });

  const sources = positionals.length
    ? positionals
    : (process.env.FAMIC_SOURCES ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
  if (sources.length === 0) {
    throw new Error('取込元を引数か FAMIC_SOURCES で指定してください');
  }

  const loaded = await Promise.all(sources.map((source) => loadFamicSource(source)));
  for (const file of loaded) {
    console.log(`ファイル: ${file.fileName} sha256=${file.sha256} 時点=${file.sourceDate ?? '不明'}`);
    for (const table of file.tables) console.log(`読込: ${table.name} (${table.rows.length}行)`);
  }

  const dataset = mapFamicTables(loaded.flatMap((file) => file.tables));
  console.log(`正規化: 農薬 ${dataset.pesticides.length}件 / 適用 ${dataset.usageRules.length}件`);

  const { db, pool } = createDb(requireDatabaseUrl());
  try {
    const comparison = compareFamicDataset(dataset, await loadFamicDbSnapshot(db));
    console.log(
      `差分: 新規 ${comparison.summary.added} / 変更 ${comparison.summary.changed} / ファイルに無い ${comparison.summary.expired}（適用 変更 ${comparison.summary.usageChanged}、追加 ${comparison.summary.usageAdded}、削除 ${comparison.summary.usageRemoved}）`,
    );
    console.log('項目ごとの差は pnpm famic:diff で確認できます');

    const prepared = dedupeUsageRules(
      dataset.usageRules,
      new Set(dataset.pesticides.map((pesticide) => pesticide.registrationNumber)),
    );
    const summary = await importFamicDataset(db, dataset, {
      cropHierarchy: CROP_HIERARCHY,
      ingredientMeta: INGREDIENT_META,
      expire: values.expire,
      dryRun: values['dry-run'],
      importRecord: values['dry-run']
        ? undefined
        : {
            fileName: loaded.map((file) => file.fileName).join('、'),
            sourceDate: latestSourceDate(loaded.map((file) => file.sourceDate)),
            fetchedAt: new Date(Math.min(...loaded.map((file) => file.fetchedAt.getTime()))),
            sha256: bundleSha256(loaded.map((file) => file.sha256)),
            files: loaded.map((file) => ({
              name: file.fileName,
              sha256: file.sha256,
              sourceDate: file.sourceDate,
            })),
            pesticideCount: dataset.pesticides.length,
            usageRuleCount: prepared.rules.length,
            addedCount: comparison.summary.added,
            changedCount: comparison.summary.changed,
            expiredCount: comparison.summary.expired,
            expireApplied: values.expire,
            changedRegistrationNumbers: comparison.changedRegistrationNumbers,
          },
      log: console.log,
    });
    console.log('同期結果:', {
      ...summary,
      unclassifiedCrops: summary.unclassifiedCrops.length,
      missingRegistrationNumbers: summary.missingRegistrationNumbers.length,
    });
    if (!values['dry-run']) console.log('取込記録を保存しました');
    if (summary.unclassifiedCrops.length) {
      console.log(
        `作物階層が未設定の作物: ${summary.unclassifiedCrops.slice(0, 50).join('、')}${summary.unclassifiedCrops.length > 50 ? ' ...' : ''}`,
      );
    }
    if (summary.missingRegistrationNumbers.length && !values.expire) {
      console.log(
        'データセットに無い登録番号があります（失効の可能性）。削除するには --expire を付けて実行してください',
      );
    }
    return summary;
  } finally {
    await pool.end();
  }
}

if (import.meta.filename === process.argv[1]) {
  runFamicSync().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
