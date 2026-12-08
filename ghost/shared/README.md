# Shared modules

`ghost/shared/` holds Ghost's shared modules: Ghost capabilities that several
product areas need and none of them owns. Bootstrap starts each one and hands
its public interface to the code that uses it.

| Module                       | Provides                    |
| ---------------------------- | --------------------------- |
| [`limits`](limits/README.md) | Ghost's limits policy       |
| [`mail`](mail/README.md)     | Ghost's email sender policy |

The [application layers guide](../../docs/codebase/application-layers.md#shared-modules)
says what belongs here, how a shared module is shaped and which rules apply to
it. This README does not repeat those rules: it says how to add a module and
how code uses one, pointing at limits and mail for each step.

## Add a shared module

First decide that the capability is a shared module, with the questions under
[deciding where code goes](../../docs/codebase/application-layers.md#deciding-where-code-goes).
Then, in order:

1. **Write its root.** Create `ghost/shared/<name>/index.ts`. It exports one
   module, `export const <name> = defineModule(...)`, with `defineModule`
   imported from `#support/module`, and only types besides. Limits and mail
   name the export after their folder; `ghost/shared-module-shape` does not check the name. Put
   the implementation in other files in the folder, and export from `index.ts` the
   types other code needs. See [`limits/index.ts`](limits/index.ts) and
   [`mail/index.ts`](mail/index.ts), and the
   [`defineModule` contract](../../framework/support/README.md#module) for
   `create`, `start` and `stop`.
2. **Type its dependencies.** Declare one type for everything `start()`
   receives, such as config, the database, the logger or getters, and export it
   from `index.ts`. Limits declares `LimitsDependencies` in
   [`load-host-limits.ts`](limits/load-host-limits.ts); mail exports
   `SenderPolicyDependencies` from
   [`sender-policy.ts`](mail/sender-policy.ts) as `MailDependencies`. Both
   type the logger as `Logger` from `#foundation/logging`, a type-only import.
   A module whose `create` takes no dependencies but whose `start` needs some,
   as limits does, passes both type arguments to `defineModule`.
3. **Add it to the site dependencies.** In
   [`core/site-dependencies.ts`](../core/site-dependencies.ts), add a
   `readonly <name>` key to `SiteDependencies`, typed with the module's public
   interface imported type-only from `../shared/<name>`, and add the key to
   `SharedDependencies`. Limits adds `limits: LimitService` and mail adds
   `mail: Mail`.
4. **Start it in bootstrap.** In
   [`startShared()`](../bootstrap/shared.ts), add the module to the object kept
   in the `globalThis` slot, start it after any module it depends on, and add
   its public interface to the object `startShared()` returns. Build its
   dependencies there: limits gets config, the database and `provideLogger()`;
   mail gets getters from `mailDependencies()`. `core/boot.js` copies what
   `startShared()` returns onto `site` with `Object.assign`, so boot needs no
   change for a root to receive the module. Add the module to the comment
   above that call, which names the modules the shared phase starts.
5. **Test it.** Unit-test the module with fakes, in
   `ghost/test/unit/shared/<name>/`, as
   [`limits.test.ts`](../test/unit/shared/limits/limits.test.ts) and
   [`sender-policy.test.ts`](../test/unit/shared/mail/sender-policy.test.ts)
   do. Test the dependencies bootstrap builds for it in
   `ghost/test/unit/bootstrap/<name>.test.ts`, as
   [`mail.test.ts`](../test/unit/bootstrap/mail.test.ts) does.
6. **Check the release.** Add `shared/<name>/index.js` to `requiredFiles` in
   [`ghost/scripts/pack.mts`](../scripts/pack.mts), beside
   `shared/limits/index.js` and `shared/mail/index.js`. `ghost/package.json`
   already ships `shared/` and `ghost/tsconfig.json` already compiles it.
7. **Update the service generator's test.** `SiteDependencies` now imports the
   module's type, and the `gx` service generator's test type-checks a copy of
   `site-dependencies.ts`. Add each of the module's files to the list copied beside
   `ghost/core/site-dependencies.ts` in
   [`tools/gx/test/create-service.test.ts`](../../tools/gx/test/create-service.test.ts),
   and `{workspaceRoot}/ghost/shared/<name>/**/*` to the `serviceGenerator`
   inputs in [`tools/gx/package.json`](../../tools/gx/package.json). When the
   module imports a workspace package that must be built first, add it to the
   projects that the `test:unit` target there builds: mail added
   `@tryghost/parse-email-address`, as limits had `@tryghost/limit-service`.
   Run `pnpm nx run @internal/gx:test` to check.
8. **Document it.** Write `ghost/shared/<name>/README.md` with the sections the
   [limits](limits/README.md) and [mail](mail/README.md) READMEs have: public
   interface, construction, consumption and test. Add a row for it to the table
   above. In the [bootstrap guide](../bootstrap/README.md#shared-modules), add
   it to the modules `startShared()` starts, to the object it resolves with
   and to what boot copies onto `site`.
9. **Record its owner.** When its owner is not the owner of `/ghost/shared/`,
   add a `/ghost/shared/<name>/` entry below that one in
   [`.github/CODEOWNERS`](../../.github/CODEOWNERS).

Code that cannot take arguments, such as a model, needs two more steps before
it can read the module; see
[through a composition accessor](#legacy-through-a-composition-accessor).

Check the module with the commands below, then start Ghost with `pnpm dev:up`
and use what the module provides. `pnpm lint:docs` reads only files git
tracks, so `git add` the new README first.

```bash
pnpm lint:boundaries
pnpm lint:oxlint
pnpm format:check
pnpm lint:docs
pnpm nx run ghost:test:types
pnpm nx run ghost:test:unit test/unit/shared test/unit/bootstrap test/unit/boot
pnpm nx run @internal/gx:test
```

## Use a shared module

Code gets a module's public interface in one of two ways. New code uses the
first.

### Standard: from the site dependencies

A [`defineService`](../core/server/services/README.md#what-boot-hands-a-root)
root names the module in the `Pick` of `SiteDependencies` its `create` takes,
and hands its components the values they use. Boot must pass the root `site`:
`await <root>.init(site)` in `core/boot.js`. A root's unit tests that call
`init()` with their own dependencies must pass the new key too; run them, since
the commands above do not. The
[newsletters root](../core/server/services/newsletters/index.ts) takes
`limits` and `mail`:

```ts
export default defineService(
  'Newsletters',
  ({ limits, mail }: Pick<SiteDependencies, 'limits' | 'mail'>) => {
    // ...
    return new NewslettersService({ /* ... */ limitService: limits, senderPolicy: mail.senderPolicy });
  },
);
```

### Legacy: through a composition accessor

Code that cannot take arguments yet, such as models, API endpoints, serializers,
middleware and legacy service wrappers, reads the module through the
[composition bridge](../bootstrap/README.md#the-composition-bridge). The first
time a module has such a reader:

1. **Register it.** In [`core/composition/index.ts`](../core/composition/index.ts),
   add the key to the `Pick` in `Registered`, and register the module in
   `registerShared()`, beside `limits` and `mail`, naming it in that
   function's comment. Boot calls `registerShared(site)` right after
   `startShared()` in `initCore`, and the `beforeAll` hook of both test
   setups, [`vitest-setup.ts`](../test/utils/vitest-setup.ts) and
   [`vitest-setup-db.ts`](../test/utils/vitest-setup-db.ts), passes it what
   `startShared()` returned, so none of them changes. `tools/gx/repl.ts` and
   `ghost/MigratorConfig.mts` do not call `registerShared()`. Register the
   module there only when the models they load read it: add a function that
   registers it alone, as `registerLimits()` does for `gx repl`, call it there,
   and name it in the file's opening comment. For `repl.ts`, also add the module
   to `startShared` and the new function to the fake composition in
   [`tools/gx/test/interactive.test.ts`](../../tools/gx/test/interactive.test.ts),
   which runs the real `repl.ts` against them.
2. **Add an accessor.** Write `core/composition/<name>.ts`, which reads the
   registered instance with `read()`, as
   [`limits.ts`](../core/composition/limits.ts) exports `getLimitService()` and
   [`mail.ts`](../core/composition/mail.ts) exports `getSenderPolicy()`.

Each reader calls the accessor when it uses the module, never when its file
loads, and is recorded in
[`.dependency-cruiser-known-violations.json`](../../.dependency-cruiser-known-violations.json)
with an entry such as:

```json
{
  "rule": "composition-accessors",
  "from": "ghost/core/server/lib/mail/ghost-mailer.js",
  "to": "ghost/core/composition/mail.ts"
}
```

`pnpm lint:boundaries` prints `error composition-accessors: <from> → <to>`
for a reader with no entry. A reader inside a service under
`core/server/services/` is also reported under `service-dependencies`, and
needs an entry for that rule too, as `email-service-wrapper.js` and
`settings-service.js` have, unless its service is marked
`dependencyChecks: deferred` in
[`legacy-service-inventory.yaml`](../core/server/services/legacy-service-inventory.yaml).
Boundary lint rejects that entry for a deferred service, so `members/api.js`
has only its `composition-accessors` entry. The file's code owners review each new entry.

### Moving existing callers onto a module

When a capability moves into a shared module, each existing caller takes the
first way it can. Mail's callers show both:

| Caller                                                          | How it gets the sender policy                |
| --------------------------------------------------------------- | -------------------------------------------- |
| `services/newsletters/index.ts`                                 | Site dependencies                            |
| `services/member-welcome-emails/index.ts`                       | Site dependencies; boot calls `init(site)`   |
| `api/endpoints/automated-emails.js`                             | Accessor                                     |
| `api/endpoints/automated-email-design.js`                       | Accessor                                     |
| `api/endpoints/utils/serializers/output/mappers/newsletters.js` | Accessor                                     |
| `lib/mail/ghost-mailer.js`                                      | Accessor, when it sends                      |
| `services/email-service/email-service-wrapper.js`               | Accessor, when the email service is built    |
| `services/members/api.js`                                       | Accessor, when the members API is built      |
| `services/settings/settings-service.js`                         | Accessor, when a sender address is validated |

Components below a root or wrapper take the policy as an argument, such as
`senderPolicy`, whichever way their root got it. Remove a caller's entry from
the known violations when it receives the module as an argument; the list
should only shrink.

## Standard and legacy paths

| Path                                                                       | Status                                               |
| -------------------------------------------------------------------------- | ---------------------------------------------------- |
| A `defineService` root takes the module from `site`                        | Standard. New code uses it                           |
| A composition accessor in `core/composition/`                              | Legacy. Only for code that cannot take arguments yet |
| Importing the module at runtime outside bootstrap and other shared modules | Rejected by `pnpm lint:boundaries`                   |
| Building the capability from its library in place                          | Not allowed; review rejects it                       |

New code takes the module from the site dependencies, and a `defineService`
root never imports an accessor. The accessors and the bridge stay until the
legacy code that reads them is moved. Existing services keep working as they
are: nothing here asks anyone to migrate one.
