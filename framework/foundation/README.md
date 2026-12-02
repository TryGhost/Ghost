# @tryghost/foundation

Foundation holds framework mechanisms that construct runtime dependencies for
injection. It does not depend on Ghost application code.

This is a framework workspace package. See the
[framework package rules](../README.md#package-rules) for its standing
architecture and maintenance rules.

## The rule

- **Foundation constructs; the application composes.** A Foundation mechanism
  knows how to build a kind of runtime dependency, such as a logger, from the
  options it is given. It does not decide which ones a site uses or how they
  are configured. Application composition, today Ghost's boot and service
  roots, selects the mechanisms, configures them and injects the results into
  the code that uses them.
- **Code receives what Foundation builds; it does not reach for it.** Product
  code and Support get constructed dependencies passed in. They do not import a
  configured instance from Foundation.
- **Support does not depend on Foundation.** Code that application code can
  import and use directly belongs in [Support](../support/README.md).
  Foundation may use Support.
- **Framework code does not depend on Ghost.** Foundation, like Support, must
  not import from `ghost/`, `clients/` or Ghost's `#` import aliases.

Existing Ghost services and boot remain the supported path for product code.
Add a mechanism here only when a concrete consumer needs it, not in advance.

## Use

Ghost's application composition imports Foundation by category through its
`#foundation/*` subpath import, using named exports:

```js
const { provideLogger } = require('#foundation/logging');
```

`#foundation/*` is the only supported way for Ghost code to use Foundation; do
not import `@tryghost/foundation` by name. `ghost/package.json` maps the alias
to this package.

| Category  | Exports                                                           |
| --------- | ----------------------------------------------------------------- |
| `logging` | `provideLogger()`, `getLogger()`; types `Logger`, `LoggerOptions` |

### Logging

Built on the side-effect-free `@tryghost/logging/factory` entry point.

- `provideLogger(options)` returns this thread's logger. The first call builds
  one from `options` and registers it as the instance
  `require('@tryghost/logging')` returns, so code that still loads the logger
  directly shares it. A later call in the same thread returns that logger and
  ignores its `options`, so Ghost can boot more than once in one process, as
  the tests do.
- If the thread already has a logger that `provideLogger` did not build,
  because something loaded `@tryghost/logging` first, it throws an
  `IncorrectUsageError` and leaves that logger in place. That logger was not
  built from `options`, and a second one would open a second writer on the
  same log files. Provide the logger before anything loads
  `@tryghost/logging`; Ghost's test setup files do this too.
- Each thread has its own logger. Off the main thread, `provideLogger` uses the
  `parent` transport, as the legacy entry point does.
- `getLogger()` returns the provided logger for composition code to inject. It
  builds nothing and throws if no logger has been provided.

Ghost provides the logger in step 0 of `ghost/core/boot.js`, with the options
from `ghost/loggingrc.js`. The export requests service root injects
`getLogger()` into its service.

## Develop

This is a workspace package in the Ghost monorepo. From the package directory:

```bash
pnpm build   # compile to build/ with tsc (ESM)
pnpm test    # type-check + unit tests
pnpm lint    # lint source and tests
```
