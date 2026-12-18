import { ZodError } from 'zod';
import { AppError } from '../utils/appError.js';

/**
 * Validation middleware factory
 * @param {Object} schema - Zod schema object with body, query, params properties
 * @returns {Function} Express middleware
 */
export function validate(schema) {
  return (req, res, next) => {
    try {
      // Validate body
      if (schema.body) {
        req.body = schema.body.parse(req.body);
      }

      // Validate query
      if (schema.query) {
        req.query = schema.query.parse(req.query);
      }

      // Validate params
      if (schema.params) {
        req.params = schema.params.parse(req.params);
      }

      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const messages = error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('; ');
        return next(new AppError(messages, 400, 'VALIDATION_ERROR'));
      }
      next(error);
    }
  };
}