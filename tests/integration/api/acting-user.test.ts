/**
 * 操作人识别（2026-12-01，六节点检查清单收尾）：业务路由此前不识别登录人——使用者在页面上的
 * 每次修改都没记下是谁，开发库最近 400 条审计 changed_by 全空、"确认完成"的 completed_by 为空，
 * 而验收标准写着"确认人记实际操作人"。这里钉住两件事：
 * 1. 生产路由把识别登录人的中间件挂在业务路由之前——按路由栈的顺序断言，不是文本约定；
 * 2. 带登录令牌的写请求真的被记下：新建迭代的负责人、节点的默认负责人、确认完成的确认人、审计行的操作人。
 * 接线前这三条都是红的（路由栈里没有这一层；owner_id / completed_by / changed_by 全是空）。
 * 边界 mock 与路由加载方式沿用 test-routes-guard.test.ts 的先例。
 */
import { describe, test, expect, beforeAll, beforeEach, jest } from '@jest/globals';
import supertest from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
// setup.ts 在文件作用域定义 beforeAll/afterAll，只能顶层引入；mock 工厂里用它靠的是惰性求值
import { db as mockSetupDb, createTestUser } from '../setup';
import { createEnhancedAuditMiddleware } from '../../../src/server/middleware/enhancedAuditMiddleware';
import { authService } from '../../../src/server/services/auth/index.js';
import { getConfig } from '../../../src/server/config/index.js';

jest.mock('../../../src/server/database/index.js', () => ({
  // 与真实模块同样的导出面（db / getDb / getAuditedDb / createDbFunction）：只给 { db } 会在
  // routes/index 的深层引用链上断掉（控制器从 BaseController 取 getAuditedDb）
  db: mockSetupDb,
  getDb: () => mockSetupDb,
  getAuditedDb: () => mockSetupDb,
  createDbFunction: () => mockSetupDb,
}));
jest.mock('../../../src/server/services/NotificationScheduler.js', () => ({
  notificationScheduler: {
    scheduleAssignmentNotification: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
  },
}));

const REQUEST_ID = 'acting-user-test';
const loggerStub = {
  info: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  logPerformance: jest.fn(),
};

/** 生产路由聚合（routes/index.ts）的实例：每次拿一份新的模块注册表 */
const loadApiRoutes = (): any => {
  let routes: any;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- 重新加载模块作用域需要 CJS require
    routes = require('../../../src/server/api/routes/index.js').default;
  });
  return routes;
};

describe('操作人识别：带登录令牌的写请求记下是谁', () => {
  let app: ReturnType<typeof express>;
  let person: any;
  let token: string;

  beforeAll(async () => {
    // 与生产 app.ts 同序装配：logger 桩 → 审计中间件 → /api 路由（路由内部的中间件就是生产的那一份）
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as any).logger = loggerStub;
      (req as any).requestId = REQUEST_ID;
      next();
    });
    app.use(createEnhancedAuditMiddleware(mockSetupDb));
    app.use('/api', loadApiRoutes());
  });

  beforeEach(async () => {
    await mockSetupDb('audit_log').where({ request_id: REQUEST_ID }).del();
    person = await createTestUser({ name: '确认人甲' });
    token = authService.generateTokens({ id: person.id, name: person.name, email: person.email, is_system_admin: false }).accessToken;
  });

  test('生产路由在业务路由之前挂了识别登录人的中间件', () => {
    const stack: any[] = loadApiRoutes().stack;
    const identityAt = stack.findIndex((layer) => layer.handle?.name === 'optionalAuthMiddleware');
    expect(identityAt).toBeGreaterThan(-1);
    for (const mount of ['iterations', 'projects', 'assignments']) {
      const mountAt = stack.findIndex((layer) => layer.name === 'router' && layer.regexp?.source.includes(mount));
      expect(mountAt).toBeGreaterThan(identityAt);
    }
  });

  test('带令牌：新建迭代的负责人、节点默认负责人、确认人与审计操作人都是登录人', async () => {
    const created = await supertest(app)
      .post('/api/iterations')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: `操作人-${Date.now()}`, project_name: '操作人项目', start_date: '2026-12-01', end_date: '2026-12-31' });
    expect(created.status).toBe(201);
    expect(created.body.data.owner_id).toBe(person.id);
    const start = created.body.data.milestones.find((m: any) => m.node_type === 'start');
    expect(start.owner_id).toBe(person.id);

    const done = await supertest(app)
      .patch(`/api/iterations/${created.body.data.id}/milestones/${start.id}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status: 'done' });
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: 'done', completed_by: person.id, completed_by_name: person.name });

    const audit = await mockSetupDb('audit_log')
      .where({ request_id: REQUEST_ID, table_name: 'iteration_milestones', record_id: start.id, action: 'UPDATE' })
      .orderBy('id', 'desc')
      .first();
    expect(audit?.changed_by).toBe(person.id);
  });

  test('不带令牌：照旧放行，操作人记为空（与接线前一致）', async () => {
    const created = await supertest(app)
      .post('/api/iterations')
      .send({ name: `匿名-${Date.now()}`, start_date: '2026-12-01', end_date: '2026-12-31' });
    expect(created.status).toBe(201);
    expect(created.body.data.owner_id).toBeNull();
  });

  test('带了过期或不合法的令牌：回 401，不悄悄记成匿名；刷新后重试身份正确', async () => {
    const body = () => ({ name: `过期-${Date.now()}`, start_date: '2026-12-01', end_date: '2026-12-31' });
    const expired = jwt.sign(
      { userId: person.id, name: person.name, email: person.email, isSystemAdmin: false },
      getConfig().auth.jwtSecret,
      { expiresIn: '-1s' }
    );
    const stale = await supertest(app).post('/api/iterations').set('Authorization', `Bearer ${expired}`).send(body());
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe('TOKEN_EXPIRED');
    const garbage = await supertest(app).post('/api/iterations').set('Authorization', 'Bearer not-a-token').send(body());
    expect(garbage.status).toBe(401);
    // 过期的那次没有落任何东西
    expect(await mockSetupDb('iterations').where('name', 'like', `过期-%`)).toHaveLength(0);

    // 页面开久了之后的真实路径：前端收到 401 → 重新登录拿新令牌 → 重试
    const login = await supertest(app).post('/api/auth/login').send({ personId: person.id });
    expect(login.status).toBe(200);
    const fresh = login.body.data?.accessToken ?? login.body.accessToken;
    const retried = await supertest(app).post('/api/iterations').set('Authorization', `Bearer ${fresh}`).send(body());
    expect(retried.status).toBe(201);
    expect(retried.body.data.owner_id).toBe(person.id);
  });
});
