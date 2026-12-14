import { idParamSchema, uploadFileSchema } from '@memberadmin/contracts';
import { deleteFile, downloadFile, uploadFile } from '@memberadmin/core';
import { Router, raw } from 'express';
import { z } from 'zod';
import { handler, requireContext } from '../http/types';
import { requireAuth } from '../middleware/auth';
import { query, validateParams, validateQuery } from '../middleware/validate';

const uploadQuerySchema = uploadFileSchema.extend({
  filename: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(150),
});

/**
 * Content types safe to render inline in the browser. Anything else (HTML, SVG,
 * XML, ...) is served as a download, so an uploaded file can never run script
 * on the association's origin. Content type is uploader-supplied, so the
 * response also forbids sniffing and sandboxes whatever is rendered.
 */
const INLINE_SAFE = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/x-icon',
  'image/vnd.microsoft.icon',
]);

function setSafeHeaders(
  res: import('express').Response,
  contentType: string,
  filename?: string,
): void {
  const inline = INLINE_SAFE.has(contentType.toLowerCase().split(';')[0]!.trim());
  // A download (filename given) keeps its type: it is never rendered.
  res.setHeader('Content-Type', inline || filename ? contentType : 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  if (!inline || filename) {
    res.setHeader(
      'Content-Disposition',
      `${inline && !filename ? 'inline' : 'attachment'}; filename="${(filename ?? 'file').replace(/["\r\n]/g, '')}"`,
    );
  }
}

const signatureQuerySchema = z.object({
  expires: z.coerce.number().int(),
  signature: z.string().min(1).max(200),
});

/**
 * Uploads are raw bytes, not JSON: metadata travels on the query string so the
 * body can be `express.raw` end to end, and never passes through the global
 * `express.json()` parser mounted on the rest of `/api`.
 */
export function fileRoutes(): Router {
  const router = Router();

  router.post(
    '/',
    requireAuth(),
    raw({ type: () => true, limit: '10mb' }),
    validateQuery(uploadQuerySchema),
    handler(async (req, res) => {
      const { ctx } = requireContext(req);
      const { purpose, isPublic, filename, contentType } =
        query<z.infer<typeof uploadQuerySchema>>(req);
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      res
        .status(201)
        .json(await uploadFile(ctx, { purpose, isPublic, filename, contentType, body }));
    }),
  );

  // Publicly readable: branding logos and sponsor banners render on the
  // unauthenticated landing page.
  router.get(
    '/public/:key',
    handler(async (req, res) => {
      const result = await downloadFile(req.ctx!, req.params.key!);
      setSafeHeaders(res, result.contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(result.body);
    }),
  );

  router.get(
    '/:key',
    validateQuery(signatureQuerySchema),
    handler(async (req, res) => {
      const { expires, signature } = query<z.infer<typeof signatureQuerySchema>>(req);
      const result = await downloadFile(req.ctx!, req.params.key!, { expires, signature });
      // Signed links are downloads: always attachment.
      setSafeHeaders(res, result.contentType, result.filename);
      res.send(result.body);
    }),
  );

  router.delete(
    '/:id',
    requireAuth(),
    validateParams(idParamSchema),
    handler(async (req, res) => {
      await deleteFile(requireContext(req).ctx, req.params.id!);
      res.status(204).end();
    }),
  );

  return router;
}
