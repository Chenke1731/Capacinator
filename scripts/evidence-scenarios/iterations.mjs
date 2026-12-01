/**
 * 迭代页交付取证场景（给 scripts/capture-ui-evidence.mjs 用）。
 *
 * 留下四组图并量四个数，都是 2026-11-29 那次交付漏掉的东西：
 *   overview            时间线整页（图例、各迭代的菱形与标签）
 *   hover-2x            鼠标悬停在一条未进行的迭代上（名字应全部显示）
 *   drawer / drawer-nodes-2x   “迭代情况”抽屉整页与节点区放大
 *   form / form-2x      编辑弹窗整页与放大（表头、六行节点、自定义行）
 * 量：图例里菱形样例形态两两不同；抽屉各列边缘逐行一致；弹窗表头落在各列正上方。
 *
 * 迭代名来自开发库里的真实数据，可用环境变量换：
 *   EVIDENCE_BAR（打开抽屉的那条，默认“门户项目11月迭代”）、EVIDENCE_HOVER（悬停的那条）。
 */
const range = (xs) => (xs.length ? Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10 : null);
const r1 = (v) => Math.round(v * 10) / 10;

export async function run({ page, full, crop2x }) {
  const BAR = process.env.EVIDENCE_BAR ?? '门户项目11月迭代';
  const HOVER = process.env.EVIDENCE_HOVER ?? '门户项目12月迭代';
  const measurements = {};

  await full('overview');
  measurements.legend = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.itl-legend')].map((el) => {
      const d = el.querySelector('.itl-legend-diamond');
      if (!d) return { text: el.textContent.trim(), shape: 'other' };
      const cs = getComputedStyle(d);
      return { text: el.textContent.trim(), shape: `${cs.borderStyle}/${cs.backgroundColor === 'rgba(0, 0, 0, 0)' ? 'hollow' : 'filled'}/${cs.backgroundColor}` };
    });
    const shapes = items.filter((i) => i.shape.includes('/'));
    return { items: items.map((i) => i.text), diamondShapes: new Set(shapes.map((i) => i.shape)).size, diamonds: shapes.length, visibleLabels: [...document.querySelectorAll('.itl-ms-label')].filter((el) => el.getBoundingClientRect().width > 0).length };
  });

  const hoverBar = page.locator('[data-testid^="itl-bar-"]').filter({ hasText: HOVER }).first();
  if (await hoverBar.count()) {
    await hoverBar.hover();
    await page.waitForTimeout(400);
    const box = await hoverBar.boundingBox();
    await crop2x('hover', box, 24);
    await page.mouse.move(0, 0);
    await page.waitForTimeout(300);
  }

  const bar = page.locator('[data-testid^="itl-bar-"]').filter({ hasText: BAR }).first();
  await bar.click();
  const drawer = page.getByTestId('itd-drawer');
  await drawer.waitFor({ state: 'visible' });
  await page.waitForTimeout(700);
  await full('drawer');
  measurements.drawer = await drawer.evaluate((el) => {
    const range = (xs) => (xs.length ? Math.round((Math.max(...xs) - Math.min(...xs)) * 10) / 10 : null);
    const left = (sel) => [...el.querySelectorAll(sel)].map((n) => n.getBoundingClientRect().left);
    const right = (sel) => [...el.querySelectorAll(sel)].map((n) => n.getBoundingClientRect().right);
    const rows = [...el.querySelectorAll('.itd-ms-row')];
    const base = el.getBoundingClientRect();
    const first = rows[0]?.getBoundingClientRect(), last = rows.at(-1)?.getBoundingClientRect();
    return {
      rows: rows.length,
      dateLeftRange: range(left('.itd-ms-date')),
      statusRightRange: range(right('.itd-ms-status')),
      actionLeftRange: range(rows.map((r) => (r.querySelector('.itd-ms-actions button') ?? r.querySelector('.itd-ms-actions')).getBoundingClientRect().left)),
      clipped: [...el.querySelectorAll('.itd-ms-status, .itd-ms-name')].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent.trim()),
      box: { x: base.left, y: Math.max(base.top, (first?.top ?? base.top) - 200), width: base.width, height: Math.min(base.bottom, (last?.bottom ?? base.bottom) + 50) - Math.max(base.top, (first?.top ?? base.top) - 200) },
    };
  });
  await crop2x('drawer-nodes', measurements.drawer.box, 12);
  delete measurements.drawer.box;

  const editName = await drawer.getByRole('button', { name: /编辑迭代|Edit iteration/ }).first().getAttribute('aria-label').catch(() => null);
  await drawer.getByRole('button', { name: /编辑迭代|Edit iteration/ }).first().click();
  const dialog = page.getByTestId('iteration-form-dialog');
  await dialog.waitFor({ state: 'visible' });
  await page.waitForTimeout(700);
  const box = await dialog.boundingBox();
  await full('form');
  measurements.form = await dialog.evaluate((el) => {
    const header = [...el.querySelectorAll('div[aria-hidden="true"]')].find((n) => /节点|Node/.test(n.textContent));
    return {
      headerCells: header ? [...header.children].map((c) => ({ text: c.textContent.trim(), left: Math.round(c.getBoundingClientRect().left) })) : null,
      rows: el.querySelectorAll('input[type="date"]').length,
    };
  });
  if (box) await crop2x('form', { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 100000) }, 8);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  void editName; void r1;
  return measurements;
}
