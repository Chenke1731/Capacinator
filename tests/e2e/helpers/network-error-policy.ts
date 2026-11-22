/**
 * E2E 网络错误分类策略（2026-11-22，债-8）。
 *
 * 独立成无 Playwright 依赖的纯模块，Jest 可直接对拍；错误处理器只负责把
 * 捕获到的响应转成这里的入参。原实现注释写"404s for certain resources are
 * ok"，但末行 `return status >= 500` 让所有非 recommendations 的 404 都
 * 变成非致命——死路由/拼错的端点静默通过。现在 404 按白名单精确判定：
 * 只有推荐接口允许 404（它本来就可能无结果），其余 404 = 关键错误。
 */
export interface NetworkErrorLike {
  status?: number;
  url?: string;
}

export function isCriticalNetworkError(error: NetworkErrorLike, testTitle = ''): boolean {
  const status = error.status ?? 0;
  const url = String(error.url ?? '');

  // 推荐接口允许 404（无推荐是合法结果）；其余 404 是缺失路由，必须报。
  if (status === 404) {
    return !url.includes('/api/recommendations');
  }

  // 401 只在认证专项用例里视为预期（这些用例本来就在验证未授权路径）。
  if (status === 401 && testTitle.includes('authentication')) {
    return false;
  }

  return status >= 500;
}
