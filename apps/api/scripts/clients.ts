import { parseArgs } from 'node:util';
import { CreateApiClientRequestSchema } from '@pesticide/api-contract';
import { createDb, loadEnvFile, requireDatabaseUrl } from '@pesticide/db';
import {
  ApiClientSlugConflictError,
  createApiClient,
  revokeApiClientKeyById,
  suspendApiClientBySlug,
} from '../src/services/api-clients';

function commandArgs(argv: string[]): string[] {
  return argv[0] === '--' ? argv.slice(1) : argv;
}

/**
 * 連携アプリと最初の APIキーを発行する。鍵の実体はこの表示だけで、データベースには保存しない。
 *   pnpm clients:create -- --name "○○日誌" --slug example-diary --scopes catalog:read,verify:use --origins https://diary.example --rate 120
 */
export async function runCreateClient(argv: string[]) {
  loadEnvFile();
  const { values } = parseArgs({
    args: commandArgs(argv),
    options: {
      name: { type: 'string' },
      slug: { type: 'string' },
      scopes: { type: 'string' },
      origins: { type: 'string', default: '' },
      rate: { type: 'string', default: '120' },
      note: { type: 'string' },
      expires: { type: 'string' },
    },
  });
  if (!values.name || !values.slug || !values.scopes) {
    throw new Error('--name、--slug、--scopes を指定してください');
  }

  const parsed = CreateApiClientRequestSchema.safeParse({
    name: values.name,
    slug: values.slug,
    scopes: values.scopes
      .split(',')
      .map((scope) => scope.trim())
      .filter(Boolean),
    rateLimitPerMinute: Number(values.rate),
    allowedOrigins: values.origins
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    note: values.note,
    expiresAt: values.expires,
  });
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join('\n'));
  }

  const { db, pool } = createDb(requireDatabaseUrl());
  try {
    const created = await createApiClient(db, parsed.data, 'cli');
    console.log(`アプリを登録しました: ${created.client.name} (${created.client.slug})`);
    console.log(`id: ${created.client.id}`);
    console.log(`APIキー（この表示だけ）: ${created.apiKey}`);
  } catch (error) {
    if (error instanceof ApiClientSlugConflictError) throw new Error(error.message);
    throw error;
  } finally {
    await pool.end();
  }
}

/**
 * 連携アプリを停止するか、APIキーを1つ失効させる。
 *   pnpm clients:revoke -- --slug example-diary
 *   pnpm clients:revoke -- --key-id <uuid>
 */
export async function runRevokeClient(argv: string[]) {
  loadEnvFile();
  const { values } = parseArgs({
    args: commandArgs(argv),
    options: {
      slug: { type: 'string' },
      'key-id': { type: 'string' },
    },
  });
  if (Boolean(values.slug) === Boolean(values['key-id'])) {
    throw new Error('--slug でアプリを停止するか、--key-id で鍵を失効するか、どちらか一方を指定してください');
  }

  const { db, pool } = createDb(requireDatabaseUrl());
  try {
    if (values.slug) {
      const client = await suspendApiClientBySlug(db, values.slug);
      if (!client) throw new Error('連携アプリが見つかりません');
      console.log(`停止しました: ${client.name} (${client.slug})`);
      return;
    }
    const revoked = await revokeApiClientKeyById(db, values['key-id'] ?? '');
    if (!revoked) throw new Error('APIキーが見つかりません');
    console.log(revoked.alreadyRevoked ? `すでに失効しています: ${revoked.id}` : `失効しました: ${revoked.id}`);
  } finally {
    await pool.end();
  }
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  const run = command === 'create' ? runCreateClient(rest) : command === 'revoke' ? runRevokeClient(rest) : null;
  if (!run) {
    console.error('使い方: tsx scripts/clients.ts create|revoke');
    process.exit(1);
  }
  run.catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}

if (import.meta.filename === process.argv[1]) main();
