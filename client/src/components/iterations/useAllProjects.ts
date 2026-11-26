import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api-client';
import { queryKeys } from '../../lib/queryKeys';

/** 需求列表全量（按 500 一页，最多 20 页）；左栏与抽屉共用同一个缓存键（设计 §6/§16） */
export async function fetchAllProjects(): Promise<any[]> {
  const PAGE = 500;
  const all: any[] = [];
  for (let page = 1; page <= 20; page++) {
    const resp = (await api.projects.list({ limit: PAGE, page })).data;
    const rows: any[] = resp.data ?? resp;
    all.push(...rows);
    if (rows.length < PAGE) return all;
  }
  return all;
}

export function useAllProjects() {
  return useQuery({
    queryKey: queryKeys.projects.all,
    staleTime: 0,
    queryFn: fetchAllProjects,
  });
}
