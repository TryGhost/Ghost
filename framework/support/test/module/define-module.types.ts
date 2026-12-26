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

export function rejectsCreateThatCanReturnAPromise(flag: boolean) {
  defineModule('Example', {
    // @ts-expect-error A union that includes a promise is still asynchronous.
    create: (_dependencies: Dependencies) => (flag ? new Api() : Promise.resolve(new Api())),
  });
  defineModule('Example', {
    // @ts-expect-error A wide hook parameter does not widen create's API to hide the promise.
    create: async (_dependencies: Dependencies) => new Api(),
    start: (_api: object) => {},
  });
  defineModule('Example', {
    // @ts-expect-error `any` may be a promise; annotate create's return type instead.
    create: (_dependencies: Dependencies): any => new Api(), // eslint-disable-line @typescript-eslint/no-explicit-any -- the case under test
  });
}

export function acceptsSynchronousApis(flag: boolean) {
  // A synchronous union is fine.
  const union: Module<Dependencies, Api | null> = defineModule('Example', {
    create: (_dependencies: Dependencies) => (flag ? new Api() : null),
  });
  // An API may hold a promise, as long as it is not one; start can await it.
  const holdsPromise = defineModule('Example', {
    create: (_dependencies: Dependencies) => ({ ready: Promise.resolve() }),
    start: async (api) => {
      await api.ready;
    },
  });
  // A hook may declare a wider parameter than create's API.
  const wideHook = defineModule('Example', {
    create: (_dependencies: Dependencies) => new Api(),
    start: (_api: object, dependencies) => dependencies.config.get('key'),
  });
  return [union, holdsPromise, wideHook];
}

export async function startTakesNothingWhenCreateTakesNothing() {
  const module = defineModule('Example', { create: () => new Api() });
  const api: Api = await module.start();
  return api;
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
