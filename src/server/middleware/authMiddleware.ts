import type { Request, Response, NextFunction } from 'express';
import { authService, AuthError, TokenPayload } from '../services/auth/index.js';
import { logger } from '../services/logging/config.js';

// Extend Express Request to include auth user
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: TokenPayload;
    }
  }
}

/**
 * Middleware to verify JWT authentication token
 * Extracts Bearer token from Authorization header and validates it
 */
export function requireAuth() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader) {
        return res.status(401).json({
          error: 'Authentication required',
          code: 'NO_TOKEN',
          message: 'Authorization header is missing'
        });
      }

      const parts = authHeader.split(' ');
      if (parts.length !== 2 || parts[0] !== 'Bearer') {
        return res.status(401).json({
          error: 'Authentication required',
          code: 'INVALID_TOKEN_FORMAT',
          message: 'Authorization header must be in format: Bearer <token>'
        });
      }

      const token = parts[1];
      const payload = authService.verifyAccessToken(token);

      // Attach user info to request for downstream use
      req.authUser = payload;

      // Also set user for compatibility with existing permissions middleware
      req.user = {
        id: payload.userId,
        name: payload.name,
        email: payload.email,
        is_system_admin: payload.isSystemAdmin,
        user_role_id: payload.userRoleId
      };

      next();
    } catch (error) {
      if (error instanceof AuthError) {
        const statusCode = error.code === 'TOKEN_EXPIRED' ? 401 : 401;
        return res.status(statusCode).json({
          error: 'Authentication failed',
          code: error.code,
          message: error.message
        });
      }

      logger.error('Auth middleware error', error instanceof Error ? error : undefined, { context: 'requireAuth' });
      return res.status(500).json({
        error: 'Authentication error',
        code: 'AUTH_ERROR',
        message: 'An error occurred while authenticating'
      });
    }
  };
}

/**
 * 识别登录人（挂在业务路由之前，2026-12-01）：谁做的修改要能查到是谁。
 *
 * 三种情况：
 *   - 没带 Authorization：照旧放行（运维脚本、回填脚本、局域网匿名访问），操作人记为空；
 *   - 带了合法令牌：挂 req.user / req.authUser，审计的 changed_by、确认完成的 completed_by 都从这里取；
 *   - 带了令牌却不合法或已过期：回 401。前端只在收到 401 时才刷新令牌（api-client 的响应拦截），
 *     这里若静默放行，页面开久了之后的每次修改都会被悄悄记成"匿名"。
 * 具名是为了让 tests/integration/api/acting-user.test.ts 能按路由栈里这一层的名字断言它排在业务路由之前。
 * 此前它叫 optionalAuth、令牌无效时静默放行，且无人挂载——那正是开发库最近 400 条审计
 * changed_by 全空、使用者亲手点的"确认完成" completed_by 为空的原因。
 */
export function optionalAuth() {
  return async function optionalAuthMiddleware(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      return next();
    }

    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') {
      return res.status(401).json({
        error: 'Authentication failed',
        code: 'INVALID_TOKEN_FORMAT',
        message: 'Authorization header must be in format: Bearer <token>'
      });
    }

    try {
      const payload = authService.verifyAccessToken(parts[1]);

      req.authUser = payload;
      req.user = {
        id: payload.userId,
        name: payload.name,
        email: payload.email,
        is_system_admin: payload.isSystemAdmin,
        user_role_id: payload.userRoleId
      };

      next();
    } catch (error) {
      if (error instanceof AuthError) {
        return res.status(401).json({
          error: 'Authentication failed',
          code: error.code,
          message: error.message
        });
      }

      logger.error('Auth middleware error', error instanceof Error ? error : undefined, { context: 'optionalAuth' });
      return res.status(401).json({
        error: 'Authentication failed',
        code: 'AUTH_ERROR',
        message: 'The supplied token could not be accepted'
      });
    }
  };
}

/**
 * Middleware to require system admin access
 */
export function requireAdmin() {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;

      if (!authHeader) {
        return res.status(401).json({
          error: 'Authentication required',
          code: 'NO_TOKEN',
          message: 'Authorization header is missing'
        });
      }

      const parts = authHeader.split(' ');
      if (parts.length !== 2 || parts[0] !== 'Bearer') {
        return res.status(401).json({
          error: 'Authentication required',
          code: 'INVALID_TOKEN_FORMAT',
          message: 'Authorization header must be in format: Bearer <token>'
        });
      }

      const token = parts[1];
      const payload = authService.verifyAccessToken(token);

      // Check admin status
      if (!payload.isSystemAdmin) {
        return res.status(403).json({
          error: 'Forbidden',
          code: 'NOT_ADMIN',
          message: 'System administrator access required'
        });
      }

      // Attach user info to request
      req.authUser = payload;
      req.user = {
        id: payload.userId,
        name: payload.name,
        email: payload.email,
        is_system_admin: payload.isSystemAdmin,
        user_role_id: payload.userRoleId
      };

      next();
    } catch (error) {
      if (error instanceof AuthError) {
        return res.status(401).json({
          error: 'Authentication failed',
          code: error.code,
          message: error.message
        });
      }

      logger.error('Admin middleware error', error instanceof Error ? error : undefined, { context: 'requireAdmin' });
      return res.status(500).json({
        error: 'Authentication error',
        code: 'AUTH_ERROR',
        message: 'An error occurred while authenticating'
      });
    }
  };
}
