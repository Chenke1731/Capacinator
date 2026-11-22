/**
 * 用户权限接口 × 真实迁移建出的库（盲审 2026-11-22，Codex P1-1 的底层缺陷）。
 *
 * /api/user-permissions/* 自 2025-07-17 的建库基线（8a0d92fc）起就一直在 500：
 * 基线迁移漏掉了 system_permissions / user_role_permissions / user_permissions
 * 三张表，但控制器、路由、权限中间件和设置页都还在。E2E 的
 * settings-permissions 用例把断言包在"控件存在才断言"里，所以一直是绿的。
 * 迁移 078 补回这三张表；本套件挂载**真实的路由与权限中间件**，守三件事：
 *
 * 1. 三个只读接口 + 令牌校验走通（不再是 500）；
 * 2. 非管理员拿到的是明确的 403，而不是"权限检查失败"的 500；
 * 3. 角色分配与个人覆盖的读写闭环，以及 hasPermission 的优先级
 *    （个人覆盖 > 角色 > 拒绝）。
 *
 * 变异自证（2026-11-22）：移走 078 号迁移后，除"无令牌 401"外的每条用例
 * 都红——非管理员用例收到 500 `PERMISSION_ERROR`，管理员用例收到
 * `no such table`。
 *
 * 唯一被替换的东西是控制器拿到的数据库句柄（指向本套件的内存库）；
 * 路由、中间件、令牌签发都是真身。
 */
import { describe, test, expect, beforeAll, jest } from '@jest/globals';
import express from 'express';
import supertest from 'supertest';
import { db, createTestUser } from '../setup';

// 控制器在没有显式注入时回落到全局 db 句柄——把它指到本套件的内存库，
// 其余导出保持原样（authService 等模块会用到）。
jest.mock('../../../src/server/database/index.js', () => ({
  ...jest.requireActual('../../../src/server/database/index.js'),
  db: require('../setup').db,
  getDb: () => require('../setup').db,
}));

import userPermissionsRouter from '../../../src/server/api/routes/user-permissions';
import { authService } from '../../../src/server/services/auth/index.js';

const SUFFIX = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const ADMIN_ID = `perm-admin-${SUFFIX}`;
const NOROLE_ID = `perm-norole-${SUFFIX}`;
const VIEWER_ID = `perm-viewer-${SUFFIX}`;

let request: ReturnType<typeof supertest>;
let adminToken: string;
let noRoleToken: string;

const roleId = async (name: string): Promise<string> => (await db('user_roles').where({ name }).first()).id;
const permissionId = async (name: string): Promise<string> =>
  (await db('system_permissions').where({ name }).first()).id;
const tokenFor = async (personId: string): Promise<string> =>
  (await authService.loginByPersonId(personId)).accessToken;
const as = (token: string) => ({ Authorization: `Bearer ${token}` });
const check = (personId: string, permissionName: string) =>
  request.get(`/api/user-permissions/users/${personId}/check/${permissionName}`);
const tableNames = async () =>
  (await db.raw("select name from sqlite_master where type='table'")).map((row: any) => row.name);

beforeAll(async () => {
  await createTestUser({ id: ADMIN_ID, name: 'Perm Admin', email: `perm-admin-${SUFFIX}@example.com`, is_system_admin: 1 });
  await createTestUser({ id: NOROLE_ID, name: 'Perm No Role', email: `perm-norole-${SUFFIX}@example.com`, is_system_admin: 0 });
  await createTestUser({ id: VIEWER_ID, name: 'Perm Viewer', email: `perm-viewer-${SUFFIX}@example.com`, is_system_admin: 0 });
  adminToken = await tokenFor(ADMIN_ID);
  noRoleToken = await tokenFor(NOROLE_ID);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).logger = { info() {}, debug() {}, warn() {}, error() {} };
    (req as any).logAuditEvent = async () => undefined;
    next();
  });
  app.use('/api/user-permissions', userPermissionsRouter);
  request = supertest(app);
});

