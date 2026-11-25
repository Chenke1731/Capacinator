/**
 * U15 任务视图（IP-06d，2026-10-17）：把"发现问题→判断影响→完成排产"
 * 的队列问题从属性筛选里解放出来。
 *
 * 七视图全部锚定 board-feed 行上的**服务端事实**（生命周期态/告警码/
 * 分配与估算挂载/冲突/排期逾期标志），本模块只组织结果、不做容量计算——
 * "有冲突"只认服务端 has_conflict（person_utilization_view 统一判档），
 * "排期逾期"只认服务端 is_overdue（overdueProjects 原语），服务端未给即不命中。
 *
 * 本模块是 chips 计数与树过滤的单一真相：两处消费同一谓词，禁止各写一份。
 */
export const TASK_VIEW_IDS = [
  'pendingDecision',
  'pendingEstimate',
  'pendingStaffing',
  'hasConflict',
  'overdue',
  'pendingSchedule',
  'pendingBackfill'
] as const;

export type TaskViewId = (typeof TASK_VIEW_IDS)[number];

export function taskViewPredicate(view: TaskViewId, p: unknown): boolean {
  const row = (p ?? {}) as Record<string, any>;
  const warnings: string[] = Array.isArray(row.lifecycle_warnings) ? row.lifecycle_warnings : [];
  switch (view) {
    case 'pendingDecision':
      // 域词表: pending_rat="待RAT"——裁决门
      return row.lifecycle_state === 'pending_rat';
    case 'pendingEstimate':
      return warnings.includes('NO_LOC_ESTIMATE') || warnings.includes('NO_DESIGN_ESTIMATE');
    case 'pendingStaffing': {
      // 与服务端提醒、与行内"待安排"橙色空位同一口径(2026-11-25 用户裁决):
      // 已排序缺人数占位(NO_DEV_DEMAND)、已启动缺实名投入(NO_NAMED_DEV)、SE/MDE 有估算没派人。
      // 已排序不因"没有实名投入"立案——已排序只是开发节奏已定,人可以晚一步落实。
      const de = row.design_estimates ?? {};
      const designGap = (Number(de.se) > 0 && !row.se_assignment) || (Number(de.mde) > 0 && !row.mde_assignment);
      return designGap || warnings.includes('NO_DEV_DEMAND') || warnings.includes('NO_NAMED_DEV');
    }
    case 'hasConflict':
      // 只认服务端统一计算结果(相对可用率超载档);标志缺失≠无冲突成立
      return row.has_conflict === true;
    case 'overdue':
      // I02g：只认服务端 is_overdue（项目级 MAX 结束日 < 参考日）；前端不判日期
      return row.is_overdue === true;
    case 'pendingSchedule':
      // 域词表: backlog="待排序"——已裁决进池、未挂迭代。
      // 已启动却没挂迭代(NO_ITERATION)的行,格子里写的也是"待挂迭代"(2026-11-25 用户裁决:
      // 这种情况算缺)——同一个词,计数与格子同一口径,不能各算各的
      return row.lifecycle_state === 'backlog' || warnings.includes('NO_ITERATION');
    case 'pendingBackfill':
      return warnings.includes('DESIGN_NOT_BACKFILLED') || warnings.includes('DELIVERED_NOT_BACKFILLED');
  }
}

/** 行级独立计数（非树口径——树口径下父或子命中保整树，数量语义不同） */
export function countByTaskView(rows: unknown[]): Record<TaskViewId, number> {
  const counts = Object.fromEntries(TASK_VIEW_IDS.map((v) => [v, 0])) as Record<TaskViewId, number>;
  for (const row of rows ?? []) {
    for (const view of TASK_VIEW_IDS) {
      if (taskViewPredicate(view, row)) counts[view] += 1;
    }
  }
  return counts;
}
