import type { NextFunction, Request, Response } from 'express';
import { log } from '../config/logging.js';
import { isConnectionError } from '../db/connectRetry.js';
import { describeError, isInternalError } from '../utils/errors.js';

const unavailableRetryAfterSeconds = 5;

const amountsMessage =
  'Nutrients, serving sizes and quantities must be finite and non-negative';

const checkConstraintMessages: Record<string, string> = {
  lab_markers_ref_range_check: 'ref_range_low must not exceed ref_range_high',
  lab_results_ref_range_check: 'ref_range_low must not exceed ref_range_high',
  lab_results_value_check: 'Provide value_numeric or value_text',
  immunizations_due_after_given_check:
    'next_due_on must not be before administered_on',
  gym_machines_fixed_weight_stack_check:
    'Fixed weights need the weights they come in',
  food_variants_amounts_finite_nonnegative: amountsMessage,
  food_entries_amounts_finite_nonnegative: amountsMessage,
  meal_foods_amounts_finite_nonnegative: amountsMessage,
};

// Unique indexes whose violation has a message of its own. The generic 409 text
// says only that "a resource" exists; here the person can be told which.
const uniqueViolationMessages: Record<string, string> = {
  uq_external_data_providers_global_bls:
    'The German Nutrient Database (BLS) provider already exists. Use its card to turn it on or off.',
  uq_external_data_providers_global_fineli:
    'The Finnish Food Composition Database (Fineli) provider already exists. Use its card to turn it on or off.',
  uq_external_data_providers_global_matvaretabellen:
    'The Norwegian Food Composition Table (Matvaretabellen) provider already exists. Use its card to turn it on or off.',
  uq_external_data_providers_global_cofid:
    'The UK Composition of Foods (CoFID) provider already exists. Use its card to turn it on or off.',
  uq_external_data_providers_global_frida:
    'The Danish Food Composition Database (Frida) provider already exists. Use its card to turn it on or off.',
  uq_external_data_providers_global_ausnut:
    'The Australian Food and Nutrient Database (AUSNUT) provider already exists. Use its card to turn it on or off.',
  uq_external_data_providers_global_ciqual:
    'The French Food Composition Table (Ciqual) provider already exists. Use its card to turn it on or off.',
  uq_external_data_providers_global_opennutrition:
    'The OpenNutrition provider already exists. Use its card to turn it on or off.',
};

interface ErrorFields {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  constraint?: unknown;
  type?: unknown;
  stack?: unknown;
  status?: unknown;
  statusCode?: unknown;
}

const errorHandler = (
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
) => {
  const error: ErrorFields =
    typeof err === 'object' && err !== null ? (err as ErrorFields) : {};
  // The query string can carry credentials, such as a password reset token.
  const path = req.originalUrl.split('?')[0];
  log(
    'error',
    `Error caught by centralized handler on ${req.method} ${path}: ${describeError(err)}`,
    error.stack
  );
  const explicitStatus = [error.status, error.statusCode].find(
    (status): status is number => typeof status === 'number'
  );
  // An unreachable database (restart, failover, outage) is temporary: tell
  // the client to come back instead of reporting a server fault.
  if (
    isConnectionError(err) &&
    (explicitStatus === undefined || explicitStatus >= 500)
  ) {
    res.set('Retry-After', String(unavailableRetryAfterSeconds));
    res
      .status(503)
      .json({ error: 'Service temporarily unavailable. Please try again.' });
    return;
  }
  // Default to 500 Internal Server Error
  let statusCode = explicitStatus ?? 500;
  let message =
    (typeof error.message === 'string' && error.message) ||
    'Internal Server Error';
  let code = typeof error.code === 'string' ? error.code : undefined;

  if (error.name === 'MulterError' && error.code === 'LIMIT_FILE_SIZE') {
    statusCode = 413;
    code = 'FILE_TOO_LARGE';
    message = 'Uploaded file is too large.';
  } else if (
    error.name === 'PayloadTooLargeError' ||
    error.type === 'entity.too.large' ||
    statusCode === 413
  ) {
    statusCode = 413;
    code = 'IMAGE_TOO_LARGE';
    message = 'Request payload too large. Please reduce the image size.';
  } else {
    // Handle specific error types if needed (e.g., database errors, validation errors)
    switch (error.name) {
      case 'UnauthorizedError':
        statusCode = 401;
        message = 'Unauthorized: Invalid or missing token.';
        break;
      case 'ForbiddenError':
        statusCode = 403;
        message =
          'Forbidden: You do not have permission to perform this action.';
        break;
      case 'ValidationError':
        statusCode = 400;
        break;
      default:
        if (error.code === '23505') {
          statusCode = 409;
          message =
            (typeof error.constraint === 'string' &&
              uniqueViolationMessages[error.constraint]) ||
            'Conflict: A resource with this unique identifier already exists.';
        } else if (
          error.code === '23514' &&
          typeof error.constraint === 'string' &&
          error.constraint in checkConstraintMessages
        ) {
          // A partial update can leave a lab value or reference bound in a
          // state only the database sees, such as a new bound on the wrong
          // side of the stored one; diary and sync writers store nutrients
          // without the food sanitizers.
          statusCode = 400;
          message = checkConstraintMessages[error.constraint];
        } else if (
          statusCode >= 500 &&
          process.env.NODE_ENV !== 'development' &&
          isInternalError(err)
        ) {
          // The full error is in the log line above.
          message = 'Internal Server Error';
          code = undefined;
        }
        break;
    }
  }
  res.status(statusCode).json({
    error: message,
    code,
    details: process.env.NODE_ENV === 'development' ? error.stack : undefined, // Only send stack in development
  });
};
export default errorHandler;
