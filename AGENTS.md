# AGENTS.md

This codebase is yours: what it's for and how it's built are your call, and you'll
keep building on it.

Human-readable setup,
workflow, architecture, and practice guidance lives in the
[codebase documentation](docs/README.md) and nearby package READMEs.

Start with:

- [Development setup](docs/contributing/development-setup.md)
- [Contribution workflow](docs/contributing/workflow.md)
- [Codebase direction](docs/codebase/direction.md)
- [Monorepo structure](docs/codebase/monorepo-structure.md)
- [Writing codebase documentation](docs/contributing/documentation.md)
- [Testing](docs/contributing/testing.md)
- [Shipping](docs/contributing/shipping.md)

## Required workflow

- Before writing or reviewing TS/JS, read the
  [code style guide](docs/practices/code-style-guide.md).
- Always use `pnpm`, never npm or Yarn. External dependency versions belong in
  the catalogs in `pnpm-workspace.yaml`; workspace dependencies use
  `workspace:` versions.
- Run `pnpm bootstrap` before other commands in a fresh checkout or worktree.
- Run Ghost in the background with `pnpm dev:up`, `pnpm dev:status` and
  `pnpm dev:down`, and give the user the URL they print as a markdown link.
  Don't background `pnpm dev`: killing its pid leaves Ghost and the dev
  servers running. Before you finish, stop a stack you started only to check
  your own work with `pnpm dev:down`; leave running one the user asked for.
  Subagents always stop theirs, which otherwise run until the parent session
  exits.
- Use `pnpm check` as the default full validation command. Browser E2E tests
  run separately; follow the testing guide.
- Run type checks and focused tests through Nx, such as
  `pnpm nx run ghost:test:types`, so workspace packages' `build/` is current.
  See [Run focused tests](docs/contributing/testing.md#run-focused-tests).
- Read the nearest `AGENTS.md` and README before changing a package
  or subsystem. More specific guidance overrides this file.
- When committing, load and follow `.agents/skills/commit/SKILL.md`.
- A draft pull request is never verified. Report a pull request as verified
  only when it meets
  [Get the pull request verified](docs/contributing/workflow.md#get-the-pull-request-verified).

## Repository skills

Repository skills live under `.agents/skills/`. When adding one, also add the
matching `.claude/skills/<name>` symlink to
`../../.agents/skills/<name>`. Run `pnpm lint:agent-skills` to verify discovery.

Use the relevant repository skill before adding an Admin API endpoint, database
migration, private feature flag, Shade component, internal package, or Core
service.

## Task routing and important warnings

- **Admin UI:** read [`clients/admin/README.md`](clients/admin/README.md) and
  [`clients/shade/AGENTS.md`](clients/shade/AGENTS.md). Build new features in React,
  use `admin-x-framework` for APIs, and use Shade for UI. Admin and Core deploy
  independently, so feature-detect backend support and test the older-backend
  case.
  - Shade docs: in this repo, `https://shade.ghost.org/docs/<page>.md` is the
    source `clients/shade/src/docs/<page>.mdx`, and `docs/components/<path>.md`
    is `clients/shade/src/components/<path>.mdx`. Read those files directly.
- **Embedded Admin CSS:** do not import `@tryghost/shade/styles.css` from an
  embedded app. Admin owns the single Tailwind and Shade CSS lane.
- **Translations:** follow the
  [internationalization guide](docs/practices/internationalization.md). Run the
  extraction command after changing `t()` calls and never split one sentence
  across translation calls.
- **Public site and themes:** never pass services or server state through
  `app.set()` or `app.locals`; Express exposes both to theme templates. See
  [Public site and themes](docs/codebase/runtime-architecture.md#public-site-and-themes).
- **Public apps:** read the app's README and the
  [shipping guide](docs/contributing/shipping.md). Their release and CSS lanes
  differ from Admin.
- **Framework and bootstrap:** before changing `framework/` or
  `ghost/bootstrap/`, read [`framework/README.md`](framework/README.md),
  [`ghost/bootstrap/README.md`](ghost/bootstrap/README.md) and the
  [application layers guide](docs/codebase/application-layers.md).
- **Ghost Core:** use the [server map](docs/codebase/monorepo-structure.md#ghost-core)
  and read the [services guide](ghost/core/server/services/README.md) before
  adding or relocating a service root; apply its placement rules rather than
  inferring ownership from existing directory names. Use
  [add-service](.agents/skills/add-service/SKILL.md) for a new service and
  [migrate-service](.agents/skills/migrate-service/SKILL.md) to adopt `defineService`
  in an existing service. New standalone services use TypeScript; keep CommonJS
  only at existing `require()` boundaries. Boot owns service initialization;
  do not initialize on the first request.
  A Ghost-specific capability that several product areas need and none owns
  may be a shared module, not a service: decide with the
  [application layers guide](docs/codebase/application-layers.md).
  Before writing a record's relations or link tables outside `Model.edit`,
  read [row locking](docs/codebase/database.md#row-locking).
  Two Ghost processes can start together for one site and share its database:
  startup work (a `boot.js` step, a root's `create` or `start`, a legacy
  `init()`, a recurring job) that writes, calls an external service, sends or
  schedules must be correct when both run it at once. See
  [startup work](ghost/core/server/services/README.md#startup-work-and-boot-order).
  Before adding an import, check the
  [dependency rules](docs/practices/dependencies.md).
- **Shared modules:** follow [`ghost/shared/README.md`](ghost/shared/README.md)
  to add a module in `ghost/shared/` or move code onto one.
- **Background jobs:** read the [jobs guide](docs/codebase/jobs.md) before
  adding a job.
- **Repository tooling:** read the [tooling ownership guide](tools/README.md)
  and the owning folder README before adding or relocating scripts.
- **ESLint:** use the shared factories and dependency rules in the
  [ESLint configuration README](tools/configs/eslint/README.md). A hand-written config
  must declare every plugin it imports locally.
- **Analytics:** start with `pnpm dev:analytics` and follow the nearby Tinybird
  READMEs under `ghost/core/server/data/tinybird/`.

Keep shared facts in human documentation. This file should contain only routing,
agent execution constraints, and high-value warnings that prevent recurring
mistakes.
