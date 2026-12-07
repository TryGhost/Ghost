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
it.
