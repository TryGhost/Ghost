import assert from 'node:assert/strict';
import path from 'path';

import { globSync } from 'glob';

describe('API', function () {
  describe('Cache Invalidation', function () {
    beforeAll(async function () {
      const site = {
        adapterManager: require('../../../bootstrap/adapters').provideAdapterManager(),
      };
      await require('../../../core/server/services/posts-public').default.init(site);
      await require('../../../core/server/services/tags-public').default.init(site);
    });

    it('Controller actions explicitly declare cacheInvalidate header', async function () {
      const controllersRootPath = path.join(__dirname, '../../../core/server/api/endpoints');
      const controllerPaths = globSync('*.js', {
        cwd: controllersRootPath,
        ignore: [
          'index.js',
          'identities.js', // The identities controller can not be required directly due to requiring other parts of Ghost to have been initialised first
        ],
        absolute: true,
      });

      assert.ok(controllerPaths.length > 0, `No controllers found in ${controllersRootPath}`);

      controllerPaths.forEach((controllerPath) => {
        const controllerConfig = require(controllerPath);
        const ignoreKeys = ['docName'];

        Object.keys(controllerConfig).forEach((key) => {
          if (ignoreKeys.includes(key) || typeof controllerConfig[key] === 'function') {
            return;
          }

          assert.notEqual(
            controllerConfig[key].headers?.cacheInvalidate,
            undefined,
            `"${key}" action in controller: ${controllerPath} is missing cacheInvalidate header - This needs to be explicitly defined`,
          );
        });
      });
    });
  });
});
