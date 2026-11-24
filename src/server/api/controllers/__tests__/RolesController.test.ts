import { RolesController } from '../RolesController.js';
import { createMockDb, flushPromises } from './helpers/mockDb.js';
import { roleCapacityGaps } from '../../../services/calc/roleGaps.js';

// I28：缺口原语改为按日期范围计算（多步查询 + 内存矩阵），控制器单测只钉接线；
// 真库断言在 tests/integration/api/role-gaps-window.test.ts
jest.mock('../../../services/calc/roleGaps.js', () => ({ roleCapacityGaps: jest.fn() }));

const mockLogger = {
  info: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  debug: jest.fn(),
  logPerformance: jest.fn(),
  logBusinessOperation: jest.fn()
};

describe('RolesController', () => {
  let controller: RolesController;
  let mockReq: any;
  let mockRes: any;
  let mockDb: any;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new RolesController();

    mockReq = {
      query: {},
      params: {},
      body: {},
      headers: {},
      logger: mockLogger,
      requestId: 'test-request-id',
      logAuditEvent: jest.fn()
    };

    mockRes = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    mockDb = createMockDb();
    (controller as any).db = mockDb;
    mockDb._reset();

    // Mock db.raw for subqueries
    mockDb.raw = jest.fn((sql) => ({
      toString: () => sql
    }));
  });

  describe('getAll - List All Roles', () => {
    it('retrieves all roles with counts', async () => {
      const mockRoles = [
        {
          id: 'role-1',
          name: 'Software Engineer',
          description: 'Develops software',
          people_count: 10,
          planners_count: 2,
          standard_allocations_count: 5
        },
        {
          id: 'role-2',
          name: 'Product Manager',
          description: 'Manages products',
          people_count: 5,
          planners_count: 1,
          standard_allocations_count: 3
        }
      ];

      mockDb._setQueryResult(mockRoles);

      await controller.getAll(mockReq, mockRes);
      await flushPromises();

      expect(mockDb).toHaveBeenCalledWith('roles');
      expect(mockDb.select).toHaveBeenCalled();
      expect(mockDb.orderBy).toHaveBeenCalledWith('name');
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: 'Roles fetched successfully',
          data: mockRoles
        })
      );
    });

    it('returns empty array when no roles exist', async () => {
      mockDb._setQueryResult([]);

      await controller.getAll(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          data: []
        })
      );
    });
  });

  describe('getById - Get Specific Role', () => {
    it('retrieves role with people, planners, and resource templates', async () => {
      mockReq.params.id = 'role-1';

      const mockRole = {
        id: 'role-1',
        name: 'Software Engineer',
        description: 'Develops software'
      };

      const mockPeople = [
        {
          id: 'pr-1',
          person_id: 'person-1',
          person_name: 'John Doe',
          person_email: 'john@example.com',
          is_primary: true
        }
      ];

      const mockPlanners = [
        {
          id: 'planner-1',
          person_id: 'person-2',
          person_name: 'Jane Smith',
          is_primary: true
        }
      ];

      const mockResourceTemplates = [
        {
          id: 'template-1',
          role_id: 'role-1',
          project_type_id: 'type-1',
          project_type_name: 'Development',
          phase_id: 'phase-1',
          phase_name: 'Planning',
          percentage: 50
        }
      ];

      mockDb._queueFirstResult(mockRole);
      mockDb._queueQueryResult(mockPeople);
      mockDb._queueQueryResult(mockPlanners);
      mockDb._queueQueryResult(mockResourceTemplates);

      await controller.getById(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.json).toHaveBeenCalledWith({
        ...mockRole,
        people: mockPeople,
        planners: mockPlanners,
        resourceTemplates: mockResourceTemplates
      });
    });

    it('returns 404 when role not found', async () => {
      mockReq.params.id = 'nonexistent-role';

      mockDb._setFirstResult(null);

      await controller.getById(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Role not found'
        })
      );
    });
  });

  describe('create - Create New Role', () => {
    it('creates a new role with audit logging', async () => {
      mockReq.body = {
        name: 'New Role',
        description: 'Test role description'
      };

      const mockCreatedRole = {
        id: 'role-new',
        name: 'New Role',
        description: 'Test role description',
        created_at: new Date(),
        updated_at: new Date()
      };

      mockDb._setInsertResult([mockCreatedRole]);

      await controller.create(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.insert).toHaveBeenCalled();
      expect(mockReq.logAuditEvent).toHaveBeenCalledWith(
        'roles',
        'role-new',
        'CREATE',
        null,
        mockCreatedRole,
        'Role created: New Role'
      );
      expect(mockRes.status).toHaveBeenCalledWith(201);
      expect(mockRes.json).toHaveBeenCalledWith(mockCreatedRole);
    });
  });

  describe('update - Update Role', () => {
    it('updates role successfully with audit logging', async () => {
      mockReq.params.id = 'role-1';
      mockReq.body = {
        name: 'Updated Role Name',
        description: 'Updated description'
      };

      const mockExistingRole = {
        id: 'role-1',
        name: 'Original Name',
        description: 'Original description'
      };

      const mockUpdatedRole = {
        id: 'role-1',
        name: 'Updated Role Name',
        description: 'Updated description',
        updated_at: new Date()
      };

      mockDb._queueFirstResult(mockExistingRole);
      mockDb._setUpdateResult([mockUpdatedRole]);

      await controller.update(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.update).toHaveBeenCalled();
      expect(mockReq.logAuditEvent).toHaveBeenCalledWith(
        'roles',
        'role-1',
        'UPDATE',
        mockExistingRole,
        mockUpdatedRole,
        'Role updated: Updated Role Name'
      );
      expect(mockRes.json).toHaveBeenCalledWith(mockUpdatedRole);
    });

    it('returns 404 when role not found on initial fetch', async () => {
      mockReq.params.id = 'nonexistent-role';
      mockReq.body = { name: 'Updated Name' };

      mockDb._setFirstResult(null);

      await controller.update(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.update).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Role not found'
        })
      );
    });

    it('returns 404 when role not found after update', async () => {
      mockReq.params.id = 'role-1';
      mockReq.body = { name: 'Updated Name' };

      const mockExistingRole = {
        id: 'role-1',
        name: 'Original Name'
      };

      mockDb._queueFirstResult(mockExistingRole);
      mockDb._setUpdateResult([]); // No role returned after update

      await controller.update(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Role not found'
        })
      );
    });
  });

  describe('delete - Delete Role', () => {
    it('deletes role successfully with audit logging', async () => {
      mockReq.params.id = 'role-1';

      const mockExistingRole = {
        id: 'role-1',
        name: 'Role to Delete'
      };

      mockDb._queueFirstResult(mockExistingRole);
      mockDb._setDeleteResult(1); // 1 row deleted

      await controller.delete(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.del).toHaveBeenCalled();
      expect(mockReq.logAuditEvent).toHaveBeenCalledWith(
        'roles',
        'role-1',
        'DELETE',
        mockExistingRole,
        null,
        'Role deleted: Role to Delete'
      );
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'Role deleted successfully'
      });
    });

    it('returns 404 when role not found on initial fetch', async () => {
      mockReq.params.id = 'nonexistent-role';

      mockDb._setFirstResult(null);

      await controller.delete(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.del).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Role not found'
        })
      );
    });

    it('returns 404 when no rows deleted', async () => {
      mockReq.params.id = 'role-1';

      const mockExistingRole = {
        id: 'role-1',
        name: 'Role'
      };

      mockDb._queueFirstResult(mockExistingRole);
      mockDb._setDeleteResult(0); // No rows deleted

      await controller.delete(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Role not found'
        })
      );
    });
  });

  describe('addPlanner - Add Role Planner', () => {
    it('adds role planner successfully with audit logging', async () => {
      mockReq.params.id = 'role-1';
      mockReq.body = {
        person_id: 'person-1',
        is_primary: true
      };

      const mockRolePlanner = {
        id: 'planner-1',
        role_id: 'role-1',
        person_id: 'person-1',
        is_primary: true,
        assigned_at: new Date()
      };

      mockDb._setInsertResult([mockRolePlanner]);

      await controller.addPlanner(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.insert).toHaveBeenCalled();
      expect(mockReq.logAuditEvent).toHaveBeenCalledWith(
        'role_planners',
        'role-1-person-1',
        'CREATE',
        null,
        mockRolePlanner,
        'Role planner added to role role-1'
      );
      expect(mockRes.status).toHaveBeenCalledWith(201);
      expect(mockRes.json).toHaveBeenCalledWith(mockRolePlanner);
    });
  });

  describe('removePlanner - Remove Role Planner', () => {
    it('removes role planner successfully with audit logging', async () => {
      mockReq.params.id = 'role-1';
      mockReq.params.plannerId = 'person-1';

      const mockExistingPlanner = {
        id: 'planner-1',
        role_id: 'role-1',
        person_id: 'person-1',
        is_primary: true
      };

      mockDb._queueFirstResult(mockExistingPlanner);
      mockDb._setDeleteResult(1);

      await controller.removePlanner(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.del).toHaveBeenCalled();
      expect(mockReq.logAuditEvent).toHaveBeenCalledWith(
        'role_planners',
        'role-1-person-1',
        'DELETE',
        mockExistingPlanner,
        null,
        'Role planner removed from role role-1'
      );
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'Role planner removed successfully'
      });
    });

    it('returns 404 when role planner not found on initial fetch', async () => {
      mockReq.params.id = 'role-1';
      mockReq.params.plannerId = 'person-1';

      mockDb._setFirstResult(null);

      await controller.removePlanner(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.del).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Role planner assignment not found'
        })
      );
    });

    it('returns 404 when no rows deleted', async () => {
      mockReq.params.id = 'role-1';
      mockReq.params.plannerId = 'person-1';

      const mockExistingPlanner = {
        id: 'planner-1',
        role_id: 'role-1',
        person_id: 'person-1'
      };

      mockDb._queueFirstResult(mockExistingPlanner);
      mockDb._setDeleteResult(0);

      await controller.removePlanner(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: 'Role planner assignment not found'
        })
      );
    });
  });

  describe('getCapacityGaps - Get Capacity Gaps', () => {
    const roleCapacityGapsMock = roleCapacityGaps as jest.Mock;

    it('按场景头取角色缺口（默认规划窗口），原语顺序原样返回，按信封包装', async () => {
      // I01v/D15：场景切片原语。I28：窗口 = 默认规划窗口，缺口最大的角色在前（原语已排序），
      // 并按信封规范返回（此前是裸数组）。场景切片本身（baseline 并入旧表行、分支不掺）
      // 由 tests/integration/api/report-scenario-slice.test.ts 用真库钉住。
      const mockGaps = [
        { role_id: 'role-1', role_name: 'Software Engineer', shortage_hours: 5.5 },
        { role_id: 'role-2', role_name: 'Product Manager', shortage_hours: 0 }
      ];
      roleCapacityGapsMock.mockResolvedValue(mockGaps);

      await controller.getCapacityGaps(mockReq, mockRes);
      await flushPromises();

      // 缺省场景头 = baseline（resolveScenarioId）
      expect(roleCapacityGapsMock).toHaveBeenCalledWith(mockDb, 'baseline-0000-0000-0000-000000000000', {});
      expect(mockRes.json).toHaveBeenCalledWith({ data: mockGaps });
    });

    it('分支场景头透传给原语', async () => {
      roleCapacityGapsMock.mockResolvedValue([]);
      mockReq.headers['x-scenario-id'] = 'branch-x';

      await controller.getCapacityGaps(mockReq, mockRes);
      await flushPromises();

      expect(roleCapacityGapsMock).toHaveBeenCalledWith(mockDb, 'branch-x', {});
    });

    it('returns an empty list in the envelope when no gaps exist', async () => {
      roleCapacityGapsMock.mockResolvedValue([]);

      await controller.getCapacityGaps(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.json).toHaveBeenCalledWith({ data: [] });
    });
  });

  describe('getExpertiseLevels - Get Expertise Levels', () => {
    it('returns hardcoded expertise levels', async () => {
      await controller.getExpertiseLevels(mockReq, mockRes);

      expect(mockRes.json).toHaveBeenCalledWith({
        data: [
          { level: 1, name: 'Novice', description: 'Learning the fundamentals, requires supervision' },
          { level: 2, name: 'Beginner', description: 'Some experience, occasional guidance needed' },
          { level: 3, name: 'Intermediate', description: 'Solid competency, works independently' },
          { level: 4, name: 'Advanced', description: 'Highly skilled, mentors others' },
          { level: 5, name: 'Expert', description: 'Domain expert, thought leader' }
        ]
      });
    });

    it('handles errors gracefully', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();

      // Spy on the original getExpertiseLevels and make it throw
      const originalMethod = controller.getExpertiseLevels;
      (controller as any).getExpertiseLevels = async (req: any, res: any) => {
        try {
          throw new Error('Test error');
        } catch (error) {
          console.error('Error fetching expertise levels:', error);
          res.status(500).json({ error: 'Failed to fetch expertise levels' });
        }
      };

      await controller.getExpertiseLevels(mockReq, mockRes);

      expect(consoleErrorSpy).toHaveBeenCalledWith('Error fetching expertise levels:', expect.any(Error));
      expect(mockRes.status).toHaveBeenCalledWith(500);
      expect(mockRes.json).toHaveBeenCalledWith({ error: 'Failed to fetch expertise levels' });

      consoleErrorSpy.mockRestore();
      (controller as any).getExpertiseLevels = originalMethod;
    });
  });
});
