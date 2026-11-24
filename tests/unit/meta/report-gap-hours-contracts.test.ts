/**
 * 报表"小时必须来自后端、缺口必须带日期范围"的源码契约（I28，2026-11-24）。
 *
 * 现象：角色缺口原语没有时间维度，缺口分析页的卡片带着日期筛选却不随它变化；同一个缺口
 * 在前端按 FTE × 160、导出 × 160、后端汇总 × 40 写成三种"小时"；仪表盘告警拿"缺口角色
 * 个数"去和 40 小时比较。后端口径由 tests/integration/api/role-gaps-window.test.ts 钉住，
 * 这里只钉"接线"——每个读取方都用后端算好的窗口内工时，没有人再自己换算。
 *
 * 放 tests/unit/meta：要读源文件，client 的类型检查不含 node 类型。
 * 变异自证：在缺口页加回一句 `* 160` → 红；让某个调用点不传窗口 → 红；
 * 把项目图换回 data.projectHealth → 红；让告警重新读 totalGaps 当小时 → 红。
 */
import { describe, test } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (/__tests__|node_modules|dist/.test(name)) continue;
      walk(full, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full);
    }
  }
  return out;
}

const withoutComments = (source: string) => source
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('I28：缺口的小时只能来自后端', () => {
  const reportsPage = withoutComments(read('client/src/pages/ReportsTabContent.tsx'));
  const gapsReport = withoutComments(read('client/src/components/reports/GapsReport.tsx'));
  const exportController = withoutComments(read('src/server/api/controllers/ExportController.ts'));
  const alerts = withoutComments(read('client/src/hooks/useCriticalAlerts.ts'));

  test('缺口页与导出不再把 FTE 乘一个倍数当成小时', () => {
    for (const [name, source] of [
      ['ReportsTabContent.tsx', reportsPage],
      ['GapsReport.tsx', gapsReport],
      ['ExportController.ts', exportController],
    ] as Array<[string, string]>) {
      const fabricated = source.match(/_fte[^;\n]*\*\s*\d+|\*\s*160\b/g) ?? [];
      if (fabricated.length) {
        throw new Error(`${name} 把 FTE 乘成小时了:\n${fabricated.join('\n')}`);
      }
    }
  });

  test('缺口页的角色数据取后端的窗口内工时与不抵消的缺口 / 富余', () => {
    for (const field of ['total_demand_hours', 'total_capacity_hours', 'shortage_hours', 'surplus_hours', 'unscheduled_demand_fte']) {
      if (!new RegExp(`gap\\.${field}\\b`).test(reportsPage)) {
        throw new Error(`gapsByRole 必须读取 gap.${field}`);
      }
    }
    if (!/totalGap:\s*(?:Math\.round\()?data\.summary\?\.totalGapHours/.test(reportsPage)) {
      throw new Error('总缺口卡片必须读后端 summary.totalGapHours');
    }
    if (!/criticalRolesCount:\s*data\.summary\?\.rolesWithGaps/.test(reportsPage)) {
      throw new Error('缺口角色数必须读后端 summary.rolesWithGaps（按状态计）');
    }
    // 未利用工时卡片同样只做取整
    const gapsReportSource = gapsReport;
    if (!/metric=\{Math\.round\(data\.summary\?\.unutilizedHours \|\| 0\)\}/.test(gapsReportSource)) {
      throw new Error('未利用工时卡片必须读后端 summary.unutilizedHours');
    }
  });

  test('导出直接取后端的小时，并带上日期范围', () => {
    if (!/gap:\s*g\.shortage_hours/.test(exportController)) {
      throw new Error('导出的缺口列必须取 shortage_hours');
    }
    if (!/getGapsAnalysis\(\s*filters\.scenarioId,\s*window\s*\)/.test(exportController)) {
      throw new Error('缺口导出必须把日期范围传给 getGapsAnalysis');
    }
  });

  test('项目缺口图画的是未分配需求，不再是所有项目的投入比例', () => {
    if (!/dataKey="unassigned_fte"/.test(gapsReport)) {
      throw new Error('项目缺口图必须画 unassigned_fte');
    }
    if (/BarChart\s+data=\{data\.projectHealth/.test(gapsReport)) {
      throw new Error('项目缺口图又回去画 projectHealth 了');
    }
  });

  test('仪表盘告警把缺口小时并进"关键产能缺口"那一条，不再拿角色个数当小时', () => {
    if (!/capacityReport\.summary\?\.totalGapHours/.test(alerts)) {
      throw new Error('产能缺口告警必须读 summary.totalGapHours');
    }
    if (/totalGapHours\s*=\s*capacityReport\.summary\.totalGaps/.test(alerts)) {
      throw new Error('告警又把 totalGaps（角色个数）当成小时了');
    }
    // 旧的"即将出现人力缺口"告警修好单位后会和"关键产能缺口"重复——保持删除
    if (/upcoming-gaps|upcomingGaps/.test(alerts)) {
      throw new Error('upcoming-gaps 告警不应再出现（与 capacity-gaps 告警重复）');
    }
  });
});

describe('I28：被移除的字段没有读取方', () => {
  const removed = ['capacity_gap_fte', 'capacity_gap_hours', 'demand_vs_capacity', 'gap_percentage'];

  test('client/src、src、shared 里不再读旧字段（测试与迁移里的旧视图不算）', () => {
    const files = [
      ...walk(join(root, 'client/src')),
      ...walk(join(root, 'src/server')),
      ...walk(join(root, 'shared')),
    ].filter((file) => !file.includes('/database/migrations/'));
    const offenders: string[] = [];
    for (const file of files) {
      const source = withoutComments(readFileSync(file, 'utf8'));
      for (const field of removed) {
        if (new RegExp(`\\b${field}\\b`).test(source)) offenders.push(`${file.slice(root.length + 1)}: ${field}`);
      }
    }
    if (offenders.length) throw new Error(`旧字段仍有读取方:\n${offenders.join('\n')}`);
  });
});

describe('I28：每个调用点都显式写出统计的日期范围', () => {
  test('roleCapacityGaps 的调用都传了第三个参数（窗口；{} 表示默认规划窗口）', () => {
    const files = walk(join(root, 'src/server')).filter((file) => !file.endsWith('/roleGaps.ts'));
    const missing: string[] = [];
    let calls = 0;
    // 匹配到与左括号配对的右括号（允许参数里带一层括号，如 resolveScenarioId(...)）
    const callPattern = /roleCapacityGaps\(((?:[^()]|\([^()]*\))*)\)/g;
    for (const file of files) {
      const source = withoutComments(readFileSync(file, 'utf8'));
      for (const match of source.matchAll(callPattern)) {
        calls += 1;
        const args = match[1];
        const topLevelCommas = args.replace(/\([^()]*\)/g, '').split(',').length - 1;
        if (topLevelCommas < 2) missing.push(`${file.slice(root.length + 1)}: roleCapacityGaps(${args.trim()})`);
      }
    }
    if (calls < 4) throw new Error(`只找到 ${calls} 个调用点，正则可能失效（预期至少 4 个）`);
    if (missing.length) throw new Error(`这些调用没有写出日期范围:\n${missing.join('\n')}`);
  });
});

/**
 * I31（2026-11-24）：需求工时只有一个定义。此前需求页与缺口页趋势线读视图里写死的
 * 日历日 × 5/7，角色缺口按真实工作日算，同一个月差 1%~7%；"总需求"取的还是沾到窗口的
 * 每条需求的整段工时。数值由 tests/integration/api/report-monthly-timeline.test.ts 钉住，
 * 这里钉接线。变异自证：让缺口页趋势线改回自己的 SQL → 红；总需求改回整段求和 → 红。
 */
describe('I31：需求工时只有一个定义', () => {
  const service = withoutComments(read('src/server/services/reports/ReportDataService.ts'));
  const demandHours = withoutComments(read('src/server/services/calc/demandHours.ts'));

  test('需求页与缺口页趋势线都从 demandHoursByMonth 取逐月需求，报表里没有 5/7、不再汇总视图的 demand_hours', () => {
    const uses = service.match(/demandHoursByMonth\(/g) ?? [];
    if (uses.length < 2) {
      throw new Error(`getDemandReport 与 getGapsAnalysis 都必须调用 demandHoursByMonth（现在 ${uses.length} 处）`);
    }
    if (/\b5\s*\/\s*7\b/.test(service)) {
      throw new Error('ReportDataService 里又出现了 日历日 × 5/7');
    }
    if (/sum\(\s*['"]demand_hours/.test(service)) {
      throw new Error('报表又在汇总视图里的 demand_hours（数据库里写死的 日历日 × 5/7）');
    }
  });

  test('"总需求"= 趋势各月之和；有需求的项目 / 角色数跟着分组表走', () => {
    if (!/total_hours:\s*timeline\.reduce\(/.test(service)) {
      throw new Error('summary.total_hours 必须是 timeline 各月之和');
    }
    if (!/total_projects:\s*byProject\.length/.test(service) || !/roles_with_demand:\s*by_role\.length/.test(service)) {
      throw new Error('项目数 / 角色数必须取分组表的行数（按所选日期范围）');
    }
  });

  test('demandHours.ts 按 workCalendar 的真实工作日算', () => {
    if (!/demandHoursInWindow\(/.test(demandHours)) {
      throw new Error('demandHours.ts 必须用 workCalendar.demandHoursInWindow');
    }
    if (/\b5\s*\/\s*7\b/.test(demandHours)) {
      throw new Error('demandHours.ts 里出现了 5/7');
    }
  });
});
