import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildOpenApi } from '../apps/api/src/openapi';

// The spec is committed so the Worker can serve it without the generator; CI runs this and fails on a diff.
const file = join(import.meta.dirname, '../apps/api/openapi.json');
writeFileSync(file, `${JSON.stringify(buildOpenApi(), null, 2)}\n`);
console.log(`wrote ${file}`);
