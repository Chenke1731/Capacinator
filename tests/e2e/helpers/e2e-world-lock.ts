/**
 * E2E 环境互斥锁（盲审 2026-11-22，D 项）。
 *
 * 主套件与场景套件共用同一个 E2E 环境：后端 3111 / 前端 3122 / 一个 SQLite
 * 库 / test-results/e2e-auth.json。两个 Playwright 进程重叠时（两个会话，或一个
 * 会话里的两条命令）此前没有任何东西拦：后来者 reuseExistingServer 复用前者的
 * 服务和库，两边的用例在同一份库里互相踩，收尾时还互相关对方的服务。
 *
 * 拿锁时机在**配置文件加载时**，不是 globalSetup：Playwright 的顺序是
 * 「清空 outputDir → 启动/复用 webServer → globalSetup」，等到 globalSetup
 * 能检查时，这次运行已经清过目录、连过服务。配置加载是所有调用方式
 * （npx playwright test、npm script、verify-tier/verify-affected）的必经关口。
 *
 * - 锁文件：.e2e-data/e2e-world.lock（库所在目录，不在任何 outputDir 之内，
 *   已被 .gitignore 覆盖）。O_EXCL 原子创建，内容含 pid / 启动时间 / 命令行。
 * - 陈旧锁：持有者进程已不存在，或 pid 被别的程序复用 → 接管（用原子 rename
 *   摘掉旧锁，两个进程同时接管时只有一个成功）。
 * - 释放：进程 'exit' 时按 token 比对后删除；SIGKILL 留下的锁由下一次接管。
 *
 * 自检：npx tsx tests/e2e/helpers/e2e-world-lock.ts --selftest
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';

export interface E2EWorldLockInfo {
  pid: number;
  startedAt: string;
  config: string;
  command: string;
  token: string;
}

export class E2EWorldBusyError extends Error {
  readonly holder: E2EWorldLockInfo;

  constructor(holder: E2EWorldLockInfo, file: string) {
    const started = Number.isFinite(Date.parse(holder.startedAt)) ? holder.startedAt : '(时间未知)';
    const age = Math.max(0, Math.round((Date.now() - Date.parse(holder.startedAt)) / 1000));
    super(
      [
        'E2E 环境正被另一个运行占用——本次运行没有启动、没有改动任何东西。',
        `  持有者：pid ${holder.pid || '(未知)'}，${started}（${age} 秒前），配置 ${holder.config}`,
        `  命令：${holder.command || '(未知)'}`,
        `  锁文件：${file}`,
        '  等它结束再跑；确认那个进程已经不在了却仍报占用，删掉锁文件即可。',
      ].join('\n')
    );
    this.name = 'E2EWorldBusyError';
    this.holder = holder;
  }
}

const LOCK_FILE = 'e2e-world.lock';
/** 写入方 create 与 write 之间的窗口；这么新的锁即使读不出内容也按占用处理。 */
const FRESH_MS = 3000;

const lockDir = () => process.env.E2E_WORLD_LOCK_DIR ?? path.resolve('.e2e-data');
export const e2eWorldLockPath = () => path.join(lockDir(), LOCK_FILE);

let held: E2EWorldLockInfo | null = null;

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM = 进程存在但属于别的用户
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 进程命令行（尽力而为；读不到返回 null）。用来识别 pid 被复用的陈旧锁。 */
function commandLineOf(pid: number): string | null {
  if (process.platform === 'win32') return null;
  try {
    const proc = `/proc/${pid}/cmdline`;
    if (fs.existsSync(proc)) {
      const line = fs.readFileSync(proc, 'utf8').replace(/\0/g, ' ').trim();
      if (line) return line;
    }
  } catch {
    // fall through to ps
  }
  const ps = spawnSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' });
  return ps.status === 0 && ps.stdout.trim() ? ps.stdout.trim() : null;
}

/** 锁的持有者是否真的还活着（pid 存活，且像是一个测试运行器——否则是 pid 复用）。 */
function holderIsLive(info: E2EWorldLockInfo): boolean {
  if (!isAlive(info.pid)) return false;
  if (info.pid === process.pid) return true;
  const line = commandLineOf(info.pid);
  if (line === null) return true;
  return /node|playwright|npm|npx|tsx/i.test(line);
}

export function readE2EWorldLock(file = e2eWorldLockPath()): E2EWorldLockInfo | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(text);
    if (parsed && Number.isInteger(parsed.pid) && typeof parsed.token === 'string') return parsed as E2EWorldLockInfo;
  } catch {
    // 空文件或半截 JSON：写入方可能还没写完
  }
  return null;
}

