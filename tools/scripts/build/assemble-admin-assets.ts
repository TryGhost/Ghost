import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleAdminAssets } from './admin-assets.ts';

// Node can run TypeScript directly on the supported Node line.
assembleAdminAssets(resolve(fileURLToPath(new URL('../../..', import.meta.url))));
