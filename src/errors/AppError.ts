/** Base application error class with status code and optional error code */
export class AppError extends Error {
  constructor(
    public statusCode: number,
    message: string,
    public code?: string
  ) {
    super(message);
    this.name = this.constructor.name;
    Error.captureStackTrace(this, this.constructor);
  }
}

/** Error for resource not found (404) */
export class NotFoundError extends AppError {
  constructor(resource: string, id?: number | string) {
    super(404, `${resource} not found${id ? `: ${id}` : ''}`, 'NOT_FOUND');
  }
}

/** Error for validation failures (400) */
export class ValidationError extends AppError {
  constructor(message: string) {
    super(400, message, 'VALIDATION_ERROR');
  }
}

/** Error for bad requests (400) */
export class BadRequestError extends AppError {
  constructor(message: string) {
    super(400, message, 'BAD_REQUEST');
  }
}

/** Error for conflict operations (409) */
export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, message, 'CONFLICT');
  }
}

/** Error for internal server errors (500) */
export class InternalServerError extends AppError {
  constructor(message: string = 'Internal server error') {
    super(500, message, 'INTERNAL_ERROR');
  }
}

const UNEXPECTED_ERROR_COPY = "Something went wrong. Try again.";

// Only a deliberate 4xx AppError is written for the user; anything else may carry internals.
export function isUserFacing(err: unknown): err is AppError {
  return err instanceof AppError && err.statusCode < 500;
}

export function userFacingMessage(err: unknown): string {
  return isUserFacing(err) ? err.message : UNEXPECTED_ERROR_COPY;
}
