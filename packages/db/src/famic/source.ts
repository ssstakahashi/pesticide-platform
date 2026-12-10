import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import AdmZip from 'adm-zip';
import { parse } from 'csv-parse/sync';
import iconv from 'iconv-lite';

export type CsvTable = { name: string; header: string[]; rows: Record<string, string>[] };

export type FamicSourceFile = {
  /** 引数で渡されたパスまたは URL */
  source: string;
  fileName: string;
  sha256: string;
  /** ファイル名または URL から読めた YYYY-MM-DD。無ければ null */
  sourceDate: string | null;
  tables: CsvTable[];
  fetchedAt: Date;
};

async function fetchBytes(source: string): Promise<Buffer> {
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error(`ダウンロードに失敗しました: ${source} (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
  return readFile(source);
}

/** UTF-8 として不正なバイト列なら Shift_JIS(CP932) とみなして変換する */
export function decodeCsv(bytes: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return iconv.decode(bytes, 'cp932');
  }
}

function parseCsv(name: string, text: string): CsvTable {
  const records: string[][] = parse(text, { relax_column_count: true, skip_empty_lines: true, bom: true });
  const [header = [], ...body] = records;
  const keys = header.map((h) => h.normalize('NFKC').replace(/\s+/g, ''));
  const rows = body.map((cells) => Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? ''])));
  return { name, header: keys, rows };
}

/** ファイル名や URL に含まれる日付（YYYYMMDD / YYYY-MM-DD など）を YYYY-MM-DD にする。複数あれば最後の妥当な日付 */
export function deriveSourceDate(source: string): string | null {
  const base = source.split(/[?#]/)[0] ?? source;
  const matches = [...base.matchAll(/(20\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])/g)];
  for (let i = matches.length - 1; i >= 0; i--) {
    const match = matches[i];
    if (!match?.[1] || !match[2] || !match[3]) continue;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) {
      return `${match[1]}-${match[2]}-${match[3]}`;
    }
  }
  return null;
}

/** 1件ならその sha256。複数なら「各 sha256 を改行で連結した文字列」の sha256 */
export function bundleSha256(sha256s: string[]): string {
  if (sha256s.length === 0) throw new Error('sha256 が空です');
  if (sha256s.length === 1) return sha256s[0]!;
  return createHash('sha256').update(sha256s.join('\n')).digest('hex');
}

/** ISO 日付のうち最も新しいもの。無ければ null */
export function latestSourceDate(dates: (string | null | undefined)[]): string | null {
  const valid = dates.filter((date): date is string => Boolean(date)).sort();
  return valid.at(-1) ?? null;
}

function fileNameFromSource(source: string): string {
  if (/^https?:\/\//.test(source)) {
    try {
      const url = new URL(source);
      const name = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '');
      return name || url.hostname;
    } catch {
      return source;
    }
  }
  return basename(source);
}

function tablesFromBytes(name: string, bytes: Buffer): CsvTable[] {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) return [parseCsv(name, decodeCsv(bytes))];

  return new AdmZip(bytes)
    .getEntries()
    .filter((entry) => !entry.isDirectory && /\.csv$/i.test(entry.entryName))
    .map((entry) => parseCsv(entry.entryName, decodeCsv(entry.getData())));
}

/** ZIP（複数CSV）または CSV 単体を、ハッシュと出典日つきで読み込む */
export async function loadFamicSource(source: string): Promise<FamicSourceFile> {
  const fetchedAt = new Date();
  const bytes = await fetchBytes(source);
  const fileName = fileNameFromSource(source);
  return {
    source,
    fileName,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sourceDate: deriveSourceDate(fileName) ?? deriveSourceDate(source),
    tables: tablesFromBytes(fileName, bytes),
    fetchedAt,
  };
}

/** ZIP（複数CSV）または CSV 単体をダウンロード／読み込みしてテーブル化する */
export async function loadCsvTables(source: string): Promise<CsvTable[]> {
  return (await loadFamicSource(source)).tables;
}
