import type { CreateRule } from '@oxlint/plugins';

import { statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const moduleFile = /^(ghost\/shared\/[^/]+)\//;

/**
 * Requires every shared module folder, `ghost/shared/<name>/`, to have the
 * `index.ts` that `ghost/shared-module-shape` checks. Without it the module
 * would escape that rule. Runs on each file in the folder and reports the files
 * of a folder that has none.
 */
export const sharedModuleEntry: CreateRule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Require an index.ts in every shared module folder',
    },
    schema: [],
    messages: {
      missing:
        '{{module}}/ has no index.ts. A shared module exports its defineModule module from {{module}}/index.ts.',
    },
  },
  create(context) {
    const filename = path.relative(root, context.filename).split(path.sep).join('/');
    const module = moduleFile.exec(filename)?.[1];
    // A directory named index.ts is not an entry file.
    if (
      !module ||
      statSync(path.join(root, module, 'index.ts'), { throwIfNoEntry: false })?.isFile()
    ) {
      return {};
    }
    return {
      Program(node) {
        context.report({ node, messageId: 'missing', data: { module } });
      },
    };
  },
};