describe('user permissions API on the migration-built schema', () => {
  test('migration 078 restores the three tables with the legacy defaults', async () => {
    const tables = await tableNames();
    for (const table of ['system_permissions', 'user_role_permissions', 'user_permissions']) {
      expect(tables).toContain(table);
    }
    const permissions = await db('system_permissions').orderBy('category').orderBy('name');
    const roles = await db('user_roles').orderBy('priority');
    // 旧 021 号迁移（eda862fe）的目录原样移植：32 项权限、6 个默认角色。
    expect(permissions).toHaveLength(32);
    expect(roles.map((role) => role.name)).toEqual([
      'System Administrator',
      'Project Manager',
      'Resource Manager',
      'Team Lead',
      'Planner',
      'Viewer',
    ]);
    expect(roles[0].is_system_admin).toBe(1);
    expect(await db('user_role_permissions').count('* as c').first()).toEqual({ c: 83 });
    expect(await db.raw('PRAGMA foreign_key_check')).toEqual([]);
  });

  test('re-running 078 over populated tables changes nothing and rewrites no person', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- 与 setup.ts 同一加载方式
    const migration = require('../../../src/server/database/migrations/078_restore_permission_tables');
    await db('people').where({ id: VIEWER_ID }).update({ user_role_id: await roleId('Viewer') });
    // 回滚会连权限目录一起删掉，重新执行时编号是新生成的——所以按
    // "角色名 | 权限名"比较内容，而不是按编号。
    const pairs = async () =>
      (await db('user_role_permissions')
        .join('user_roles as r', 'r.id', 'user_role_permissions.user_role_id')
        .join('system_permissions as p', 'p.id', 'user_role_permissions.permission_id')
        .select('r.name as role', 'p.name as permission'))
        .map((row) => `${row.role}|${row.permission}`)
        .sort();
    const people = async () =>
      db('people')
        .whereIn('id', [ADMIN_ID, NOROLE_ID, VIEWER_ID])
        .select('id', 'user_role_id', 'is_system_admin')
        .orderBy('id');
    const pairsBefore = await pairs();
    const peopleBefore = await people();

    // 已迁移的库上再执行一次（幂等）
    await migration.up(db);
    expect(await pairs()).toEqual(pairsBefore);

    // 回滚只带走三张权限表；再次执行后种子复原，人员记录一个字段都不动
    // （旧 021 的第 11 步曾把所有现存用户设为 Viewer，这里明确不移植）。
    await migration.down(db);
    expect(await tableNames()).not.toContain('system_permissions');
    expect(await people()).toEqual(peopleBefore);
    await migration.up(db);
    expect(await pairs()).toEqual(pairsBefore);
    expect(await people()).toEqual(peopleBefore);
  });

  test('requests without a token are refused with 401', async () => {
    for (const path of ['/permissions', '/roles', '/users']) {
      const response = await request.get(`/api/user-permissions${path}`);
      expect({ path, status: response.status, code: response.body.code }).toEqual({
        path,
        status: 401,
        code: 'NO_USER',
      });
    }
  });

  test('a signed-in non-admin gets an explicit 403 on every gated route', async () => {
    for (const path of ['/permissions', '/roles', '/users']) {
      const response = await request.get(`/api/user-permissions${path}`).set(as(noRoleToken));
      expect({ path, status: response.status, code: response.body.code }).toEqual({
        path,
        status: 403,
        code: 'PERMISSION_DENIED',
      });
    }
    // requireSystemAdmin 看的是 people.is_system_admin，不看角色
    const viewerRoleId = await roleId('Viewer');
    const assign = await request
      .put(`/api/user-permissions/users/${NOROLE_ID}/role`)
      .set(as(noRoleToken))
      .send({ roleId: viewerRoleId });
    expect({ status: assign.status, code: assign.body.code }).toEqual({ status: 403, code: 'NOT_ADMIN' });
  });

  test('an admin reads the catalogue, the roles and the users list', async () => {
    const catalogue = await request.get('/api/user-permissions/permissions').set(as(adminToken));
    expect(catalogue.status).toBe(200);
    expect(catalogue.body.success).toBe(true);
    expect(catalogue.body.data.permissions).toHaveLength(32);
    const grouped = Object.values(catalogue.body.data.permissionsByCategory).flat();
    expect(grouped).toHaveLength(32);

    const roles = await request.get('/api/user-permissions/roles').set(as(adminToken));
    expect(roles.status).toBe(200);
    expect(roles.body.data.map((role: any) => role.name)).toContain('Viewer');

    const viewerPermissions = await request
      .get(`/api/user-permissions/roles/${await roleId('Viewer')}/permissions`)
      .set(as(adminToken));
    expect(viewerPermissions.status).toBe(200);
    expect(viewerPermissions.body.data.length).toBeGreaterThan(0);
    expect(viewerPermissions.body.data.every((row: any) => row.role_name === 'Viewer')).toBe(true);
    expect(viewerPermissions.body.data.map((row: any) => row.permission_name)).toContain('project:view');

    const users = await request.get('/api/user-permissions/users').set(as(adminToken));
    expect(users.status).toBe(200);
    const rowFor = (id: string) => users.body.data.find((row: any) => row.id === id);
    expect(rowFor(VIEWER_ID).role_name).toBe('Viewer');
    expect(rowFor(VIEWER_ID).permission_overrides).toBe(0);
    expect(rowFor(NOROLE_ID).role_name).toBeNull();
    expect(rowFor(ADMIN_ID).is_system_admin).toBeTruthy();
    expect(rowFor(NOROLE_ID).is_system_admin).toBeFalsy();
  });

  test('role assignment and overrides round-trip, override beats role', async () => {
    const viewerRoleId = await roleId('Viewer');
    const viewPermissionId = await permissionId('project:view');
    const editPermissionId = await permissionId('project:edit');

    const assign = await request
      .put(`/api/user-permissions/users/${NOROLE_ID}/role`)
      .set(as(adminToken))
      .send({ roleId: viewerRoleId });
    expect(assign.status).toBe(200);

    const afterRole = await request
      .get(`/api/user-permissions/users/${NOROLE_ID}/permissions`)
      .set(as(adminToken));
    expect(afterRole.status).toBe(200);
    expect(afterRole.body.data.individualOverrides).toBe(0);
    expect(afterRole.body.data.rolePermissions).toBeGreaterThan(0);
    expect(afterRole.body.data.permissions.every((row: any) => row.source === 'role')).toBe(true);

    expect((await check(NOROLE_ID, 'project:view')).body.data.hasPermission).toBe(true);
    expect((await check(NOROLE_ID, 'project:edit')).body.data.hasPermission).toBe(false);

    // 个人授权：角色没有的权限被显式授予
    const grant = await request
      .put(`/api/user-permissions/users/${NOROLE_ID}/permissions`)
      .set(as(adminToken))
      .send({ permissionId: editPermissionId, granted: true, reason: 'integration test' });
    expect(grant.status).toBe(200);
    expect((await check(NOROLE_ID, 'project:edit')).body.data.hasPermission).toBe(true);

    // 个人拒绝：压过角色已有的授权
    const revoke = await request
      .put(`/api/user-permissions/users/${NOROLE_ID}/permissions`)
      .set(as(adminToken))
      .send({ permissionId: viewPermissionId, granted: false, reason: 'integration test' });
    expect(revoke.status).toBe(200);
    expect((await check(NOROLE_ID, 'project:view')).body.data.hasPermission).toBe(false);

    const withOverrides = await request
      .get(`/api/user-permissions/users/${NOROLE_ID}/permissions`)
      .set(as(adminToken));
    expect(withOverrides.body.data.individualOverrides).toBe(2);
    const viewOverride = withOverrides.body.data.permissions.find(
      (row: any) => row.permission_name === 'project:view'
    );
    expect(viewOverride.source).toBe('override');
    expect(viewOverride.granted).toBe(false);

    // 移除拒绝覆盖 → 回落到角色授权
    const remove = await request
      .delete(`/api/user-permissions/users/${NOROLE_ID}/permissions/${viewPermissionId}`)
      .set(as(adminToken));
    expect(remove.status).toBe(200);
    expect((await check(NOROLE_ID, 'project:view')).body.data.hasPermission).toBe(true);

    const users = await request.get('/api/user-permissions/users').set(as(adminToken));
    expect(users.body.data.find((row: any) => row.id === NOROLE_ID).permission_overrides).toBe(1);

    // 同一覆盖二次写入是更新，不是新增
    const flip = await request
      .put(`/api/user-permissions/users/${NOROLE_ID}/permissions`)
      .set(as(adminToken))
      .send({ permissionId: editPermissionId, granted: false });
    expect(flip.status).toBe(200);
    expect((await check(NOROLE_ID, 'project:edit')).body.data.hasPermission).toBe(false);
    const stored = await db('user_permissions').where({ person_id: NOROLE_ID, permission_id: editPermissionId });
    expect(stored).toHaveLength(1);
    expect(stored[0].granted).toBe(0);
  });

  test('a role grant passes requirePermission; requireSystemAdmin still needs the flag', async () => {
    // 先取编号再发请求：若把 await 写进 .send() 的参数里，取值抛错时请求
    // 已经开好的服务端口不会关闭，Jest 进程会挂住不退出。
    const systemAdminRoleId = await roleId('System Administrator');
    const viewerRoleId = await roleId('Viewer');
    const assign = await request
      .put(`/api/user-permissions/users/${NOROLE_ID}/role`)
      .set(as(adminToken))
      .send({ roleId: systemAdminRoleId });
    expect(assign.status).toBe(200);

    // 角色带 system:users → 该用户自己的令牌现在能读（中间件走角色映射）
    const own = await request.get('/api/user-permissions/users').set(as(noRoleToken));
    expect(own.status).toBe(200);

    // 但 requireSystemAdmin 只认 people.is_system_admin
    const stillNotAdmin = await request
      .put(`/api/user-permissions/users/${VIEWER_ID}/role`)
      .set(as(noRoleToken))
      .send({ roleId: viewerRoleId });
    expect(stillNotAdmin.status).toBe(403);
    expect(stillNotAdmin.body.code).toBe('NOT_ADMIN');
  });

  test('unknown ids answer 404', async () => {
    // 独立人员：不依赖前面用例是否留下覆盖记录
    const untouchedId = `perm-untouched-${SUFFIX}`;
    await createTestUser({ id: untouchedId, name: 'Perm Untouched', email: `perm-untouched-${SUFFIX}@example.com`, is_system_admin: 0 });
    const viewerRoleId = await roleId('Viewer');
    const viewPermissionId = await permissionId('project:view');
    const missingRole = await request
      .put('/api/user-permissions/users/no-such-person/role')
      .set(as(adminToken))
      .send({ roleId: viewerRoleId });
    expect(missingRole.status).toBe(404);
    const missingPermission = await request
      .put(`/api/user-permissions/users/${untouchedId}/permissions`)
      .set(as(adminToken))
      .send({ permissionId: 'no-such-permission', granted: true });
    expect(missingPermission.status).toBe(404);
    const missingOverride = await request
      .delete(`/api/user-permissions/users/${untouchedId}/permissions/${viewPermissionId}`)
      .set(as(adminToken));
    expect(missingOverride.status).toBe(404);
    expect(await db('user_permissions').where({ person_id: untouchedId })).toHaveLength(0);
  });

  test('deleting a person removes their overrides', async () => {
    const editPermissionId = await permissionId('project:edit');
    const tempId = `perm-temp-${SUFFIX}`;
    await createTestUser({ id: tempId, name: 'Perm Temp', email: `perm-temp-${SUFFIX}@example.com`, is_system_admin: 0 });
    const grant = await request
      .put(`/api/user-permissions/users/${tempId}/permissions`)
      .set(as(adminToken))
      .send({ permissionId: editPermissionId, granted: true });
    expect(grant.status).toBe(200);
    await db('people').where({ id: tempId }).del();
    expect(await db('user_permissions').where({ person_id: tempId })).toHaveLength(0);
  });
});
