import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import type { ContentCheckResult, ContentCheckScope } from '@pesticide/api-contract';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, unwrap } from '@/lib/api';

const SCOPE_LABEL: Record<ContentCheckScope, string> = {
  registration: '登録情報',
  usage_rules: '適用・使用方法',
  official_material: '公式資料',
};

const RESULT_LABEL: Record<ContentCheckResult, string> = {
  match: '一致',
  mismatch: '不一致',
  needs_review: '要確認',
};

const RESULT_VARIANT: Record<ContentCheckResult, 'success' | 'destructive' | 'warning'> = {
  match: 'success',
  mismatch: 'destructive',
  needs_review: 'warning',
};

const selectClass =
  'border-input bg-transparent h-9 w-full rounded-md border px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]';

const verificationKey = ['admin', 'verifications'] as const;

export function ContentVerificationPanel() {
  const [scope, setScope] = useState<ContentCheckScope | undefined>();
  const [result, setResult] = useState<ContentCheckResult | undefined>();
  const [stale, setStale] = useState<'current' | 'stale' | 'all'>('current');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [appliedRegistrationNumber, setAppliedRegistrationNumber] = useState('');
  const [limit, setLimit] = useState(50);

  const summary = useQuery({
    queryKey: [...verificationKey, 'summary'],
    queryFn: async () => unwrap(await api.api.admin.verifications.summary.$get()),
  });
  const list = useQuery({
    queryKey: [...verificationKey, 'list', { scope, result, stale, appliedRegistrationNumber, limit }],
    queryFn: async () =>
      unwrap(
        await api.api.admin.verifications.$get({
          query: {
            scope,
            result,
            stale,
            registrationNumber: appliedRegistrationNumber || undefined,
            limit: String(limit),
            offset: '0',
          },
        }),
      ),
  });

  return (
    <div className="grid gap-6 lg:grid-cols-[380px_1fr]">
      <div className="order-last flex flex-col gap-6 lg:order-none">
        <Card>
          <CardHeader>
            <CardTitle>照合の集計</CardTitle>
            <CardDescription>
              不一致を優先し、次に要確認、残りを一致とします。FAMIC の取り込みで内容が変わった農薬は未照合に戻ります。
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-sm">
            {summary.data ? (
              <>
                <p>一致: {summary.data.verified}件</p>
                <p>不一致: {summary.data.mismatched}件</p>
                <p>要確認: {summary.data.needsReview}件</p>
                <p>未照合: {summary.data.unchecked}件</p>
                <p className="text-muted-foreground">
                  全 {summary.data.total}件 / 失効した記録 {summary.data.staleRecords}件
                </p>
              </>
            ) : summary.error ? (
              <p className="text-destructive">{summary.error.message}</p>
            ) : (
              <Loader2 className="size-4 animate-spin" />
            )}
          </CardContent>
        </Card>
        <VerificationForm />
      </div>

      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={result === undefined ? 'default' : 'outline'} onClick={() => setResult(undefined)}>
            すべての結果
          </Button>
          {(Object.keys(RESULT_LABEL) as ContentCheckResult[]).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={result === value ? 'default' : 'outline'}
              onClick={() => setResult(value)}
            >
              {RESULT_LABEL[value]}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={scope === undefined ? 'default' : 'outline'} onClick={() => setScope(undefined)}>
            すべての対象
          </Button>
          {(Object.keys(SCOPE_LABEL) as ContentCheckScope[]).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={scope === value ? 'default' : 'outline'}
              onClick={() => setScope(value)}
            >
              {SCOPE_LABEL[value]}
            </Button>
          ))}
          <span className="mx-1 border-l" />
          {(
            [
              ['current', '有効'],
              ['stale', '失効'],
              ['all', '両方'],
            ] as const
          ).map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={stale === value ? 'default' : 'outline'}
              onClick={() => setStale(value)}
            >
              {label}
            </Button>
          ))}
        </div>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setAppliedRegistrationNumber(registrationNumber.trim());
            setLimit(50);
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="verification-filter-reg">登録番号</Label>
            <Input
              id="verification-filter-reg"
              inputMode="numeric"
              className="w-40"
              placeholder="例: 23623"
              value={registrationNumber}
              onChange={(event) => setRegistrationNumber(event.target.value)}
            />
          </div>
          <Button type="submit" size="sm" variant="outline">
            絞り込む
          </Button>
        </form>

        {list.isPending && <Loader2 className="size-5 animate-spin" />}
        {list.error && <p className="text-destructive text-sm">{list.error.message}</p>}
        {list.data && list.data.items.length === 0 && (
          <p className="text-muted-foreground text-sm">該当する照合記録はありません。</p>
        )}
        {list.data?.items.map((item) => (
          <Card key={item.id}>
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">{item.pesticideName}</CardTitle>
                <span className="text-muted-foreground text-xs">第{item.registrationNumber}号</span>
                <Badge variant="outline">{SCOPE_LABEL[item.scope]}</Badge>
                <Badge variant={RESULT_VARIANT[item.result]}>{RESULT_LABEL[item.result]}</Badge>
                {item.staleAt && <Badge variant="secondary">失効</Badge>}
              </div>
              <CardDescription>
                {item.checkedBy} / {new Date(item.checkedAt).toLocaleString('ja-JP')}
                {item.staleAt && ` / 失効 ${new Date(item.staleAt).toLocaleString('ja-JP')}`}
              </CardDescription>
            </CardHeader>
            <CardContent className="text-muted-foreground flex flex-col gap-1 text-sm">
              {item.note && <p className="text-foreground">{item.note}</p>}
              {item.sourceUrl && (
                <a href={item.sourceUrl} target="_blank" rel="noreferrer" className="break-all underline">
                  {item.sourceUrl}
                </a>
              )}
              {item.sourceSha256 && <p className="break-all">sha256: {item.sourceSha256}</p>}
              {item.famicImportId && <p>FAMIC 取込: {item.famicImportId}</p>}
            </CardContent>
          </Card>
        ))}
        {list.data && list.data.items.length < list.data.total && (
          <Button size="sm" variant="outline" onClick={() => setLimit((current) => current + 50)}>
            さらに表示（{list.data.items.length}/{list.data.total}）
          </Button>
        )}
      </div>
    </div>
  );
}

