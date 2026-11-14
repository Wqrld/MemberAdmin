import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { buildOpenApiDocument } from '../src/openapi/build';

// usage: tsx scripts/write-openapi.ts [output]  (default: <repo>/docs/openapi.json)
const out = resolve(process.argv[2] ?? resolve(__dirname, '../../../docs/openapi.json'));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`);
process.stdout.write(`wrote ${out}\n`);
