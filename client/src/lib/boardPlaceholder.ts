/**
 * I55：同一场景内沿用上一份看板（board-feed 的 placeholderData）。
 *
 * 参考日只改变逾期标志/逾期筛选的判定，不改变需求行集合，所以允许沿用；
 * 沿用期间行降透明、计数写“更新中…”，工具栏与焦点不会因为整页骨架而卸载。
 * 场景变化不沿用（场景隔离）。
 */
export function keepBoardData<T>(
  previousData: T | undefined,
  previousKey: readonly unknown[] | undefined,
  scenarioId: string | undefined
): T | undefined {
  if (!previousData || !previousKey) return undefined;
  // board-feed 键形状：['projects', 'board-feed', lifecycle, scenarioId, referenceDate]
  return previousKey[3] === scenarioId ? previousData : undefined;
}
