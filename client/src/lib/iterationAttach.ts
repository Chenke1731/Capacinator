/**
 * 客户端侧的"已挂迭代"判据（与 LifecycleService.isIterationAttached 同一条规则）。
 * 服务端在 GET /api/projects 上给了 iteration_attached；这里只作为老响应/详情行的回落，
 * 两处必须一致：挂接 id / 旧文本迭代标 / 已 join 到行上的窗口，任一存在即算已挂。
 */
export function isAttachedClient(project: any): boolean {
  if (!project) return false;
  if (typeof project.iteration_attached === 'boolean') return project.iteration_attached;
  return Boolean(
    project.iteration_id
    || String(project.iteration_label ?? '').trim()
    || (project.iter_start_date && project.iter_end_date)
  );
}
