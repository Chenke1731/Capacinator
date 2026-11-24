# I01c 同类问题排查——移出热账的原文

> 2026-11-24 自热账 [ledger.md](ledger.md) I01c 行原样移出（该行约 2.6KB，超出"单行目标 ≤600B"）。三个长格如下，未改一字；行内只留范围、指针与重判结论的一句话。

**修复与防线（原第 4 格）**

`906336e`（分支 feature/i01-demand-intake）；**P1 修复**：InteractiveTimeline.css（.btn* 全组作用域化——修复 project-types/hierarchy hover 3.997 AA 失败）、ProjectRoadmap.css（project-name-link 去 padding+负 margin 外扩——修复 roadmap hover-5 双主题）、Import.css（.form-*/.btn-*/.text-* 全组作用域化，修复 44px select 跨页泄漏）、FilterBar.css（筛选行控件统一 40px）、index.css/App.css/PersonDetails.css/Iterations.css（深色 hover 文本统一 --primary-text）、People/PersonDetails/ProjectTypeDetails/ScenarioComparison/Scenarios/Import（7 处按钮 hover 位移/缩放移除）；**防线**：lint 规则 5（交互态布局几何位移，7 例自证）、规则 4 白名单清理、verify:states row-height 覆盖 filter-bar+表单控件、hover 几何检查扩到 keyboard-focus

**扫描面与验证计数（原第 5 格）**

扫描面：静态（67 类/189 实例候选）+ 动态（28 profiles 双主题）+ frontend-ui-reviewer 独立复核（P0:0/P1:7/P2:10/NIT:3/DECISION:5）。验证：lint SELF_TEST 8 组全 PASS；projects 103/103；roadmap/project-types/hierarchy/people/intake/assignments/reports 全 PASS

**2026-11-23 逐条对照代码的重判（原第 6 格）**

**2026-11-23 重判（全部关闭）**：F-04 类所有权（lint:ui 规则 6/7，D-03 定为登记在 lint-ui）、F-07 projects 旧路径切片（`5e8aec05`）、1366 入守卫（ui-profiles 含 1366 档）、D-05 chart/summary-card owner（规则 7 注册）——有代码证据；F-10 已实现为**观察值**（ui-state-audit 静息顶边，未拦门）；F-12..F-17 的 modal-* 族 tsx 零命中，其余族由规则 6/7 冻结存量；F-09：顶/左向已在批 R 覆盖（hover-crosses-container top/left，底/右由溢出/碰撞检测承担），阴影越界在 10 个主页面 × 2 视口实测 **0 例**（全透明阴影层与 inset 不计）→ 无原缺陷红证，不立守卫；D-04：9 个弹窗全部经 `ModalFormLayout` 走共享 Radix Dialog（此前"2 个未迁移"是只查直接引用的误报）；D-01：不做全局强制——约定四档 24（密集格）/32（次级行）/40（主工具栏）/44（触控），现存 14 处 26/28/30/36px 是有意压低的密集控件（PersonWorkload 芯片、审计页筛选等），保持不动；D-02：已由 2026-11-10 的修复落实——链接统一走语义令牌 `--primary-text`（深色 #a5b4fc），hover 用下划线而非低对比的 `--primary-hover`
