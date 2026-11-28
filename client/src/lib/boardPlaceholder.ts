/**
 * I51：切筛选时是否沿用上一份看板（board-feed 的 placeholderData）。
 *
 * 只在**场景与参考日不变**时保留：换场景或换参考日时，旧行不能冒充新结果
 * （场景隔离与逾期判据都变了）。生命周期筛选在同一个键里，允许沿用，
 * 这样工具栏与表格不会因为新键第一次取数而卸载。
 */
export function keepBoardData<T>(
  previousData: T | undefined,
  previousKey: readonly unknown[] | undefined,
  scenarioId: string | undefined,
  referenceDate: string
): T | undefined {
  if (!previousData || !previousKey) return undefined;
  // board-feed 键形状：['projects', 'board-feed', lifecycle, scenarioId, referenceDate]
  return previousKey[3] === scenarioId && previousKey[4] === referenceDate ? previousData : undefined;
}
