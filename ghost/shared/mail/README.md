# Mail

`ghost/shared/mail/` owns Ghost's configured email sender policy: which from
and reply-to addresses an email may use, and which sender addresses staff may
set. It applies DMARC alignment on hosts that manage email, the fallback sender
while a custom sending domain warms up, and the rules for verifying a new
sender or reply-to address.

It does not send email. Transactional delivery stays in
[`core/server/lib/mail/`](../../core/server/lib/mail/README.md) and bulk
delivery in the email service, and each asks this policy which addresses to
use. Generic mailbox parsing and formatting live in
`@tryghost/parse-email-address/mailbox`.

## Public interface

Import from the module's root, [`index.ts`](index.ts). The other files are its
private implementation: the `shared-modules-through-index` rule in
`pnpm lint:boundaries` rejects runtime and type imports of them from outside
the module. See the [import boundaries](../../../docs/codebase/application-layers.md#checked-rules-and-review-judgments).

```ts
// Bootstrap and other shared modules only.
import { mail } from '../shared/mail';
// In Core: boot supplies the instance, so import only its types.
import type { Mail, MailDependencies, SenderPolicy } from '../shared/mail';
```

`mail` is a [`defineModule`](../../../framework/support/README.md#module)
module:

- **`create(dependencies)`** builds one `SenderPolicy` from the dependencies,
  synchronously. It stores the getters and calls none of them.
- **`start(dependencies)`** resolves with the public interface. The module has
  no start work: the first start runs `create`, and every later start, after a
  `stop()` too, resolves with the same `SenderPolicy` and ignores its
  dependencies.

The public interface is `{ senderPolicy }`. `SenderPolicy` has:

- `getAddress(preferred, { useFallbackAddress })` and
  `getAddressFromString(from, replyTo)`, which turn the addresses an email asks
  for into the ones it is sent with. An invalid reply-to is removed and logged,
  as a warning when it matches the default sender, which may fail generic
  validation on an IP-only install, and as an error otherwise. An invalid from
  falls back to the default sender. A host that does not manage email sends
  from the address asked for. A managed host sends from it only when it is the
  default sender or on the sending domain; otherwise it sends from the default
  sender, with the address asked for as reply-to. With `useFallbackAddress`, a
  managed host sends from the configured fallback address.
- `validate(email, type)`, which says whether staff may set a sender (`from`)
  or reply-to (`replyTo`) address and whether it needs a verification email.
- `getMembersSupportAddress()`, the members support address after the policy
  applies.
- The getters `managedEmailEnabled`, `sendingDomain`, `fallbackDomain`,
  `defaultFromEmail` and `fallbackEmail`.

`getAddress` may change the `preferred` object it is given and return it.

## Construction

Bootstrap starts the module. [`startShared()`](../../bootstrap/shared.ts)
starts it with the logger bootstrap composes and getters over:

- `hostSettings:managedEmail:enabled`, `:sendingDomain`, `:fallbackDomain` and
  `:fallbackAddress` in Ghost's config;
- the settings helpers' `getDefaultEmail()` and `getMembersSupportAddress()`,
  which read `mail:from` and the settings cache;
- `@tryghost/validator`'s `isEmail()`.

The policy calls a getter each time it needs the value, so a change to
config or settings applies to the next email, and the module reads nothing
when it starts. That matters because `core/boot.js` calls `startShared()`
through `composition` in `initCore`, before settings load. Boot copies the
returned `limits` and `mail` onto `site`, the `SiteDependencies`, and
registers both with one call to `registerShared(site)` in the
[legacy registry](../../bootstrap/README.md#the-legacy-registry).

No entry point that loads models without booting Ghost registers the module:
no model reads the sender policy. `pnpm gx repl` starts it through
`startShared()` but registers only the adapter manager and, with
`registerLimits()`, the limit service.

The module receives every runtime dependency as an argument. It imports no
Ghost Core, bootstrap or domain code, and another shared module only through
that module's `index.ts`. Only bootstrap and other shared modules import it at
runtime; other code may import its types, from `index.ts` only.
`pnpm lint:boundaries` enforces this, as the
[limits README](../limits/README.md#construction) describes.

## Consumption

A `defineService` root receives the module from boot as `mail`, names it in
its `Pick` of `SiteDependencies` and passes `mail.senderPolicy` to its
components. The newsletters and member welcome emails roots do this:

```ts
export default defineService(
  'Newsletters',
  ({ limits, mail }: Pick<SiteDependencies, 'limits' | 'mail'>) => {
    // ...
    return new NewslettersService({ /* ... */ senderPolicy: mail.senderPolicy });
  },
);
```

Code that cannot take arguments yet, such as API endpoints, serializers, the
transactional mailer and legacy service wrappers, reads the policy with
`getSenderPolicy()` from
[`core/legacy-registry/mail.ts`](../../core/legacy-registry/mail.ts) when it sends,
validates or is built, never when its file loads. `lib/mail/ghost-mailer.js` does this:

```js
const { getSenderPolicy } = require('../../../legacy-registry/mail');

// Inside the function that picks the sender, not at the top of the file:
const addresses = getSenderPolicy().getAddressFromString(from, replyTo);
```

Each such file is recorded in `.dependency-cruiser-known-violations.json` under
`legacy-registry-accessors`. The list should only shrink, by code-owner review of
it. Remove a file's entry when it receives the sender policy as an argument.
See [Working in transitional code](../../../docs/codebase/direction.md#working-in-transitional-code).

## Test

Unit-test the policy with fakes, without booting Ghost.
[`sender-policy.test.ts`](../../test/unit/shared/mail/sender-policy.test.ts)
builds `SenderPolicy`, the module's implementation, directly with fake getters
and `createLoggingFake()` from `ghost/test/utils/logging-utils`; nothing outside
the module's own tests should import it. Ghost's test setup has already started
this worker's copy of the module, and `create` runs once per copy, so a test
that starts the module itself with fakes loads a fresh copy after
`vi.resetModules()`, as that file's module test does. Test a consumer by
passing it a fake policy, or the real one from `getSenderPolicy()`.

Ghost's test setup files call `startShared()` and register the result, as boot
does, so code that reads the accessor in tests gets the same instance. The
getters read Ghost's config, so a test that sets `hostSettings:managedEmail`
with `configUtils` changes the policy at once.
[`bootstrap/mail.test.ts`](../../test/unit/bootstrap/mail.test.ts) covers
those getters.

```bash
pnpm nx run ghost:test:unit test/unit/shared/mail test/unit/bootstrap test/unit/boot
```
