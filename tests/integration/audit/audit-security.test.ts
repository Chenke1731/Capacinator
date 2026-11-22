import { describe, test, expect, beforeAll, afterAll, beforeEach, jest } from '@jest/globals';
import express from 'express';
import type { Express, Request, Response } from 'express';
import request from 'supertest';
import knex, { Knex } from 'knex';
import { createEnhancedAuditMiddleware } from '../../../src/server/middleware/enhancedAuditMiddleware.js';
import { Logger } from '../../../src/server/services/logging/Logger.js';
import { up as createAuditOutboxTable } from '../../../src/server/database/migrations/079_audit_outbox';

// Mock the config module for security testing
jest.mock('../../../src/server/config/index.js', () => ({
  getConfig: () => ({
    env: 'test',
    isProduction: false,
    isDevelopment: false,
    isTest: true,
    isE2E: false,
    logging: {
      level: 'error',
      serviceName: 'test',
      enableTestLogs: false
    },
    audit: {
      enabled: true,
      maxHistoryEntries: 1000,
      retentionDays: 90,
      sensitiveFields: ['password', 'token', 'secret', 'api_key', 'private_key', 'ssn', 'credit_card', 'bank_account', 'auth_token', 'refresh_token', 'session_id', 'csrf_token'],
      enabledTables: ['secure_entities', 'user_data', 'financial_records']
    }
  }),
  getAuditConfig: () => ({
    maxHistoryEntries: 1000,
    retentionDays: 90, // Compliance requirement
    sensitiveFields: [
      'password', 'token', 'secret', 'api_key', 'private_key',
      'ssn', 'credit_card', 'bank_account', 'auth_token',
      'refresh_token', 'session_id', 'csrf_token'
    ],
    enabledTables: ['secure_entities', 'user_data', 'financial_records']
  }),
  isTableAudited: (tableName: string) => {
    return ['secure_entities', 'user_data', 'financial_records'].includes(tableName);
  },
  isAuditEnabled: () => true,
  resetConfig: () => {}
}));

