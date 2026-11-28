/**
 * 迭代页分隔条（设计 docs/plans/2026-11-27-iterations-splitters-design.md）。
 *
 * 真实浏览器只验证组件测试量不到的东西：指针拖动的像素增量、刷新后的持久化、
 * 表头与行项目列的几何对齐、拖动时滚动位置不跳、20px 字号下最小/最大的边界。
 * 同一手势连续两次（中间不刷新）按 UI 契约的直接操作矩阵走。
 */
import { test, expect, tags } from '../../../fixtures';

function iso(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

async function createIteration(apiContext: any, stamp: number) {
  const res = await apiContext.post('/api/iterations', {
    data: {
      name: `E2E splitter ${stamp}`,
      project_name: 'E2E 分隔条',
      start_date: iso(-15),
      end_date: iso(15),
    },
  });
  expect(res.ok(), 'iteration fixture').toBe(true);
  const body = await res.json();
  return body.data.id as string;
}

async function openPage(page: any) {
  await page.goto('/iterations');
  await expect(page.getByTestId('itp-pool')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('itl-scroll')).toBeVisible({ timeout: 30000 });
  await page.evaluate(() => {
    localStorage.removeItem('iterations-pool-width-v1');
    localStorage.removeItem('iterations-gutter-width-v1');
  });
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByTestId('itl-scroll')).toBeVisible({ timeout: 30000 });
}

const widthOf = async (locator: any) => Math.round((await locator.boundingBox()).width);

async function drag(page: any, locator: any, dx: number) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('splitter has no box');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
}

test.describe('Iterations splitters', () => {
  test(`${tags.ui} A: drags the pool, persists across reload, resets and cancels`, async ({ authenticatedPage, apiContext }) => {
    const stamp = Date.now();
    const iterationId = await createIteration(apiContext, stamp);
    try {
      const page = authenticatedPage;
      await openPage(page);
      const pool = page.getByTestId('itp-pool');
      const split = page.getByTestId('it-split-pool');
      const auto = await widthOf(pool);

      await drag(page, split, 80);
      expect(Math.abs((await widthOf(pool)) - (auto + 80))).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => localStorage.getItem('iterations-pool-width-v1'))).toBeTruthy();

      await page.reload({ waitUntil: 'networkidle' });
      await expect(page.getByTestId('itl-scroll')).toBeVisible({ timeout: 30000 });
      expect(Math.abs((await widthOf(pool)) - (auto + 80))).toBeLessThanOrEqual(2);

      await page.mouse.dblclick((await split.boundingBox())!.x + 4, (await split.boundingBox())!.y + 40);
      await page.waitForTimeout(250);
      expect(Math.abs((await widthOf(pool)) - auto)).toBeLessThanOrEqual(2);
      expect(await page.evaluate(() => localStorage.getItem('iterations-pool-width-v1'))).toBeNull();

      // 同一手势连续两次：第二次从第一次提交的宽度继续
      await drag(page, split, 40);
      const first = await widthOf(pool);
      await drag(page, split, 40);
      expect(Math.abs((await widthOf(pool)) - (first + 40))).toBeLessThanOrEqual(2);

      // Esc 取消：按下后移动、未松手先按 Esc，宽度回到按下前
      const beforeEsc = await widthOf(pool);
      const b = await split.boundingBox();
      await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2);
      await page.mouse.down();
      await page.mouse.move(b!.x + b!.width / 2 + 60, b!.y + b!.height / 2, { steps: 4 });
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await page.waitForTimeout(200);
      expect(Math.abs((await widthOf(pool)) - beforeEsc)).toBeLessThanOrEqual(2);
    } finally {
      await apiContext.delete(`/api/iterations/${iterationId}`).catch(() => {});
    }
  });

  test(`${tags.ui} B: keeps header and lane aligned and the scroll position stable`, async ({ authenticatedPage, apiContext }) => {
    const stamp = Date.now();
    const iterationId = await createIteration(apiContext, stamp);
    try {
      const page = authenticatedPage;
      await openPage(page);
      // H7 只有在时间表真有滚动余量时才有意义：先适度拖宽左栏把时间表挤窄，
      // 再把滚动位置设到非 0（拖太多会让 B 的上限只剩几十像素，60px 增量会被钳制）
      await drag(page, page.getByTestId('it-split-pool'), 80);
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="itl-scroll"]') as HTMLElement;
        el.scrollLeft = Math.min(60, el.scrollWidth - el.clientWidth);
      });
      await page.waitForTimeout(200);
      const header = page.locator('.itl-gutter-head');
      const lane = page.locator('.itl-lane-name').first();
      const split = page.getByTestId('it-split-gutter');
      const before = { header: await widthOf(header), lane: await widthOf(lane), scroll: await page.evaluate(() => document.querySelector('[data-testid="itl-scroll"]')!.scrollLeft) };

      await drag(page, split, 60);
      const after = { header: await widthOf(header), lane: await widthOf(lane), scroll: await page.evaluate(() => document.querySelector('[data-testid="itl-scroll"]')!.scrollLeft) };
      expect(Math.abs((after.header - before.header) - 60)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.header - after.lane)).toBeLessThanOrEqual(1);
      expect(Math.abs(after.scroll - before.scroll)).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => localStorage.getItem('iterations-gutter-width-v1'))).toBeTruthy();

      // 同一手势连续两次（中间不刷新）：第二次从当前宽度继续，表头/行仍对齐
      const afterFirst = after.header;
      await drag(page, split, 10);
      expect(Math.abs((await widthOf(header)) - (afterFirst + 10))).toBeLessThanOrEqual(2);
      expect(Math.abs((await widthOf(header)) - (await widthOf(lane)))).toBeLessThanOrEqual(1);

      await page.mouse.dblclick((await split.boundingBox())!.x + 8, (await split.boundingBox())!.y + 8);
      await page.waitForTimeout(250);
      expect(Math.abs((await widthOf(header)) - before.header)).toBeLessThanOrEqual(2);
      expect(Math.abs((await widthOf(lane)) - before.lane)).toBeLessThanOrEqual(2);
    } finally {
      await apiContext.delete(`/api/iterations/${iterationId}`).catch(() => {});
    }
  });

  test(`${tags.ui} 20px: min/max widths do not overflow the pool or desync the columns`, async ({ authenticatedPage, apiContext }) => {
    const stamp = Date.now();
    const iterationId = await createIteration(apiContext, stamp);
    try {
      const page = authenticatedPage;
      await openPage(page);
      await page.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
      await page.waitForTimeout(300);

      const pool = page.getByTestId('itp-pool');
      const splitA = page.getByTestId('it-split-pool');
      await splitA.focus();
      await page.keyboard.press('Home');
      await page.waitForTimeout(250);
      expect(Math.abs((await widthOf(pool)) - 14 * 20)).toBeLessThanOrEqual(3);
      const overflow = await pool.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);

      const splitB = page.getByTestId('it-split-gutter');
      await splitB.focus();
      await page.keyboard.press('End');
      await page.waitForTimeout(250);
      const header = await widthOf(page.locator('.itl-gutter-head'));
      const lane = await widthOf(page.locator('.itl-lane-name').first());
      expect(header).toBeGreaterThan(8.5 * 20);
      expect(Math.abs(header - lane)).toBeLessThanOrEqual(1);
    } finally {
      await apiContext.delete(`/api/iterations/${iterationId}`).catch(() => {});
    }
  });
});
