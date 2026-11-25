import { Router } from 'express';
import { DemandController } from '../controllers/DemandController.js';

const router = Router();
const controller = new DemandController();

// Demand calculations（项目详情）
router.get('/project/:project_id', (req, res) => controller.getProjectDemands(req, res));

// 2026-11-25（I32）：/summary、/forecast、/gaps 三个无界面调用方的接口已退役；
// 服务里的对应方法与 what-if 引擎（只被 501 占位端点引用）一并删除

// Demand overrides
router.post('/override', (req, res) => controller.createOverride(req, res));
router.delete('/override/:id', (req, res) => controller.deleteOverride(req, res));

// What-if scenarios（IP-02e/F08: 未实现能力，显式 501）
router.post('/scenario', (req, res) => controller.calculateScenario(req, res));

export default router;
