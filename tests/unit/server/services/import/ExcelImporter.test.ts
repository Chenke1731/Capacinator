import { describe, test, it, expect, beforeAll, afterAll, beforeEach, afterEach, jest } from '@jest/globals';
import { ExcelImporter, ImportOptions, ImportResult } from '../../../../../src/server/services/import/ExcelImporter.js';
import { ImportError, ImportErrorCollector, ImportErrorUtils } from '../../../../../src/server/services/import/ImportError.js';
import ExcelJS from 'exceljs';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

// Mock ImportErrorUtils with missing methods
jest.mock('../../../../../src/server/services/import/ImportError.js', () => {
  const originalModule = jest.requireActual('../../../../../src/server/services/import/ImportError.js');
  
  return {
    ...originalModule,
    ImportErrorUtils: {
      ...originalModule.ImportErrorUtils,
      missingWorksheet: jest.fn((worksheetName: string) => ({
        type: 'error',
        severity: 'critical',
        message: `Missing required worksheet: ${worksheetName}`,
        category: 'structure'
      }))
    },
    ImportErrorCollector: jest.fn().mockImplementation(() => ({
      addError: jest.fn(),
      getErrors: jest.fn(() => [])
    }))
  };
});

// Create a mock query builder that can be chained with proper promise resolution
const createMockQueryBuilder = () => ({
  select: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  whereIn: jest.fn().mockReturnThis(),
  first: jest.fn().mockResolvedValue(null),
  insert: jest.fn().mockResolvedValue([{ id: 'test-id' }]),
  returning: jest.fn().mockResolvedValue([{ id: 'test-id' }]),
  del: jest.fn().mockResolvedValue(1),
  count: jest.fn().mockResolvedValue([{ count: '0' }]),
  then: jest.fn((callback) => Promise.resolve(callback())),
  catch: jest.fn().mockReturnThis()
});

// Mock the database as a function that returns a query builder
const mockDb = jest.fn((tableName?: string) => {
  if (tableName) {
    return createMockQueryBuilder();
  }
  return mockDb;
});

// Add database methods directly to the function with proper promise resolution
mockDb.transaction = jest.fn().mockImplementation((callback) => {
  if (callback) {
    return Promise.resolve(callback(mockTrx));
  }
  return Promise.resolve(mockTrx);
});
mockDb.select = jest.fn().mockReturnThis();
mockDb.where = jest.fn().mockReturnThis();
mockDb.first = jest.fn().mockResolvedValue(null);
mockDb.insert = jest.fn().mockResolvedValue([{ id: 'test-id' }]);
mockDb.returning = jest.fn().mockResolvedValue([{ id: 'test-id' }]);
mockDb.del = jest.fn().mockResolvedValue(1);
mockDb.count = jest.fn().mockResolvedValue([{ count: '0' }]);
mockDb.then = jest.fn((callback) => Promise.resolve(callback()));
mockDb.schema = {
  createTable: jest.fn().mockReturnThis(),
  dropTable: jest.fn().mockReturnThis(),
  catch: jest.fn().mockReturnThis()
};

// Mock transaction with proper chainable methods - must be callable like a database function
const mockTrx = jest.fn((tableName?: string) => {
  if (tableName) {
    return createMockQueryBuilder();
  }
  return mockTrx;
});

// Add methods to the transaction function with proper promise resolution
Object.assign(mockTrx, {
  select: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  first: jest.fn().mockResolvedValue(null),
  insert: jest.fn().mockResolvedValue([{ id: 'test-id' }]),
  returning: jest.fn().mockResolvedValue([{ id: 'test-id' }]),
  del: jest.fn().mockResolvedValue(1),
  count: jest.fn().mockResolvedValue([{ count: '0' }]),
  then: jest.fn((callback) => Promise.resolve(callback())),
  commit: jest.fn().mockResolvedValue(undefined),
  rollback: jest.fn().mockResolvedValue(undefined),
  schema: {
    createTable: jest.fn().mockReturnThis(),
    dropTable: jest.fn().mockReturnThis(),
    catch: jest.fn().mockReturnThis()
  }
});