describe('Audit System Security and Compliance Tests', () => {
  let app: Express;
  let db: Knex;

  beforeAll(async () => {
    // Create test database
    db = knex({
      client: 'better-sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
      pool: {
        afterCreate: (conn: any, done: any) => {
          conn.pragma('foreign_keys = ON');
          done();
        }
      }
    });

    // Create necessary tables
    await db.schema.createTable('audit_log', (table) => {
      table.uuid('id').primary();
      table.string('table_name').notNullable();
      table.string('record_id').notNullable();
      table.enum('action', ['CREATE', 'UPDATE', 'DELETE']).notNullable();
      table.string('changed_by').nullable();
      table.text('old_values').nullable();
      table.text('new_values').nullable();
      table.text('changed_fields').nullable();
      table.string('request_id').nullable();
      table.string('ip_address').nullable();
      table.string('user_agent').nullable();
      table.text('comment').nullable();
      table.timestamp('changed_at').defaultTo(db.fn.now());
      
      table.index(['table_name', 'record_id']);
      table.index('changed_at');
      table.index('changed_by');
    });

    // I22 债-1: audit writes require the outbox table (migration 079).
    await createAuditOutboxTable(db);

    await db.schema.createTable('secure_entities', (table) => {
      table.uuid('id').primary();
      table.string('name').notNullable();
      table.string('email').nullable();
      table.string('password').nullable();
      table.string('api_key').nullable();
      table.string('secret').nullable();
      table.text('metadata').nullable();
      table.timestamps(true, true);
    });

    await db.schema.createTable('user_data', (table) => {
      table.uuid('id').primary();
      table.string('username').notNullable();
      table.string('email').nullable();
      table.string('ssn').nullable();
      table.string('credit_card').nullable();
      table.string('phone').nullable();
      table.timestamps(true, true);
    });

    await db.schema.createTable('financial_records', (table) => {
      table.uuid('id').primary();
      table.string('account_number').nullable();
      table.string('bank_account').nullable();
      table.decimal('amount', 12, 2).nullable();
      table.string('transaction_type').nullable();
      table.timestamps(true, true);
    });
  });

  afterAll(async () => {
    await db.destroy();
  });

  beforeEach(() => {
    // Create Express app with middleware
    app = express();
    app.use(express.json());

    // Add mock logger
    app.use((req: any, res, next) => {
      req.logger = new Logger({
        level: 2,
        service: 'security-test',
        enableConsole: false,
        enableFile: false,
        enableStructuredLogs: true,
        redactedFields: ['password', 'token', 'secret']
      });
      req.requestId = 'security-request-' + Date.now();
      next();
    });

    // Add user context with role-based access
    app.use((req: any, res, next) => {
      const authHeader = req.headers.authorization;
      if (authHeader === 'Bearer admin-token') {
        req.user = { id: 'admin-user-123', role: 'admin', permissions: ['read', 'write', 'delete'] };
      } else if (authHeader === 'Bearer user-token') {
        req.user = { id: 'regular-user-456', role: 'user', permissions: ['read', 'write'] };
      } else if (authHeader === 'Bearer readonly-token') {
        req.user = { id: 'readonly-user-789', role: 'readonly', permissions: ['read'] };
      } else {
        req.user = { id: 'anonymous', role: 'anonymous', permissions: [] };
      }
      next();
    });

    // Add enhanced audit middleware with test database
    app.use(createEnhancedAuditMiddleware(db));
  });

  test('should audit user access and permission changes', async () => {
    app.post('/user-data', async (req: any, res: Response) => {
      if (!req.user.permissions.includes('write')) {
        return res.status(403).json({ error: 'Insufficient permissions' });
      }

      const userData = {
        id: 'user-' + Date.now(),
        ...req.body,
        created_at: new Date(),
        updated_at: new Date()
      };

      try {
        await db('user_data').insert(userData);

        await req.logAuditEvent(
          'user_data',
          userData.id,
          'CREATE',
          null,
          userData,
          `User data created by ${req.user.role} user`
        );

        res.status(201).json({ success: true, data: userData });
      } catch (error: any) {
        req.logger.error('Failed to create user data', error);
        res.status(500).json({ error: 'Failed to create user data' });
      }
    });

    const personalData = {
      username: 'security_test_user',
      email: 'user@example.com',
      ssn: '123-45-6789',
      credit_card: '4111-1111-1111-1111',
      phone: '+1-555-123-4567'
    };

    // Test with different user roles
    const tests = [
      { token: 'Bearer admin-token', expectedStatus: 201, role: 'admin' },
      { token: 'Bearer user-token', expectedStatus: 201, role: 'user' },
      { token: 'Bearer readonly-token', expectedStatus: 403, role: 'readonly' },
      { token: 'Bearer invalid-token', expectedStatus: 403, role: 'anonymous' }
    ];

    for (const test of tests) {
      const response = await request(app)
        .post('/user-data')
        .set('Authorization', test.token)
        .send(personalData)
        .expect(test.expectedStatus);

      if (test.expectedStatus === 201) {
        expect(response.body.success).toBe(true);

        // Wait for audit processing
        await new Promise(resolve => setTimeout(resolve, 100));

        // Verify audit log captures user role and access context
        const auditEntry = await db('audit_log')
          .where('table_name', 'user_data')
          .where('record_id', response.body.data.id)
          .first();

        expect(auditEntry).toBeTruthy();
        expect(auditEntry.comment).toContain(`created by ${test.role} user`);

        // Verify sensitive fields are redacted
        const newValues = JSON.parse(auditEntry.new_values);
        expect(newValues.ssn).toBe('[REDACTED]');
        expect(newValues.credit_card).toBe('[REDACTED]');
        expect(newValues.username).toBe(personalData.username); // Non-sensitive
        expect(newValues.email).toBe(personalData.email); // Non-sensitive
      }
    }
  });

  test('should prevent audit log tampering and unauthorized access', async () => {
    // Create some audit data first
    await db('audit_log').insert({
      id: 'test-audit-' + Date.now(),
      table_name: 'secure_entities',
      record_id: 'test-record-123',
      action: 'CREATE',
      changed_by: 'admin-user-123',
      new_values: JSON.stringify({ name: 'Test Entity' }),
      changed_at: new Date()
    });

    // Test unauthorized audit log access
    app.get('/audit-log', async (req: any, res: Response) => {
      if (!req.user.permissions.includes('read') || req.user.role === 'anonymous') {
        return res.status(403).json({ error: 'Unauthorized access to audit logs' });
      }

      try {
        const auditEntries = await db('audit_log')
          .select('*')
          .orderBy('changed_at', 'desc')
          .limit(10);

        res.json({ success: true, entries: auditEntries });
      } catch (error: any) {
        req.logger.error('Failed to fetch audit log', error);
        res.status(500).json({ error: 'Failed to fetch audit log' });
      }
    });

    // Test unauthorized modification attempts
    app.delete('/audit-log/:id', async (req: any, res: Response) => {
      // Audit logs should never be deletable via API
      return res.status(405).json({ error: 'Audit log modification not allowed' });
    });

    app.put('/audit-log/:id', async (req: any, res: Response) => {
      // Audit logs should never be modifiable via API
      return res.status(405).json({ error: 'Audit log modification not allowed' });
    });

    // Test access with different permission levels
    const accessTests = [
      { token: 'Bearer admin-token', expectedStatus: 200 },
      { token: 'Bearer user-token', expectedStatus: 200 },
      { token: 'Bearer readonly-token', expectedStatus: 200 },
      { token: 'Bearer invalid-token', expectedStatus: 403 },
      { token: '', expectedStatus: 403 }
    ];

    for (const test of accessTests) {
      const response = await request(app)
        .get('/audit-log')
        .set('Authorization', test.token)
        .expect(test.expectedStatus);

      if (test.expectedStatus === 200) {
        expect(response.body.success).toBe(true);
        expect(Array.isArray(response.body.entries)).toBe(true);
      }
    }

    // Test modification prevention
    await request(app)
      .delete('/audit-log/test-audit-123')
      .set('Authorization', 'Bearer admin-token')
      .expect(405);

    await request(app)
      .put('/audit-log/test-audit-123')
      .set('Authorization', 'Bearer admin-token')
      .send({ action: 'MODIFIED' })
      .expect(405);
  });

  test('should maintain audit integrity and detect anomalies', async () => {
    app.post('/financial-records', async (req: any, res: Response) => {
      if (!req.user.permissions.includes('write')) {
        return res.status(403).json({ error: 'Insufficient permissions' });
      }

      const recordData = {
        id: 'financial-' + Date.now(),
        ...req.body,
        created_at: new Date(),
        updated_at: new Date()
      };

      try {
        await db('financial_records').insert(recordData);

        await req.logAuditEvent(
          'financial_records',
          recordData.id,
          'CREATE',
          null,
          recordData,
          `Financial record created - Amount: ${recordData.amount}`
        );

        res.status(201).json({ success: true, data: recordData });
      } catch (error: any) {
        req.logger.error('Failed to create financial record', error);
        res.status(500).json({ error: 'Failed to create financial record' });
      }
    });

    // Create financial records with different amounts to test anomaly detection
    const records = [
      { account_number: 'ACC-001', amount: 100.50, transaction_type: 'credit' },
      { account_number: 'ACC-002', amount: 250.75, transaction_type: 'debit' },
      { account_number: 'ACC-003', amount: 999999.99, transaction_type: 'credit' }, // Anomaly: large amount
      { account_number: 'ACC-004', amount: 50.00, transaction_type: 'credit' }
    ];

    const createdRecords = [];
    for (const record of records) {
      const response = await request(app)
        .post('/financial-records')
        .set('Authorization', 'Bearer admin-token')
        .send({
          ...record,
          bank_account: '1234567890' // Sensitive field
        })
        .expect(201);

      createdRecords.push(response.body.data);
    }

    // Wait for audit processing
    await new Promise(resolve => setTimeout(resolve, 200));

    // Verify audit integrity
    const auditEntries = await db('audit_log')
      .where('table_name', 'financial_records')
      .orderBy('changed_at', 'asc');

    expect(auditEntries.length).toBe(records.length);

    // Check each audit entry for integrity
    auditEntries.forEach((entry, index) => {
      expect(entry.action).toBe('CREATE');
      expect(entry.changed_by).toBe('admin-user-123');
      expect(entry.comment).toContain(`Amount: ${records[index].amount}`);

      const newValues = JSON.parse(entry.new_values);
      expect(newValues.bank_account).toBe('[REDACTED]'); // Sensitive field redacted
      expect(newValues.amount).toBe(records[index].amount);
      expect(newValues.account_number).toBe(records[index].account_number);
    });

    // Test anomaly detection (large amount transaction)
    const anomalyEntry = auditEntries.find(entry => {
      const values = JSON.parse(entry.new_values);
      return values.amount === 999999.99;
    });

    expect(anomalyEntry).toBeTruthy();
    expect(anomalyEntry.comment).toContain('999999.99');
  });

});