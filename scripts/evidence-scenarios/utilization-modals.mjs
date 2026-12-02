/**
 * 利用率报表动作弹窗（减少负荷 / 添加项目）交付取证场景（给 scripts/capture-ui-evidence.mjs 用）。
 *
 * 覆盖：
 *   reduce / reduce-2x             点击「减少负荷 / Reduce Load」后的完整弹窗 + 2× 裁切（含两步移除确认态）
 *   reduce-confirm-2x              第一行点「移除 / Remove」展开两步确认后的 2× 裁切
 *   add / add-2x                   点击「添加项目 / Add Projects」后的完整弹窗 + 2× 裁切（含搜索与分配按钮）
 * 并量出两张弹窗的滚动状态、按钮越界/裁切、行数与输入框字号适配情况。
 */
export async function run({ page, full, crop2x }) {
  const measurements = {};

  // 等利用率页签表格渲染完成
  await page.locator('table tbody tr').first().waitFor({ state: 'visible', timeout: 15000 });
  await page.waitForTimeout(300);

  // 1. 打开「减少负荷 / Reduce Load」弹窗
  const reduceBtn = page.getByRole('button', { name: /减少负荷|Reduce Load/ }).first();
  await reduceBtn.click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await dialog.locator('.util-modal-row').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(400);

  await full('reduce');
  const reduceBox = await dialog.boundingBox();
  if (reduceBox) await crop2x('reduce', reduceBox, 16);

  measurements.reduce = await dialog.evaluate((el) => {
    const rows = [...el.querySelectorAll('.util-modal-row')];
    const inputs = [...el.querySelectorAll('input')];
    const clippedInputs = inputs
      .filter((inp) => inp.scrollHeight > inp.clientHeight + 2)
      .map((inp) => inp.id || inp.type);
    const footer = el.querySelector('.dialog-footer');
    const footerRect = footer?.getBoundingClientRect();
    return {
      rows: rows.length,
      scrollable: el.scrollHeight > el.clientHeight + 1,
      clippedInputs,
      footerInView: footerRect ? footerRect.bottom <= window.innerHeight + 1 : false,
      horizontalOverflow: el.scrollWidth > el.clientWidth + 1,
    };
  });

  // 触发第一行两步移除确认态并拍 2× 裁切
  const firstRemove = dialog.locator('.util-modal-row').first().getByRole('button', { name: /移除|Remove/ });
  await firstRemove.click();
  await page.waitForTimeout(200);
  const firstRowBox = await dialog.locator('.util-modal-row').first().boundingBox();
  if (firstRowBox) await crop2x('reduce-confirm', firstRowBox, 16);

  // 关闭减少负荷弹窗
  await dialog.locator('.dialog-footer').getByRole('button', { name: /关闭|Close/ }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 10000 });
  await page.waitForTimeout(300);

  // 2. 打开「添加项目 / Add Projects」弹窗
  const addBtn = page.getByRole('button', { name: /添加项目|Add Projects/ }).first();
  await addBtn.click();
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await dialog.locator('.util-modal-row').first().waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(400);

  await full('add');
  const addBox = await dialog.boundingBox();
  if (addBox) await crop2x('add', addBox, 16);

  measurements.add = await dialog.evaluate((el) => {
    const rows = [...el.querySelectorAll('.util-modal-row')];
    const inputs = [...el.querySelectorAll('input')];
    const clippedInputs = inputs
      .filter((inp) => inp.scrollHeight > inp.clientHeight + 2)
      .map((inp) => inp.id || inp.type);
    const footer = el.querySelector('.dialog-footer');
    const footerRect = footer?.getBoundingClientRect();
    return {
      rows: rows.length,
      scrollable: el.scrollHeight > el.clientHeight + 1,
      clippedInputs,
      footerInView: footerRect ? footerRect.bottom <= window.innerHeight + 1 : false,
      horizontalOverflow: el.scrollWidth > el.clientWidth + 1,
    };
  });

  return { measurements };
}
