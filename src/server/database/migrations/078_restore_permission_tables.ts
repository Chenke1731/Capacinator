import type { Knex } from 'knex';

/**
 * 恢复权限子系统缺失的三张表（盲审 2026-11-22，Codex P1-1 的底层产品缺陷）。
 *
 * UserPermissionsController 读写 system_permissions / user_role_permissions /
 * user_permissions，但这三张表只在被删除的旧 021 号迁移（eda862fe）里建过；
 * 真实迁移建库（IP-01b）后从未存在——/api/user-permissions/* 全部 500
 * `no such table: user_permissions`（T2#5 主 lane 日志出现 51 次），一直被
 * settings-permissions 用例的条件断言掩盖（控件不存在就不断言）。001 已建
 * user_roles 与 people.user_role_id / is_system_admin / last_login，本迁移
 * 只补缺的三张表 + 默认权限目录与角色映射（口径照旧 021）。
 *
 * 幂等：建表用 hasTable 守卫（跑过旧 021 的用户库直接跳过）；种子按 name
 * 查重。**不**移植旧 021 的"把所有现存用户设为 Viewer"——升级迁移不得静默
 * 改写现有用户的角色。
 */
const UUID_DEFAULT =
  "(lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))),2) || '-' || substr('89ab',abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))),2) || '-' || lower(hex(randomblob(6))))";

const PERMISSIONS: Array<{ name: string; description: string; category: string }> = [
  // System Administration
  { name: 'system:admin', description: 'Full system administration access', category: 'system' },
  { name: 'system:settings', description: 'Manage system settings', category: 'system' },
  { name: 'system:users', description: 'Manage user accounts and permissions', category: 'system' },
  { name: 'system:audit', description: 'View audit logs', category: 'system' },
  { name: 'system:backup', description: 'Manage system backups', category: 'system' },
  // Project Management
  { name: 'project:create', description: 'Create new projects', category: 'project' },
  { name: 'project:view', description: 'View project details', category: 'project' },
  { name: 'project:edit', description: 'Edit project details', category: 'project' },
  { name: 'project:delete', description: 'Delete projects', category: 'project' },
  { name: 'project:assign', description: 'Assign people to projects', category: 'project' },
  { name: 'project:phases', description: 'Manage project phases', category: 'project' },
  { name: 'project:types', description: 'Manage project types', category: 'project' },
  // People Management
  { name: 'people:create', description: 'Create new people records', category: 'people' },
  { name: 'people:view', description: 'View people information', category: 'people' },
  { name: 'people:edit', description: 'Edit people information', category: 'people' },
  { name: 'people:delete', description: 'Delete people records', category: 'people' },
  { name: 'people:availability', description: 'Manage people availability', category: 'people' },
  { name: 'people:assignments', description: 'Manage people assignments', category: 'people' },
  // Role Management
  { name: 'role:create', description: 'Create new roles', category: 'role' },
  { name: 'role:view', description: 'View role information', category: 'role' },
  { name: 'role:edit', description: 'Edit role information', category: 'role' },
  { name: 'role:delete', description: 'Delete roles', category: 'role' },
  { name: 'role:planning', description: 'Manage role planning permissions', category: 'role' },
  // Reporting
  { name: 'report:view', description: 'View reports', category: 'reporting' },
  { name: 'report:export', description: 'Export reports', category: 'reporting' },
  { name: 'report:advanced', description: 'Access advanced reporting features', category: 'reporting' },
  // Scenarios
  { name: 'scenario:create', description: 'Create new scenarios', category: 'scenario' },
  { name: 'scenario:view', description: 'View scenarios', category: 'scenario' },
  { name: 'scenario:edit', description: 'Edit scenarios', category: 'scenario' },
  { name: 'scenario:delete', description: 'Delete scenarios', category: 'scenario' },
  // Import/Export
  { name: 'import:data', description: 'Import data from external sources', category: 'import' },
  { name: 'export:data', description: 'Export data to external formats', category: 'import' }
];

const ROLES: Array<{ name: string; description: string; priority: number; is_system_admin: boolean }> = [
  { name: 'System Administrator', description: 'Full system access', priority: 1, is_system_admin: true },
  { name: 'Project Manager', description: 'Can manage projects and assignments', priority: 10, is_system_admin: false },
  { name: 'Resource Manager', description: 'Can manage people and availability', priority: 20, is_system_admin: false },
  { name: 'Team Lead', description: 'Can manage team assignments and availability', priority: 30, is_system_admin: false },
  { name: 'Planner', description: 'Can create and manage projects', priority: 40, is_system_admin: false },
  { name: 'Viewer', description: 'Read-only access to projects and reports', priority: 100, is_system_admin: false }
];