function VerificationForm() {
  const queryClient = useQueryClient();
  const dataset = useQuery({
    queryKey: ['dataset'],
    queryFn: async () => unwrap(await api.api.dataset.$get()),
    staleTime: 60 * 60 * 1000,
  });
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [scope, setScope] = useState<ContentCheckScope>('registration');
  const [result, setResult] = useState<ContentCheckResult>('match');
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceSha256, setSourceSha256] = useState('');
  const [note, setNote] = useState('');
  const [useLatestImport, setUseLatestImport] = useState(true);

  const create = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.api.admin.verifications.$post({
          json: {
            registrationNumber: registrationNumber.trim(),
            scope,
            result,
            sourceUrl: sourceUrl.trim() || null,
            sourceSha256: sourceSha256.trim() || null,
            note: note.trim() || null,
            famicImportId: useLatestImport ? (dataset.data?.id ?? null) : null,
          },
        }),
      ),
    onSuccess: () => {
      setNote('');
      return queryClient.invalidateQueries({ queryKey: verificationKey });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>照合を記録</CardTitle>
        <CardDescription>登録番号ごとに、何をどの出典と照合したかを残します。</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            create.mutate();
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="verification-reg">登録番号</Label>
            <Input
              id="verification-reg"
              inputMode="numeric"
              placeholder="例: 23623"
              value={registrationNumber}
              onChange={(event) => setRegistrationNumber(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="verification-scope">照合した内容</Label>
            <select
              id="verification-scope"
              className={selectClass}
              value={scope}
              onChange={(event) => setScope(event.target.value as ContentCheckScope)}
            >
              {(Object.keys(SCOPE_LABEL) as ContentCheckScope[]).map((value) => (
                <option key={value} value={value}>
                  {SCOPE_LABEL[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="verification-result">結果</Label>
            <select
              id="verification-result"
              className={selectClass}
              value={result}
              onChange={(event) => setResult(event.target.value as ContentCheckResult)}
            >
              {(Object.keys(RESULT_LABEL) as ContentCheckResult[]).map((value) => (
                <option key={value} value={value}>
                  {RESULT_LABEL[value]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="verification-url">出典 URL（任意）</Label>
            <Input
              id="verification-url"
              type="url"
              placeholder="https://"
              value={sourceUrl}
              onChange={(event) => setSourceUrl(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="verification-sha">出典の sha256（任意）</Label>
            <Input
              id="verification-sha"
              placeholder="64文字の16進数"
              value={sourceSha256}
              onChange={(event) => setSourceSha256(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="verification-note">メモ（任意）</Label>
            <Input id="verification-note" value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={useLatestImport}
              disabled={!dataset.data?.id}
              onChange={(event) => setUseLatestImport(event.target.checked)}
            />
            <span>
              直近の FAMIC 取込を出典にする
              {dataset.data?.importedAt && (
                <span className="text-muted-foreground block">
                  {dataset.data.sourceDate ?? new Date(dataset.data.importedAt).toLocaleDateString('ja-JP')}
                  {dataset.data.fileName ? ` / ${dataset.data.fileName}` : ''}
                </span>
              )}
              {!dataset.data?.id && <span className="text-muted-foreground block">取込記録はまだありません</span>}
            </span>
          </label>
          <Button type="submit" disabled={!registrationNumber.trim() || create.isPending || dataset.isPending}>
            {create.isPending && <Loader2 className="animate-spin" />}
            記録する
          </Button>
          {create.isSuccess && <p className="text-sm text-emerald-700">記録しました。</p>}
          {create.error && <p className="text-destructive text-sm">{create.error.message}</p>}
        </form>
      </CardContent>
    </Card>
  );
}
