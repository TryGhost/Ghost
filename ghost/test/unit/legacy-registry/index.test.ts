import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import ts from 'typescript';
import * as registry from '../../../core/legacy-registry';
import { getAdapterManager } from '../../../core/legacy-registry/adapter-manager';
import { getBetterAuth } from '../../../core/legacy-registry/better-auth';
import type { GhostAdapterManager } from '../../../core/site-dependencies';

const ghostRoot = path.join(__dirname, '../../..');
const registryPath = path.join(ghostRoot, 'core/legacy-registry/index.ts');

// Loads a second copy of the registry, compiled to JavaScript as the release
// build emits it beside the source, with its own module state.
function loadCompiledCopy(): typeof registry {
  const { outputText } = ts.transpileModule(readFileSync(registryPath, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const filename = path.join(path.dirname(registryPath), 'index.js');
  const copy = new Module(filename) as Module & {
    _compile(code: string, file: string): void;
  };
  copy.filename = filename;
  copy.paths = (
    Module as unknown as { _nodeModulePaths(directory: string): string[] }
  )._nodeModulePaths(path.dirname(filename));
  copy._compile(outputText, filename);
  return copy.exports as typeof registry;
}

describe('Legacy registry', function () {
  // The unit setup registers the adapter manager, as boot does.
  it('returns the registered adapter manager, and registering the same one again changes nothing', function () {
    const adapterManager = getAdapterManager();

    assert.doesNotThrow(() => registry.registerAdapterManager(adapterManager));
    assert.equal(getAdapterManager(), adapterManager);
  });

  it('throws when a different adapter manager is registered, and keeps the first', function () {
    const adapterManager = getAdapterManager();
    const other = Object.create(adapterManager) as GhostAdapterManager;

    assert.throws(() => registry.registerAdapterManager(other), {
      name: 'IncorrectUsageError',
      message:
        'A different adapterManager is already registered in this thread. Register each instance once, from boot.',
    });
    assert.equal(getAdapterManager(), adapterManager);
  });

  it('shares what is registered with a compiled copy of itself in the same thread', function () {
    const compiled = loadCompiledCopy();
    const adapterManager = getAdapterManager();

    assert.notEqual(compiled.read, registry.read, 'the compiled copy should be a separate module');
    assert.equal(compiled.read('adapterManager'), adapterManager);
    assert.doesNotThrow(() => compiled.registerAdapterManager(adapterManager));
    assert.throws(
      () => compiled.registerAdapterManager(Object.create(adapterManager)),
      /A different adapterManager is already registered/,
    );
  });

  // A fresh process, so nothing is registered yet.
  it('throws when the adapter manager is read before boot registers it, including on load by code that captures it', function () {
    const script = `
      const read = (load) => { try { load(); return 'no error'; } catch (error) { return error.name + ': ' + error.message; } };
      process.stdout.write(JSON.stringify({
        accessor: read(() => require('./core/legacy-registry/adapter-manager').getAdapterManager()),
        capture: read(() => require('./core/server/services/adapter-manager')),
      }));
    `;
    const result = spawnSync(
      process.execPath,
      ['--conditions=source', '--import=tsx', '-e', script],
      { cwd: ghostRoot, encoding: 'utf8', env: { ...process.env, NODE_ENV: 'testing' } },
    );
    assert.equal(result.status, 0, result.stderr);

    const message =
      'IncorrectUsageError: adapterManager used before boot registered it. Start Ghost through boot() in ghost/bootstrap; unit tests register it in ghost/test/utils/vitest-setup.ts.';
    assert.deepEqual(JSON.parse(result.stdout), { accessor: message, capture: message });
  });

  // The unit setup registers no Better Auth instance: only boot does, under its engine.
  it('says only boot registers Better Auth, under its engine, when it is read before then', function () {
    assert.throws(getBetterAuth, {
      name: 'IncorrectUsageError',
      message:
        'betterAuth used before boot registered it. Only boot registers it, and only under auth:engine: better-auth; the test setup and gx repl do not.',
    });
  });
});
