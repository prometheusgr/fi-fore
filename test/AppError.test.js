const { expect } = require('chai');
const { 
  AppError, 
  NotFoundError, 
  ValidationError, 
  BadRequestError, 
  ConflictError,
  InternalServerError 
} = require('../dist/errors/AppError');

describe('AppError Classes', () => {
  describe('AppError', () => {
    it('should create an error with status code and message', () => {
      const error = new AppError(418, "I'm a teapot");
      expect(error).to.be.instanceOf(Error);
      expect(error).to.be.instanceOf(AppError);
      expect(error.statusCode).to.equal(418);
      expect(error.message).to.equal("I'm a teapot");
      expect(error.name).to.equal('AppError');
    });

    it('should create an error with status code, message, and code', () => {
      const error = new AppError(418, "I'm a teapot", 'TEAPOT_ERROR');
      expect(error.statusCode).to.equal(418);
      expect(error.message).to.equal("I'm a teapot");
      expect(error.code).to.equal('TEAPOT_ERROR');
    });

    it('should have a stack trace', () => {
      const error = new AppError(500, 'Test error');
      expect(error.stack).to.be.a('string');
      expect(error.stack).to.include('AppError');
    });
  });

  describe('NotFoundError', () => {
    it('should create a 404 error with resource name only', () => {
      const error = new NotFoundError('User');
      expect(error).to.be.instanceOf(AppError);
      expect(error).to.be.instanceOf(NotFoundError);
      expect(error.statusCode).to.equal(404);
      expect(error.message).to.equal('User not found');
      expect(error.code).to.equal('NOT_FOUND');
    });

    it('should create a 404 error with resource name and numeric ID', () => {
      const error = new NotFoundError('Transaction', 123);
      expect(error.statusCode).to.equal(404);
      expect(error.message).to.equal('Transaction not found: 123');
      expect(error.code).to.equal('NOT_FOUND');
    });

    it('should create a 404 error with resource name and string ID', () => {
      const error = new NotFoundError('Document', 'abc-123');
      expect(error.statusCode).to.equal(404);
      expect(error.message).to.equal('Document not found: abc-123');
      expect(error.code).to.equal('NOT_FOUND');
    });
  });

  describe('ValidationError', () => {
    it('should create a 400 validation error', () => {
      const error = new ValidationError('Email format is invalid');
      expect(error).to.be.instanceOf(AppError);
      expect(error).to.be.instanceOf(ValidationError);
      expect(error.statusCode).to.equal(400);
      expect(error.message).to.equal('Email format is invalid');
      expect(error.code).to.equal('VALIDATION_ERROR');
    });

    it('should preserve the exact validation message', () => {
      const message = 'Field "age" must be between 0 and 120';
      const error = new ValidationError(message);
      expect(error.message).to.equal(message);
    });
  });

  describe('BadRequestError', () => {
    it('should create a 400 bad request error', () => {
      const error = new BadRequestError('Invalid request format');
      expect(error).to.be.instanceOf(AppError);
      expect(error).to.be.instanceOf(BadRequestError);
      expect(error.statusCode).to.equal(400);
      expect(error.message).to.equal('Invalid request format');
      expect(error.code).to.equal('BAD_REQUEST');
    });
  });

  describe('ConflictError', () => {
    it('should create a 409 conflict error', () => {
      const error = new ConflictError('Resource already exists');
      expect(error).to.be.instanceOf(AppError);
      expect(error).to.be.instanceOf(ConflictError);
      expect(error.statusCode).to.equal(409);
      expect(error.message).to.equal('Resource already exists');
      expect(error.code).to.equal('CONFLICT');
    });
  });

  describe('InternalServerError', () => {
    it('should create a 500 internal server error with default message', () => {
      const error = new InternalServerError();
      expect(error).to.be.instanceOf(AppError);
      expect(error).to.be.instanceOf(InternalServerError);
      expect(error.statusCode).to.equal(500);
      expect(error.message).to.equal('Internal server error');
      expect(error.code).to.equal('INTERNAL_ERROR');
    });

    it('should create a 500 internal server error with custom message', () => {
      const error = new InternalServerError('Database connection failed');
      expect(error.statusCode).to.equal(500);
      expect(error.message).to.equal('Database connection failed');
      expect(error.code).to.equal('INTERNAL_ERROR');
    });
  });

  describe('Error inheritance chain', () => {
    it('should maintain proper inheritance chain for NotFoundError', () => {
      const error = new NotFoundError('Item', 1);
      expect(error instanceof Error).to.be.true;
      expect(error instanceof AppError).to.be.true;
      expect(error instanceof NotFoundError).to.be.true;
    });

    it('should maintain proper inheritance chain for ValidationError', () => {
      const error = new ValidationError('Invalid');
      expect(error instanceof Error).to.be.true;
      expect(error instanceof AppError).to.be.true;
      expect(error instanceof ValidationError).to.be.true;
    });

    it('should have correct error name property', () => {
      const notFoundError = new NotFoundError('User');
      const validationError = new ValidationError('Invalid');
      const badRequestError = new BadRequestError('Bad');
      const conflictError = new ConflictError('Conflict');
      const internalError = new InternalServerError();

      expect(notFoundError.name).to.equal('NotFoundError');
      expect(validationError.name).to.equal('ValidationError');
      expect(badRequestError.name).to.equal('BadRequestError');
      expect(conflictError.name).to.equal('ConflictError');
      expect(internalError.name).to.equal('InternalServerError');
    });
  });
});