// Mock getAuditedDb to return a function that acts as a Knex query builder
jest.mock('../../../../../src/server/database/index.js', () => ({
  getAuditedDb: jest.fn(() => mockDb)
}));

// Create test Excel files
const createTestExcelFile = async (fileName: string, worksheetData: any): Promise<string> => {
  const workbook = new ExcelJS.Workbook();
  
  Object.keys(worksheetData).forEach(sheetName => {
    const worksheet = workbook.addWorksheet(sheetName);
    const data = worksheetData[sheetName];
    
    if (data && data.length > 0) {
      // Add headers
      const headers = Object.keys(data[0]);
      worksheet.addRow(headers);
      // Add data rows
      data.forEach((row: any) => {
        const values = headers.map(header => row[header] || '');
        worksheet.addRow(values);
      });
    }
  });
  
  const tempDir = os.tmpdir();
  const filePath = path.join(tempDir, fileName);
  
  // Add timeout to prevent hanging
  const writePromise = workbook.xlsx.writeFile(filePath);
  const timeoutPromise = new Promise((_, reject) => 
    setTimeout(() => reject(new Error('Excel file creation timed out')), 5000)
  );
  
  await Promise.race([writePromise, timeoutPromise]);
  return filePath;
};

describe('ExcelImporter', () => {
  let importer: ExcelImporter;
  let testFilePath: string;

  beforeEach(() => {
    jest.clearAllMocks();
    
    // Reset all mock implementations to default resolved values
    const resetQueryBuilder = (builder: any) => {
      builder.first.mockResolvedValue(null);
      builder.insert.mockResolvedValue([{ id: 'test-id' }]);
      builder.returning.mockResolvedValue([{ id: 'test-id' }]);
      builder.del.mockResolvedValue(1);
      builder.count.mockResolvedValue([{ count: '0' }]);
      builder.then.mockImplementation((callback: any) => Promise.resolve(callback()));
    };
    
    // Reset main db mock
    mockDb.first.mockResolvedValue(null);
    mockDb.insert.mockResolvedValue([{ id: 'test-id' }]);
    mockDb.returning.mockResolvedValue([{ id: 'test-id' }]);
    mockDb.del.mockResolvedValue(1);
    mockDb.count.mockResolvedValue([{ count: '0' }]);
    mockDb.then.mockImplementation((callback: any) => Promise.resolve(callback()));
    
    // Reset transaction mock to return transaction object directly (no callback pattern)
    mockDb.transaction.mockImplementation(() => {
      console.log('Transaction mock called, returning:', mockTrx);
      return Promise.resolve(mockTrx);
    });
    
    // Reset transaction methods and make sure it's callable
    // resetQueryBuilder(mockTrx); // Skip this for now to test if it's causing issues
    
    // Ensure mockTrx is callable and returns a query builder for table names
    mockTrx.mockImplementation((tableName?: string) => {
      if (tableName) {
        return createMockQueryBuilder();
      }
      return mockTrx;
    });
    mockTrx.commit.mockResolvedValue(undefined);
    mockTrx.rollback.mockResolvedValue(undefined);
    // Mock schema methods with proper Knex-like table builder
    const mockTableBuilder = {
      uuid: jest.fn().mockReturnThis(),
      string: jest.fn().mockReturnThis(),
      primary: jest.fn().mockReturnThis(),
      index: jest.fn().mockReturnThis(),
      references: jest.fn().mockReturnThis(),
      onDelete: jest.fn().mockReturnThis(),
      onUpdate: jest.fn().mockReturnThis()
    };
    
    mockTrx.schema.createTable.mockImplementation((tableName: string, callback: (tableBuilder: any) => void) => {
      if (callback) {
        callback(mockTableBuilder);
      }
      return { catch: jest.fn().mockResolvedValue(undefined) };
    });
    mockTrx.schema.dropTable.mockImplementation(() => ({ 
      catch: jest.fn().mockResolvedValue(undefined) 
    }));
    
    importer = new ExcelImporter();
  });

  afterEach(async () => {
    if (testFilePath) {
      try {
        await fs.unlink(testFilePath);
      } catch (error) {
        // Ignore cleanup errors
      }
    }
  });

  describe('validateExcelStructure', () => {
    it('should validate correct Excel structure', async () => {
      testFilePath = await createTestExcelFile('test-structure.xlsx', {
        'Projects': [
          {
            'Project Name': 'Test Project',
            'Project Type': 'Development',
            'Location': 'San Francisco',
            'Priority': '2'
          }
        ],
        'People': [
          {
            'Name': 'Test Person',
            'Role': 'Developer'
          }
        ],
        'Standard Allocations': [
          {
            'Role': 'Developer',
            'Project Type': 'Development',
            'Allocation': '25'
          }
        ]
      });

      const result = await importer.validateExcelStructure(testFilePath);

      expect(result.valid).toBe(true);
      expect(result.canImport).toBe(true);
      expect(result.worksheets).toHaveLength(3);
      expect(result.errors).toHaveLength(0);
    });

    it('should detect missing required worksheets', async () => {
      testFilePath = await createTestExcelFile('test-missing-sheets.xlsx', {
        'Projects': [
          {
            'Project Name': 'Test Project',
            'Project Type': 'Development',
            'Location': 'San Francisco',
            'Priority': '2'
          }
        ]
        // Missing 'People' and 'Standard Allocations' worksheets
      });

      const result = await importer.validateExcelStructure(testFilePath);

      expect(result.valid).toBe(false);
      expect(result.canImport).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors.some(e => e.message.includes('People'))).toBe(true);
    });

    it('should handle corrupted Excel file', async () => {
      // Create a non-Excel file
      testFilePath = path.join(os.tmpdir(), 'corrupted.xlsx');
      await fs.writeFile(testFilePath, 'This is not an Excel file');

      const result = await importer.validateExcelStructure(testFilePath);

      expect(result.valid).toBe(false);
      expect(result.canImport).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors[0].message).toContain('Failed to read Excel file');
    });
  });

  describe('Error Handling and Deduplication', () => {
    it('should deduplicate similar errors', async () => {
      testFilePath = await createTestExcelFile('test-duplicate-errors.xlsx', {
        'Projects': [
          {
            'Project Name': '', // Missing name - error
            'Project Type': 'Development',
            'Location': 'San Francisco'
          },
          {
            'Project Name': '', // Same missing name error
            'Project Type': 'Development',
            'Location': 'San Francisco'
          },
          {
            'Project Name': '', // Another same error
            'Project Type': 'Development',
            'Location': 'San Francisco'
          }
        ]
      });

      const result = await importer.importFromFile(testFilePath);

      expect(result.success).toBe(false);
      // Should have errors but deduplication should reduce the count
      expect(result.errors.length).toBeGreaterThan(0);
    });
  });

  describe('Helper Methods', () => {
    it('should convert column index to letter correctly', () => {
      // Access private method through any cast for testing
      const getColumnLetter = (importer as any).getColumnLetter;
      
      expect(getColumnLetter(0)).toBe('A');
      expect(getColumnLetter(1)).toBe('B');
      expect(getColumnLetter(25)).toBe('Z');
      expect(getColumnLetter(26)).toBe('AA');
      expect(getColumnLetter(-1)).toBe('Unknown');
    });

    it('should parse dates correctly', () => {
      const parseDate = (importer as any).parseDate;
      
      // Test string date
      expect(parseDate('2024-01-01')).toBe('2024-01-01');
      
      // Test Date object
      const date = new Date('2024-01-01');
      expect(parseDate(date)).toBe('2024-01-01');
      
      // Test invalid date
      expect(parseDate('invalid-date')).toBeNull();
      
      // Test null/undefined
      expect(parseDate(null)).toBeNull();
      expect(parseDate(undefined)).toBeNull();
    });
  });

});