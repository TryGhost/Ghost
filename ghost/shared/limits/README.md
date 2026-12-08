# Limits

`ghost/shared/limits/` owns Ghost's limits policy: which host limits apply, the
subscription period that periodic limits count from, and which link a limit
error points to. It configures one
[`@tryghost/limit-service`](../../../packages/limit-service/README.md)
instance, the generic library Admin also uses, and every consumer in Ghost
checks limits with that instance.

## Public interface

Import from the module's root, [`index.ts`](index.ts). The other files are its
private implementation: the `shared-modules-through-index` rule in
`pnpm lint:boundaries` rejects runtime and type imports of them from outside
the module. See the [import boundaries](../../../docs/codebase/application-layers.md#checked-rules-and-review-judgments).

```ts
// Bootstrap and other shared modules only.
import { limits } from '../shared/limits';
// In Core: boot supplies the instance, so import only its types.
import type { LimitService, LimitsDependencies } from '../shared/limits';
```

`limits` is a [`defineModule`](../../../framework/support/README.md#module)
module:

- **`create`** builds one `LimitService`, synchronously. It reads no config and
  does not touch the database.
- **`start({ config, db, logging })`** loads the host's limits into that
  service and resolves with it. It reads `hostSettings:limits`,
  `hostSettings:subscription` and the billing settings from `config`. Only when
  `hostSettings:subscription` is truthy does it pass a subscription, starting at
  `hostSettings:subscription:start`, with an interval of a month; without one, a
  periodic limit is rejected as an `IncorrectUsageError`, so a host that sets
  periodic limits must configure a subscription. The help link is
  `hostSettings:billing:url` only when `hostSettings:billing:enabled` is exactly
  `true` and the URL is a non-empty string; otherwise it is
  `https://ghost.org/help/`. The limit service's `parseHostLimits` reads
  `hostSettings:limits` without changing which limits apply, and each value
  outside the configuration it accepts is logged with `logging.warn` and the
  message `Host limit configuration outside the accepted rules`, with the
  problem in `hostLimitConfig`. Its `question`, where it has one, is the number
  of the production question it answers in the proposal comment on
  [PLA-703](https://linear.app/ghost/issue/PLA-703/make-limit-service-declare-and-validate-the-host-configuration-it). An `IncorrectUsageError` from the limit service is
  logged with `logging.warn`, so a misconfigured host still boots, followed by a
  `limits-not-loaded` report naming the limits that were not loaded. Loading stops
  at the limit that failed: the limits configured before it stay active, and
  it and the limits after it are not loaded. Any other error rejects the start.
- **`stop()`** then **`start()`** loads the limits again into the same service,
  reading the config again.

The public interface is the `LimitService`. Consumers call its methods, such as
`isLimited()`, `checkWouldGoOverLimit()` and `errorIfWouldGoOverLimit()`.

## Construction

Bootstrap starts the module. [`startShared()`](../../bootstrap/shared.ts)
starts it with Ghost's config, database and the logger bootstrap composes, and
returns `{ limits, mail }`, where `limits` is the started `LimitService`.
`core/boot.js` calls `startShared()` through `composition` in `initCore`,
before settings, which calculate from the limits. It copies the returned
`limits` and `mail` onto `site`, the `SiteDependencies`, and registers both
with one call to `registerShared(site)` in the
[legacy registry](../../bootstrap/README.md#the-legacy-registry).

Each boot calls `startShared()` again, which stops and restarts the module, so
it reads config again and every boot gets the same `LimitService`.

Entry points that load the models without booting Ghost register the limits
only when the models they load can check one. `pnpm gx repl` does, because a
model method called there, such as `User.permissible`, checks the staff limit:
it calls `startShared()` and registers the limit service alone with
`registerLimits()`, so the REPL enforces the host's limits from config.
`ghost/MigratorConfig.mts` does not:
`knex-migrator init` loads the models to add its fixtures, but it adds them
through `Model.add`, which checks no limit, and no migration calls a model
method that checks one. Register the limits there if a migration or fixture
ever reaches a limit check.

The module receives every runtime dependency as an argument. It imports no
Ghost Core, bootstrap or domain code, and another shared module only through
that module's `index.ts`. Only bootstrap and other shared modules import it at
runtime; other code may import its types, from `index.ts` only.
`pnpm lint:boundaries` enforces this with the
`shared-modules-receive-dependencies`, `shared-modules-started-by-bootstrap`
and `shared-modules-through-index` rules, in `ghost/core`, `ghost/bootstrap`,
`ghost/shared` and `ghost/bin`. Ghost's tests and tooling such as `tools/gx`
are not scanned.

## Consumption

A `defineService` root receives the limit service from boot as `limits`, and
names it in its `Pick` of `SiteDependencies`. The invites and newsletters roots
do this:

```ts
export default defineService('Invites', ({ limits }: Pick<SiteDependencies, 'limits'>) => {
  // ...
  return new Invites({
    // ...
    invitationLimiter: new InvitationLimiter({ limitService: limits /* , ... */ }),
  });
});
```

Code that cannot take arguments yet, such as models, API validators and
middleware, reads it with `getLimitService()` from
[`core/legacy-registry/limits.ts`](../../core/legacy-registry/limits.ts) when it checks a
limit, never when its file loads. `models/user.js` does this:

```js
const { getLimitService } = require('../../legacy-registry/limits');

// Inside the method that checks the limit, not at the top of the file:
await getLimitService().errorIfWouldGoOverLimit('staff');
```

Each such file is recorded in `.dependency-cruiser-known-violations.json` under
`legacy-registry-accessors`. The check compares against that file, so the list
should only shrink, by code-owner review of it. Remove a file's entry when it
receives the limit service as an argument. See [Working in transitional code](../../../docs/codebase/direction.md#working-in-transitional-code).

## Test

Unit-test the policy with fakes, without booting Ghost: start the module with
a config object that has a `get(key)` method, any `db`, and
`createLoggingFake()` from `ghost/test/utils/logging-utils`. Ghost's test setup
has already started it, and `start()` on a started module ignores new
dependencies, so `await limits.stop()` before you start it with fakes. The module's own
tests, in [`limits.test.ts`](../../test/unit/shared/limits/limits.test.ts), also
call `loadHostLimits()`, its implementation, directly; nothing else should. Test
a consumer by passing it a fake limit service, as the invites root test does.

Ghost's test setup files call `startShared()` and register the result, as boot
does, so code that reads the accessor in tests gets the same instance. A test
that changes host config reloads the limits with `reloadHostLimits()` from
`ghost/test/utils/host-limits-utils`.

```bash
pnpm nx run ghost:test:unit test/unit/shared/limits test/unit/bootstrap test/unit/boot
```
