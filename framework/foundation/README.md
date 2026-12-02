# Foundation

Foundation is the home for framework mechanisms that construct runtime
dependencies for injection. It has no package or code yet.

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
