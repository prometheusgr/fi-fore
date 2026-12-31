import { Response } from 'express';
import { AppError, userFacingMessage } from '../errors/AppError';

/** Standard success response */
export function success<T>(res: Response, data: T, status = 200): void {
  res.status(status).json({ success: true, data });
}

/** Standard error response */
export function error(res: Response, err: Error | AppError): void {
  const statusCode = err instanceof AppError ? err.statusCode : 500;
  const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';
  
  res.status(statusCode).json({
    success: false,
    error: { 
      message: userFacingMessage(err), 
      code 
    }
  });
}

/**
 * Legacy compatibility - sends simple error message
 * @deprecated Use error() instead for consistency
 */
export function errorMessage(res: Response, statusCode: number, message: string): void {
  res.status(statusCode).json({
    success: false,
    error: { 
      message, 
      code: statusCode === 404 ? 'NOT_FOUND' : statusCode === 400 ? 'BAD_REQUEST' : 'ERROR'
    }
  });
}