export function holdsE2EWorldLock(): boolean {
  return held !== null;
}

/**
 * 拿锁。被活的持有者占着 → 抛 E2EWorldBusyError（调用方不要吞）。
 * 同一进程重复调用是幂等的。
 */
export function acquireE2EWorldLock(context: { config: string }): {
  info: E2EWorldLockInfo;
  tookOverFrom: E2EWorldLockInfo | null;
} {
  if (held) return { info: held, tookOverFrom: null };
  const file = e2eWorldLockPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const info: E2EWorldLockInfo = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    config: context.config,
    command: process.argv.slice(1).join(' ').slice(0, 200),
    token: `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  };
  let tookOverFrom: E2EWorldLockInfo | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      fs.writeFileSync(file, JSON.stringify(info), { flag: 'wx' });
      held = info;
      return { info, tookOverFrom };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }

    const existing = readE2EWorldLock(file);
    if (existing && holderIsLive(existing)) throw new E2EWorldBusyError(existing, file);

    let mtime = 0;
    try {
      mtime = fs.statSync(file).mtimeMs;
    } catch {
      continue; // 锁刚被别人摘走：回到循环顶部再试一次创建
    }
    if (!existing && Date.now() - mtime < FRESH_MS) {
      // 读不出内容但很新：另一个进程刚创建、内容还没落盘。按占用处理。
      throw new E2EWorldBusyError(
        { pid: 0, startedAt: new Date(mtime).toISOString(), config: '(内容尚未写完)', command: '', token: '' },
        file
      );
    }

    // 陈旧锁：原子地改名摘掉——两个进程同时接管时只有一个 rename 成功，
    // 另一个得到 ENOENT 后回到循环顶部，看到前者的新锁而退出。
    tookOverFrom = existing;
    const staleCopy = `${file}.stale.${info.token}`;
    try {
      fs.renameSync(file, staleCopy);
      fs.rmSync(staleCopy, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  throw new Error(`E2E 环境锁：多次接管陈旧锁后仍未拿到（${file}）——检查是否有别的进程在并发接管`);
}

/** 释放本进程的锁；只删 token 与自己一致的那把。 */
export function releaseE2EWorldLock(): boolean {
  const mine = held;
  held = null;
  if (!mine) return false;
  const file = e2eWorldLockPath();
  try {
    if (readE2EWorldLock(file)?.token === mine.token) {
      fs.unlinkSync(file);
      return true;
    }
  } catch {
    // 锁已不在：无事可做
  }
  return false;
}

/**
 * 配置文件入口：拿锁 + 进程退出时释放。幂等；被占用时抛 E2EWorldBusyError，
 * Playwright 会在加载配置阶段带着这段信息退出（exit 1），不启动任何东西。
 */
export function attachE2EWorldLock(config: string): void {
  const { info, tookOverFrom } = acquireE2EWorldLock({ config });
  if (tookOverFrom) {
    console.warn(
      `⚠ E2E 环境锁：接管了一把陈旧锁（原持有者 pid ${tookOverFrom.pid}，配置 ${tookOverFrom.config}，${tookOverFrom.startedAt}）`
    );
  }
  console.log(`🔒 E2E 环境锁已获取（pid ${info.pid}，${config}）`);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    releaseE2EWorldLock();
  };
  process.on('exit', release);
}

// ── 自检：锁的每条语义都要有证据，占用/陈旧两条用真实的外部进程 ─────────────
if (process.argv[1]?.endsWith('e2e-world-lock.ts') && process.argv.includes('--selftest')) {
  (async (): Promise<void> => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'e2e-lock-selftest-'));
    process.env.E2E_WORLD_LOCK_DIR = dir;
    const file = e2eWorldLockPath();
    const reset = () => {
      held = null;
      fs.rmSync(file, { force: true });
    };
    const fake = (over: Partial<E2EWorldLockInfo>): E2EWorldLockInfo => ({
      pid: process.pid,
      startedAt: new Date().toISOString(),
      config: 'selftest',
      command: 'selftest',
      token: `selftest-${Math.random().toString(36).slice(2, 8)}`,
      ...over,
    });
    /** 起一个长活的外部进程，把它的 pid 当作"持有者"写进锁文件。 */
    const writeLockOf = (pid: number, command: string) => {
      fs.writeFileSync(file, JSON.stringify({ pid, startedAt: new Date().toISOString(), config: 'child-holder', command, token: `child-${pid}` }));
    };
    const spawnLiveProcess = (command: 'node' | 'sleep'): { proc: ChildProcess; pid: number } => {
      const proc =
        command === 'sleep'
          ? spawn('sleep', ['30'], { stdio: 'ignore' })
          : spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      return { proc, pid: proc.pid ?? 0 };
    };

    const cases: Array<[string, boolean, string]> = [];
    const check = (name: string, ok: boolean, detail = '') => cases.push([name, ok, detail]);
    const busyDetail = (fn: () => unknown): string => {
      try {
        fn();
        return 'did NOT throw';
      } catch (error) {
        return error instanceof E2EWorldBusyError ? '' : `threw ${(error as Error)?.constructor?.name}: ${(error as Error).message}`;
      }
    };

    // 1. 空闲 → 拿到；文件内容是本进程；同进程重复调用幂等
    reset();
    const first = acquireE2EWorldLock({ config: 'a' });
    check('acquires when idle', readE2EWorldLock(file)?.pid === process.pid && !!first.info.token);
    check('re-entrant in the same process', acquireE2EWorldLock({ config: 'a' }).info.token === first.info.token);
    check('release removes own lock', releaseE2EWorldLock() === true && !fs.existsSync(file));
    check('release without a lock is a no-op', releaseE2EWorldLock() === false);

    // 2. 被真实的外部进程占着 → 明确拒绝，信息里是它的 pid
    reset();
    const holder = spawnLiveProcess('node');
    writeLockOf(holder.pid, 'node -e (selftest holder)');
    let refusal: E2EWorldBusyError | null = null;
    try {
      acquireE2EWorldLock({ config: 'b' });
    } catch (error) {
      refusal = error instanceof E2EWorldBusyError ? error : null;
    }
    check('refuses while another live process owns the lock', refusal !== null, refusal ? '' : 'acquired a lock owned by pid ' + holder.pid);
    check('refusal names the real holder pid', refusal?.holder.pid === holder.pid && (refusal?.message ?? '').includes(String(holder.pid)));

    // 3. 持有者被 SIGKILL（没有机会释放）→ 下一次运行接管陈旧锁
    holder.proc.kill('SIGKILL');
    await new Promise((resolve) => holder.proc.on('exit', resolve));
    const taken = acquireE2EWorldLock({ config: 'c' });
    check('takes over the lock of a killed holder', taken.info.pid === process.pid && taken.tookOverFrom?.pid === holder.pid);
    check('lock file now names the new holder', readE2EWorldLock(file)?.pid === process.pid);

    // 4. 释放只认自己的锁
    fs.writeFileSync(file, JSON.stringify(fake({ config: 'someone-replaced-it' })));
    check('release leaves a replaced lock alone', releaseE2EWorldLock() === false && fs.existsSync(file));

    // 5. pid 被无关程序复用 → 视为陈旧（POSIX 可观测；win32 只按存活判断）
    reset();
    const sleeper = spawnLiveProcess('sleep');
    writeLockOf(sleeper.pid, 'sleep 30');
    const reused = acquireE2EWorldLock({ config: 'd' });
    const pidReuseObservable = commandLineOf(sleeper.pid) !== null;
    check(
      'a pid reused by an unrelated program counts as stale',
      reused.info.pid === process.pid && (!pidReuseObservable || reused.tookOverFrom?.pid === sleeper.pid),
      pidReuseObservable ? '' : 'not observable on this platform'
    );
    sleeper.proc.kill();
    releaseE2EWorldLock();

    // 6. 坏文件：很新 → 占用；很旧 → 陈旧
    reset();
    fs.writeFileSync(file, '{not json');
    const freshBusy = busyDetail(() => acquireE2EWorldLock({ config: 'f' }));
    check('a corrupt but freshly written lock counts as busy', freshBusy === '', freshBusy);
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(file, old, old);
    const tookCorrupt = acquireE2EWorldLock({ config: 'g' });
    check('a corrupt old lock is taken over', tookCorrupt.info.pid === process.pid && !fs.readdirSync(dir).some((name) => name.includes('.stale.')));
    releaseE2EWorldLock();

    fs.rmSync(dir, { recursive: true, force: true });
    let pass = 0;
    for (const [name, ok, detail] of cases) {
      if (ok) pass += 1;
      console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${name}${!ok && detail ? ` — ${detail}` : ''}`);
    }
    console.log(`${pass === cases.length ? 'PASS' : 'FAIL'} selftest e2e-world-lock: ${pass}/${cases.length}`);
    process.exit(pass === cases.length ? 0 : 1);
  })().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
