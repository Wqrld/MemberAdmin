import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodSchema, z } from 'zod';

/**
 * Validation at the edge.
 *
 * The parsed value replaces the raw one, so handlers work with coerced,
 * trimmed, defaulted data and never see a stray `req.body.role = "board"` that
 * the schema does not mention. Zod strips unknown keys, which is what makes
 * mass-assignment impossible by construction.
 */
export function validateBody<S extends ZodSchema>(schema: S): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) return next(result.error);
    req.body = result.data;
    next();
  };
}

export function validateQuery<S extends ZodSchema>(schema: S): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) return next(result.error);
    // `req.query` is a getter on Express 5-style requests; assign to a shadow
    // property that handlers read through `parsedQuery`.
    (req as Request & { parsedQuery?: unknown }).parsedQuery = result.data;
    next();
  };
}

export function query<T>(req: Request): T {
  return (req as Request & { parsedQuery: T }).parsedQuery;
}

export function validateParams<S extends ZodSchema>(schema: S): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.params);
    if (!result.success) return next(result.error);
    req.params = result.data as typeof req.params;
    next();
  };
}

export type Body<S extends ZodSchema> = z.infer<S>;
