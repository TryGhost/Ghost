// Compile-time checks for defineModule, run by `pnpm test:types`. None of
// these functions is called.
import { defineModule } from '../../src/module/index.ts';
import type { Module } from '../../src/module/index.ts';

type Dependencies = { readonly config: { get(key: string): unknown } };
class Api {
  load(): void {}
}

export function inferredFromCreate() {
  const module = defineModule('Example', {
    create: (_dependencies: Dependencies) => new Api(),
    // start receives create's instance and dependencies without annotations.
    start: (api, dependencies) => {
      api.load();
      dependencies.config.get('key');
    },
    stop: async (api) => {
      api.load();
    },
  });
  const typed: Module<Dependencies, Api> = module;
  return typed;
}

export function rejectsAsynchronousCreate() {
  defineModule('Example', {
    // @ts-expect-error create must be synchronous.
    create: async (_dependencies: Dependencies) => new Api(),
  });
  defineModule('Example', {
    // @ts-expect-error create must not return a promise either.
    create: (_dependencies: Dependencies) => Promise.resolve(new Api()),
  });
}

export async function startRequiresTheDependencies() {
  const module = defineModule('Example', { create: (_dependencies: Dependencies) => new Api() });

  // @ts-expect-error start() needs create's dependencies.
  await module.start();
  // @ts-expect-error start() needs dependencies of create's type.
  await module.start({ config: 'not a config' });
  const api: Api = await module.start({ config: { get: () => undefined } });
  return api;
}

export function hasNoInstanceGetter(module: Module<Dependencies, Api>) {
  // @ts-expect-error The module has no instance getter; whoever starts it passes the API on.
  return module.instance ?? module.service;
}
