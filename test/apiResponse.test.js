const { expect } = require('chai');
const { success, error, errorMessage } = require('../dist/utils/apiResponse');
const { 
  AppError, 
  NotFoundError, 
  ValidationError,
  InternalServerError 
} = require('../dist/errors/AppError');

describe('API Response Utilities', () => {
  let mockResponse;

  beforeEach(() => {
    // Create a mock response object
    mockResponse = {
      statusCode: null,
      responseData: null,
      status: function(code) {
        this.statusCode = code;
        return this;
      },
      json: function(data) {
        this.responseData = data;
        return this;
      }
    };
  });

  describe('success()', () => {
    it('should send success response with default 200 status', () => {
      const data = { items: [1, 2, 3] };
      success(mockResponse, data);

      expect(mockResponse.statusCode).to.equal(200);
      expect(mockResponse.responseData).to.deep.equal({
        success: true,
        data: { items: [1, 2, 3] }
      });
    });

    it('should send success response with custom status code', () => {
      const data = { item: { id: 1, name: 'Test' } };
      success(mockResponse, data, 201);

      expect(mockResponse.statusCode).to.equal(201);
      expect(mockResponse.responseData).to.deep.equal({
        success: true,
        data: { item: { id: 1, name: 'Test' } }
      });
    });

    it('should handle null data', () => {
      success(mockResponse, null);

      expect(mockResponse.statusCode).to.equal(200);
      expect(mockResponse.responseData).to.deep.equal({
        success: true,
        data: null
      });
    });

    it('should handle empty object data', () => {
      success(mockResponse, {});

      expect(mockResponse.statusCode).to.equal(200);
      expect(mockResponse.responseData).to.deep.equal({
        success: true,
        data: {}
      });
    });

    it('should handle string data', () => {
      success(mockResponse, { message: 'Operation completed' });

      expect(mockResponse.statusCode).to.equal(200);
      expect(mockResponse.responseData.success).to.be.true;
      expect(mockResponse.responseData.data.message).to.equal('Operation completed');
    });

    it('should handle array data', () => {
      const data = [1, 2, 3, 4, 5];
      success(mockResponse, data);

      expect(mockResponse.statusCode).to.equal(200);
      expect(mockResponse.responseData.data).to.deep.equal([1, 2, 3, 4, 5]);
    });

    it('should handle complex nested objects', () => {
      const data = {
        user: {
          id: 1,
          profile: {
            name: 'John',
            settings: { theme: 'dark' }
          }
        }
      };
      success(mockResponse, data);

      expect(mockResponse.responseData.data).to.deep.equal(data);
    });
  });

  describe('error()', () => {
    it('should send error response for AppError with NOT_FOUND', () => {
      const err = new NotFoundError('Transaction', 123);
      error(mockResponse, err);

      expect(mockResponse.statusCode).to.equal(404);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: 'Transaction not found: 123',
          code: 'NOT_FOUND'
        }
      });
    });

    it('should send error response for ValidationError', () => {
      const err = new ValidationError('Email is required');
      error(mockResponse, err);

      expect(mockResponse.statusCode).to.equal(400);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: 'Email is required',
          code: 'VALIDATION_ERROR'
        }
      });
    });

    it('hides an InternalServerError message behind the standard copy (#2687)', () => {
      const err = new InternalServerError('Database connection failed');
      error(mockResponse, err);

      expect(mockResponse.statusCode).to.equal(500);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: 'Something went wrong. Try again.',
          code: 'INTERNAL_ERROR'
        }
      });
    });

    it('hides a standard Error message behind the standard copy, with 500 status (#2687)', () => {
      const err = new Error('SQLITE_IOERR at C:/data/fi-fore.db');
      error(mockResponse, err);

      expect(mockResponse.statusCode).to.equal(500);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: 'Something went wrong. Try again.',
          code: 'INTERNAL_ERROR'
        }
      });
    });

    it('should handle Error objects without message', () => {
      const err = new Error();
      error(mockResponse, err);

      expect(mockResponse.statusCode).to.equal(500);
      expect(mockResponse.responseData.success).to.be.false;
      expect(mockResponse.responseData.error.code).to.equal('INTERNAL_ERROR');
    });

    it('should preserve custom AppError status codes', () => {
      const err = new AppError(418, "I'm a teapot", 'TEAPOT');
      error(mockResponse, err);

      expect(mockResponse.statusCode).to.equal(418);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: "I'm a teapot",
          code: 'TEAPOT'
        }
      });
    });

    it('should handle AppError without code', () => {
      const err = new AppError(403, 'Forbidden');
      error(mockResponse, err);

      expect(mockResponse.statusCode).to.equal(403);
      expect(mockResponse.responseData.error.message).to.equal('Forbidden');
    });
  });

  describe('errorMessage() - Legacy Compatibility', () => {
    it('should send error with NOT_FOUND code for 404', () => {
      errorMessage(mockResponse, 404, 'Resource not found');

      expect(mockResponse.statusCode).to.equal(404);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: 'Resource not found',
          code: 'NOT_FOUND'
        }
      });
    });

    it('should send error with BAD_REQUEST code for 400', () => {
      errorMessage(mockResponse, 400, 'Invalid input');

      expect(mockResponse.statusCode).to.equal(400);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: 'Invalid input',
          code: 'BAD_REQUEST'
        }
      });
    });

    it('should send error with ERROR code for other status codes', () => {
      errorMessage(mockResponse, 500, 'Server error');

      expect(mockResponse.statusCode).to.equal(500);
      expect(mockResponse.responseData).to.deep.equal({
        success: false,
        error: {
          message: 'Server error',
          code: 'ERROR'
        }
      });
    });

    it('should handle 403 status code', () => {
      errorMessage(mockResponse, 403, 'Forbidden');

      expect(mockResponse.statusCode).to.equal(403);
      expect(mockResponse.responseData.error.code).to.equal('ERROR');
    });
  });

  describe('Response structure consistency', () => {
    it('should ensure success responses always have success: true', () => {
      success(mockResponse, { test: 'data' });
      expect(mockResponse.responseData.success).to.be.true;
    });

    it('should ensure error responses always have success: false', () => {
      error(mockResponse, new Error('Test'));
      expect(mockResponse.responseData.success).to.be.false;
    });

    it('should ensure error responses always have error object', () => {
      error(mockResponse, new ValidationError('Test'));
      expect(mockResponse.responseData.error).to.be.an('object');
      expect(mockResponse.responseData.error.message).to.be.a('string');
      expect(mockResponse.responseData.error.code).to.be.a('string');
    });

    it('should ensure success responses wrap data in data property', () => {
      const testData = { value: 42 };
      success(mockResponse, testData);
      expect(mockResponse.responseData.data).to.deep.equal(testData);
    });
  });
});
