import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { createDb } from '../src/client';
import { loadEnvFile, requireDatabaseUrl } from '../src/env';
import { buildFamicDiffReport, renderFamicDiffMarkdown, renderFamicDiffSummary } from '../src/famic/diff';
import { mapFamicTables } from '../src/famic/mapping';
import { loadFamicDbSnapshot } from '../src/famic/snapshot';
import { loadFamicSource } from '../src/famic/source';

/**
 * FAMIC CSV/ZIP と現在の DB を項目ごとに比べ、Markdown と JSON を書く。
 * SELECT のみ。データベースは更新しない。
 *   pnpm famic:diff -- [--out ディレクトリ] [--stdout summary|markdown|json] <ZIP/CSV...>
 */
export async function runFamicDiff(argv = process.argv.slice(2)) {
  loadEnvFile();
  const { values, positionals } = parseArgs({
    args: argv[0] === '--' ? argv.slice(1) : argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', default: 'famic-diff-reports' },
      stdout: { type: 'string', default: 'summary' },
    },
  });
  if (!['summary', 'markdown', 'json'].includes(values.stdout)) {
    throw new Error('--stdout は summary、markdown、json のいずれかを指定してください');
  }
  if (positionals.length === 0) throw new Error('比べる ZIP または CSV のパスを指定してください');

  const loaded = await Promise.all(positionals.map((source) => loadFamicSource(source)));
  const dataset = mapFamicTables(loaded.flatMap((file) => file.tables));
  if (dataset.pesticides.length === 0) {
    throw new Error('農薬データが0件です（CSVの列名・文字コードを確認してください）');
  }

  const { db, pool } = createDb(requireDatabaseUrl());
  try {
    const report = buildFamicDiffReport({
      generatedAt: new Date().toISOString(),
      sources: loaded.map((file) => ({ name: file.fileName, sha256: file.sha256, sourceDate: file.sourceDate })),
      dataset,
      db: await loadFamicDbSnapshot(db),
    });
    const markdown = renderFamicDiffMarkdown(report);
    const json = `${JSON.stringify(report, null, 2)}\n`;
    await mkdir(values.out, { recursive: true });
    const markdownPath = join(values.out, 'famic-diff.md');
    const jsonPath = join(values.out, 'famic-diff.json');
    await writeFile(markdownPath, markdown);
    await writeFile(jsonPath, json);

    if (values.stdout === 'markdown') console.log(markdown);
    else if (values.stdout === 'json') console.log(json);
    else console.log(renderFamicDiffSummary(report));
    console.log(`Markdown: ${markdownPath}`);
    console.log(`JSON: ${jsonPath}`);
    return report;
  } finally {
    await pool.end();
  }
}

if (import.meta.filename === process.argv[1]) {
  runFamicDiff().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
