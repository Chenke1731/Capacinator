/**
 * 债-8（2026-11-22）：E2E 网络错误分类的 404 白名单探针。
 *
 * 原实现注释写"404s for certain resources are ok"，但末行只判 `status>=500`，
 * 于是任何非 recommendations 的 404（死路由、拼错的端点、后端忘了挂载）都
 * 被当成非致命——测试继续绿。本探针注入一个死路由 404，要求分类为关键错误；
 * 变异自证：把策略还原成"仅 recommendations 404 例外 + 其余只认 5xx"，
 * `dead route` 用例必红。
 */
import { describe, test, expect } from '@jest/globals';
import { isCriticalNetworkError } from '../../../tests/e2e/helpers/network-error-policy';

describe('E2E network error classification (debt-8)', () => {
  test('a dead non-recommendations route is critical', () => {
    expect(isCriticalNetworkError({ status: 404, url: 'http://localhost:3110/api/projects/dead-route' })).toBe(true);
    expect(isCriticalNetworkError({ status: 404, url: 'http://localhost:3110/api/custom' })).toBe(true);
  });

  test('recommendations 404 stays non-critical (no-result is a legal answer)', () => {
    expect(isCriticalNetworkError({ status: 404, url: 'http://localhost:3110/api/recommendations?projectId=x' })).toBe(false);
  });

  test('404 without a URL defaults to critical rather than silent', () => {
    expect(isCriticalNetworkError({ status: 404 })).toBe(true);
  });

  test('5xx is always critical', () => {
    expect(isCriticalNetworkError({ status: 500, url: 'http://localhost:3110/api/projects' })).toBe(true);
    expect(isCriticalNetworkError({ status: 503, url: 'http://localhost:3110/api/people' })).toBe(true);
  });

  test('401 is only expected in authentication-focused tests', () => {
    expect(isCriticalNetworkError({ status: 401, url: 'http://localhost:3110/api/auth/me' }, 'authentication flow')).toBe(false);
    expect(isCriticalNetworkError({ status: 401, url: 'http://localhost:3110/api/auth/me' }, 'project list')).toBe(false);
  });

  test('other 4xx keep the pre-existing non-critical classification', () => {
    expect(isCriticalNetworkError({ status: 400, url: 'http://localhost:3110/api/projects' })).toBe(false);
    expect(isCriticalNetworkError({ status: 403, url: 'http://localhost:3110/api/projects' })).toBe(false);
  });
});