/** 角色 → 权限名清单（旧 021 第 10 步逐字移植）。 */
const ROLE_PERMISSION_NAMES: Record<string, string[]> = {
  'Project Manager': [
    'project:create', 'project:view', 'project:edit', 'project:assign', 'project:phases', 'project:types',
    'people:view', 'people:assignments', 'people:availability',
    'role:view', 'role:planning',
    'report:view', 'report:export',
    'scenario:create', 'scenario:view', 'scenario:edit'
  ],
  'Resource Manager': [
    'project:view', 'project:assign',
    'people:create', 'people:view', 'people:edit', 'people:availability', 'people:assignments',
    'role:create', 'role:view', 'role:edit', 'role:planning',
    'report:view', 'report:export'
  ],
  'Team Lead': [
    'project:view', 'project:assign',
    'people:view', 'people:availability', 'people:assignments',
    'role:view',
    'report:view'
  ],
  Planner: [
    'project:create', 'project:view', 'project:edit', 'project:phases',
    'people:view',
    'role:view',
    'report:view',
    'scenario:create', 'scenario:view', 'scenario:edit'
  ],
  Viewer: ['project:view', 'people:view', 'role:view', 'report:view', 'scenario:view']
};

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasTable('system_permissions'))) {
    await knex.schema.createTable('system_permissions', (table) => {
      table.string('id', 36).primary().defaultTo(knex.raw(UUID_DEFAULT));
      table.string('name', 255).notNullable().unique();
      table.string('description', 255).notNullable();
      table.string('category', 255).notNullable();
      table.boolean('is_active').defaultTo(true);
      table.datetime('created_at').notNullable().defaultTo(knex.fn.now());
      table.datetime('updated_at').notNullable().defaultTo(knex.fn.now());
      table.index(['category', 'is_active']);
    });
  }
  if (!(await knex.schema.hasTable('user_role_permissions'))) {
    await knex.schema.createTable('user_role_permissions', (table) => {
      table.string('id', 36).primary().defaultTo(knex.raw(UUID_DEFAULT));
      table.string('user_role_id', 36).notNullable().references('id').inTable('user_roles').onDelete('CASCADE');
      table.string('permission_id', 36).notNullable().references('id').inTable('system_permissions').onDelete('CASCADE');
      table.datetime('created_at').notNullable().defaultTo(knex.fn.now());
      table.datetime('updated_at').notNullable().defaultTo(knex.fn.now());
      table.unique(['user_role_id', 'permission_id']);
      table.index(['user_role_id', 'permission_id']);
    });
  }
  if (!(await knex.schema.hasTable('user_permissions'))) {
    await knex.schema.createTable('user_permissions', (table) => {
      table.string('id', 36).primary().defaultTo(knex.raw(UUID_DEFAULT));
      table.string('person_id', 36).notNullable().references('id').inTable('people').onDelete('CASCADE');
      table.string('permission_id', 36).notNullable().references('id').inTable('system_permissions').onDelete('CASCADE');
      table.boolean('granted').notNullable();
      table.string('granted_by', 36).nullable().references('id').inTable('people').onDelete('SET NULL');
      table.timestamp('granted_at').defaultTo(knex.fn.now());
      table.string('reason', 255).nullable();
      table.datetime('created_at').notNullable().defaultTo(knex.fn.now());
      table.datetime('updated_at').notNullable().defaultTo(knex.fn.now());
      table.unique(['person_id', 'permission_id']);
      table.index(['person_id', 'granted']);
    });
  }

  // 默认权限目录（按 name 查重）
  const existingPermissionNames = new Set((await knex('system_permissions').select('name')).map((row) => row.name));
  const newPermissions = PERMISSIONS.filter((permission) => !existingPermissionNames.has(permission.name));
  if (newPermissions.length) await knex('system_permissions').insert(newPermissions);

  // 默认角色（001 已建表；按 name 查重）
  const existingRoleNames = new Set((await knex('user_roles').select('name')).map((row) => row.name));
  const newRoles = ROLES.filter((role) => !existingRoleNames.has(role.name));
  if (newRoles.length) await knex('user_roles').insert(newRoles);

  // 角色 → 权限映射（System Administrator 得全部；其余按清单；只补缺失对）
  const roles = await knex('user_roles').select('id', 'name', 'is_system_admin');
  const permissions = await knex('system_permissions').select('id', 'name');
  const permissionIdByName = new Map(permissions.map((permission) => [permission.name, permission.id]));
  const existingPairs = new Set(
    (await knex('user_role_permissions').select('user_role_id', 'permission_id')).map(
      (row) => `${row.user_role_id}|${row.permission_id}`
    )
  );
  const pairs: Array<{ user_role_id: string; permission_id: string }> = [];
  for (const role of roles) {
    const names = role.is_system_admin
      ? permissions.map((permission) => permission.name)
      : ROLE_PERMISSION_NAMES[role.name] ?? [];
    for (const name of names) {
      const permissionId = permissionIdByName.get(name);
      if (!permissionId) continue;
      const key = `${role.id}|${permissionId}`;
      if (!existingPairs.has(key)) pairs.push({ user_role_id: role.id, permission_id: permissionId });
    }
  }
  if (pairs.length) await knex('user_role_permissions').insert(pairs);
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('user_permissions');
  await knex.schema.dropTableIfExists('user_role_permissions');
  await knex.schema.dropTableIfExists('system_permissions');
}
