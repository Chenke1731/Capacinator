# I56 迭代里程碑检查清单：交付实物（2026-12-01）

交付声明闸要求的“实物”凭证。全部是开发机真实数据、浅色或深色主题、浏览器默认字号 20px 的截图，
由 `scripts/capture-ui-evidence.mjs`（场景 `scripts/evidence-scenarios/iterations.mjs`）与两个一次性探针产出，
对应提交 fae8f9cd 的代码（源内容戳见台账 I56 行）。逐张看过：深浅主题下三种空心符号可分、非当前迭代的菱形变淡、
抽屉各列对齐、弹窗自己滚动且操作区上方有渐隐、英文界面无重叠。

| 文件 | 条件 | 看什么 |
|---|---|---|
| 01-overview-light-2549x1300-20px.png | 浅色，2549×1300，20px | 时间线整页：图例五种形态、当前迭代与变淡的历史迭代、临期空心琥珀 |
| 02-drawer-nodes-light-2x.png | 浅色，2× | “迭代情况”抽屉节点区：列对齐、“标为不适用”、未排期为空心圆 |
| 03-form-scroll-light-1366x768-20px.png | 浅色，1366×768，20px | 编辑弹窗比窗口高：弹窗自己滚动，操作区在底部 |
| 04-form-fade-mid-light-1366x768.png | 浅色，1366×768 | 滚到中段：操作区上方有渐隐提示 |
| 05-legend-hollow-realsize-light.png | 浅色，真实像素 | 三种空心符号在真实尺寸下可分 |
| 06-legend-hollow-3x-dark.png | 深色，3× | 同上，深色主题 |
| 07-form-english-2x.png | 英文，浅色，2× | 复选框与表头为 N/A，不与删除按钮重叠 |
| 08-drawer-nodes-english-2x.png | 英文，浅色，2× | 抽屉英文：列对齐、状态文字换行不截断 |
