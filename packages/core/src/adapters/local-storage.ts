import { createHmac } from 'node:crypto';
import { safeEqual } from '../security/crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { loadEnv } from '../config/env';
import type { StoragePort } from '../ports';

/**
 * Where local files live. The API and the worker run with different working
 * directories (`apps/api`, `apps/worker`) but must see the same files, so by
 * default the store sits at the monorepo root (`LOCAL_STORAGE_DIR` overrides).
 */
function defaultStorageRoot(): string {
  if (process.env.LOCAL_STORAGE_DIR) return resolve(process.env.LOCAL_STORAGE_DIR);
  let dir = process.cwd();
  for (let i = 0; i < 5; i++) {
    if (existsSync(join(dir, 'package-lock.json'))) return join(dir, '.storage');
    dir = dirname(dir);
  }
  return resolve(process.cwd(), '.storage');
}

/**
 * Filesystem-backed storage for local development and single-node deployments.
 *
 * Production uses the S3-compatible adapter (any bucket the cluster can reach);
 * both satisfy `StoragePort`, so nothing above this layer changes. Signed URLs
 * are HMACs over key+expiry, verified by the API's `/files` route.
 */
export class LocalStorageAdapter implements StoragePort {
  constructor(
    private readonly root = defaultStorageRoot(),
    private readonly baseUrl = '/api/files',
    private readonly secret = loadEnv().SESSION_SECRET,
  ) {}

  private path(key: string): string {
    // Reject traversal before it reaches the filesystem.
    if (key.includes('..')) throw new Error('Invalid storage key');
    return join(this.root, key);
  }

  async put(input: { key: string; body: Buffer; contentType: string }): Promise<void> {
    const target = this.path(input.key);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, input.body);
  }

  async signedUrl(key: string, expiresInSeconds: number): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    const signature = createHmac('sha256', this.secret).update(`${key}.${expires}`).digest('hex');
    return `${this.baseUrl}/${encodeURIComponent(key)}?expires=${expires}&signature=${signature}`;
  }

  publicUrl(key: string): string {
    return `${this.baseUrl}/public/${encodeURIComponent(key)}`;
  }

  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.path(key));
  }

  verifySignature(key: string, expires: number, signature: string): boolean {
    if (expires * 1000 < Date.now()) return false;
    const expected = createHmac('sha256', this.secret).update(`${key}.${expires}`).digest('hex');
    return safeEqual(expected, signature);
  }
}
