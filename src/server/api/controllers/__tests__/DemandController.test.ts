import { DemandController } from '../DemandController.js';
import { createMockDb, flushPromises } from './helpers/mockDb.js';
import { DemandCalculationService } from '../../../services/demand/DemandCalculationService.js';

// Mock the service
jest.mock('../../../services/demand/DemandCalculationService.js');

const mockLogger = {
  info: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  debug: jest.fn()
};

describe('DemandController', () => {
  let controller: DemandController;
  let mockReq: any;
  let mockRes: any;
  let mockDb: any;
  let mockDemandService: jest.Mocked<DemandCalculationService>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation();

    // Create mock service instance
    mockDemandService = {
      getProjectDemands: jest.fn(),
    } as unknown as jest.Mocked<DemandCalculationService>;

    controller = new DemandController();

    mockReq = {
      query: {},
      params: {},
      body: {},
      headers: {},
      logger: mockLogger
    };

    mockRes = {
      json: jest.fn(),
      status: jest.fn().mockReturnThis()
    };

    mockDb = createMockDb();
    (controller as any).db = mockDb;
    (controller as any)._demandService = mockDemandService;
    mockDb._reset();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getProjectDemands - Get Project Demands', () => {
    it('retrieves project demands with phases and summary', async () => {
      mockReq.params.project_id = 'project-1';

      const mockProjectDemandsResult = {
        project: { id: 'project-1', name: 'Test Project' },
        phases: [],
        demands: [],
        summary: {
          total_phases: 0,
          total_demands: 0,
          total_hours: 0,
          total_fte: 0,
          override_count: 0,
          roles_needed: 0
        }
      };

      mockDemandService.getProjectDemands.mockResolvedValue(mockProjectDemandsResult as any);

      await controller.getProjectDemands(mockReq, mockRes);
      await flushPromises();

      expect(mockDemandService.getProjectDemands).toHaveBeenCalledWith('project-1');
      expect(mockRes.json).toHaveBeenCalledWith(mockProjectDemandsResult);
    });

    it('returns 404 when project not found', async () => {
      mockReq.params.project_id = 'nonexistent-project';

      mockDemandService.getProjectDemands.mockResolvedValue(null as any);

      await controller.getProjectDemands(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'Project not found'
      });
    });
  });

  describe('createOverride - Create Demand Override', () => {
    it('creates demand override successfully', async () => {
      mockReq.body = {
        project_id: 'project-1',
        phase_id: 'phase-1',
        role_id: 'role-1',
        demand_hours: 200,
        notes: 'Increased demand for critical path'
      };

      const mockProject = {
        id: 'project-1',
        name: 'Test Project'
      };

      const mockOverride = {
        id: 'override-1',
        project_id: 'project-1',
        phase_id: 'phase-1',
        role_id: 'role-1',
        demand_hours: 200,
        notes: 'Increased demand for critical path',
        created_at: new Date(),
        updated_at: new Date()
      };

      mockDb._queueFirstResult(mockProject);
      mockDb._setInsertResult([mockOverride]);

      await controller.createOverride(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.insert).toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(201);
      expect(mockRes.json).toHaveBeenCalledWith(mockOverride);
    });

    it('returns 404 when project not found', async () => {
      mockReq.body = {
        project_id: 'nonexistent-project',
        phase_id: 'phase-1',
        role_id: 'role-1',
        demand_hours: 200
      };

      mockDb._setFirstResult(null);

      await controller.createOverride(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.insert).not.toHaveBeenCalled();
      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'Project not found'
      });
    });
  });

  describe('deleteOverride - Delete Demand Override', () => {
    it('deletes override successfully', async () => {
      mockReq.params.id = 'override-1';

      mockDb._setDeleteResult(1);

      await controller.deleteOverride(mockReq, mockRes);
      await flushPromises();

      expect(mockDb.del).toHaveBeenCalled();
      expect(mockRes.json).toHaveBeenCalledWith({
        message: 'Demand override deleted successfully'
      });
    });

    it('returns 404 when override not found', async () => {
      mockReq.params.id = 'nonexistent-override';

      mockDb._setDeleteResult(0);

      await controller.deleteOverride(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(404);
      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'Demand override not found'
      });
    });
  });

  describe('calculateScenario - Calculate Scenario Impact', () => {
    it('F08: 明确返回 501 不可用——占位实现不得产出"资源可行"结论,服务不被调用', async () => {
      mockReq.body = {
        scenario: {
          new_projects: [
            {
              id: 'new-project-1',
              project_type_id: 'type-1',
              start_date: '2024-04-01',
              end_date: '2024-06-30'
            }
          ]
        }
      };

      await controller.calculateScenario(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(501);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.stringContaining('Not implemented'),
          message: expect.stringContaining('scenario impact')
        })
      );
    });
  });

  describe('Error Handling', () => {
    it('handles service errors in getProjectDemands', async () => {
      mockReq.params.project_id = 'project-1';

      mockDemandService.getProjectDemands.mockRejectedValue(new Error('Database connection failed'));

      await controller.getProjectDemands(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(500);
      expect(mockRes.json).toHaveBeenCalledWith(
        expect.objectContaining({
          error: expect.any(String)
        })
      );
    });

    it('calculateScenario F08 后无服务错误路径——恒 501 不可用', async () => {
      mockReq.body = { scenario: { new_projects: [] } };

      await controller.calculateScenario(mockReq, mockRes);
      await flushPromises();

      expect(mockRes.status).toHaveBeenCalledWith(501);
    });
  });
});
