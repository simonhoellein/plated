// Empties dist/ before a build, so packages of older versions do not pile up there.
// Runs as the pre-script of every npm run dist* (package.json).
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
await fs.rm(dist, { recursive: true, force: true });
