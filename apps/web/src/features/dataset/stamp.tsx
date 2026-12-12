import { useQuery } from '@tanstack/react-query';
import { api, unwrap } from '@/lib/api';

export function formatDatasetStamp(
  data: { sourceDate: string | null; importedAt: string | null } | undefined,
): string | null {
  if (!data) return null;
  const imported = data.importedAt ? new Date(data.importedAt) : null;
  const importedLabel = imported && !Number.isNaN(imported.getTime()) ? imported.toLocaleDateString('ja-JP') : null;
  if (data.sourceDate) {
    const [year, month, day] = data.sourceDate.split('-');
    if (!year || !month || !day) return null;
    const taken = `${year}年${Number(month)}月${Number(day)}日`;
    return importedLabel ? `登録情報の時点: ${taken}（取込 ${importedLabel}）` : `登録情報の時点: ${taken}（FAMIC）`;
  }
  return importedLabel ? `登録情報の取込日: ${importedLabel}` : null;
}

/** 公開ページの末尾に、FAMIC 登録情報の時点を小さく出す */
export function DatasetStamp() {
  const query = useQuery({
    queryKey: ['dataset'],
    queryFn: async () => unwrap(await api.api.dataset.$get()),
    staleTime: 60 * 60 * 1000,
  });
  const label = formatDatasetStamp(query.data);
  if (!label) return null;
  return <footer className="text-muted-foreground mx-auto max-w-7xl px-4 pb-6 text-xs">{label}</footer>;
}
