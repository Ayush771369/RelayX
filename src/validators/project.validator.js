import { z } from 'zod';

/**
 * Create project request schema
 */
export const createProjectSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(1, 'Project name is required')
      .max(100, 'Project name must be at most 100 characters')
      .trim()
      .refine(val => val.length > 0, 'Project name cannot be empty or whitespace'),
  }),
});