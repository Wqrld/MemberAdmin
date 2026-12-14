// Bundles an app (apps/api or apps/worker) into one dist/index.js for the production image.
// The workspace packages (@memberadmin/*) are TypeScript source, so they are compiled into the
// bundle; every other bare import (express, prisma client, bullmq, ...) stays external and is
// resolved from node_modules at run time. Type checking is a separate step (`npx tsc --noEmit`).
//   node scripts/bundle.mjs apps/api
import { build } from 'esbuild';
import { resolve } from 'node:path';

const app = resolve(process.argv[2] ?? '.');
await build({
  absWorkingDir: app,
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  tsconfig: 'tsconfig.json',
  logLevel: 'info',
  plugins: [
    {
      name: 'external-node-modules',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => {
          if (args.path.startsWith('@memberadmin/') || args.path.startsWith('node:'))
            return undefined;
          return { path: args.path, external: true };
        });
      },
    },
  ],
});
