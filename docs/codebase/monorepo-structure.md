# Monorepo structure

Ghost is a pnpm workspace. Nx runs build, lint, test, and development tasks
across the workspace dependency graph.

## Top-level directories

| Directory        | Contains                                                                      |
| ---------------- | ----------------------------------------------------------------------------- |
| `clients/`       | Admin applications, public browser apps, and frontend libraries               |
| `ghost/`         | The Ghost server, frontend rendering, migrations, and server tests            |
| `koenig/`        | The Koenig editor and packages for storing, converting, and rendering content |
| `packages/`      | Shared libraries, schemas, translations, test data, and adapter contracts     |
| `contracts/`     | Packages that define the shape of data crossing a boundary                    |
| `framework/`     | Application-independent framework code that Ghost builds on                   |
| `tools/configs/` | Shared ESLint, TypeScript, Vite, and Vitest configuration                     |
| `e2e/`           | Playwright tests for complete Admin and public-site journeys                  |
| `docker/`        | Containers and supporting services for local development and CI               |
| `tools/gx/`      | Contributor CLI and internal code generators                                  |
| `tools/scripts/` | Repository setup, validation, build, and release tooling                      |

[`pnpm-workspace.yaml`](../../pnpm-workspace.yaml) is the source of truth for
which directories are workspaces. Read the README beside an app, package, or
service before changing it.

## Frontend applications

`clients/` contains several types of frontend project. These are Ghost's own
browser clients, separate from Ghost Apps, the installable extensions Admin
lists under Apps.

- `admin/` is the React Admin application.
- `activitypub/` is a React application included in Admin.
- `portal/`, `comments-ui/`, `signup-form/`, `sodo-search/`,
  `announcement-bar/`, and `admin-toolbar/` are public apps published to npm
  and loaded through the CDN.
- `shade/` is the current Admin design system.
- `admin-x-framework/` provides shared Admin API hooks, routing, and utilities.

The public apps build browser bundles loaded with script tags and read runtime
configuration from data attributes. Ghost Core renders these integrations
through theme helpers such as `{{ghost_head}}` and `{{comments}}`.

Admin is a single React application. See
[`clients/admin/README.md`](../../clients/admin/README.md) for how it is organized.

## Ghost Core

`ghost/` is the main `ghost` package. The most common paths are:

| Path                                                        | Contains                                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| [`ghost/bootstrap/`](../../ghost/bootstrap/README.md)       | The application composition root that puts Ghost together       |
| [`ghost/shared/`](../../ghost/shared/README.md)             | Shared modules, such as limits, which bootstrap starts          |
| [`ghost/core/support/`](../../ghost/core/support/README.md) | Legacy `defineService` helper and deprecated `moment` export    |
| `ghost/core/server/`                                        | APIs, models, services, data access, and server startup         |
| `ghost/core/frontend/`                                      | Theme rendering, helpers, middleware, and public assets         |
| `ghost/core/shared/`                                        | Configuration and code shared across server boundaries          |
| `ghost/content/`                                            | Default themes, adapters, settings, images, and runtime content |
| `ghost/test/`                                               | Unit, integration, and server E2E tests                         |

Built Admin assets are copied into `ghost/core/built/admin/` for the Ghost
release. Treat `built/`, `build/`, `dist/`, and `umd/` as generated output unless
a nearby README says otherwise.

For conventions used when adding a Ghost Core service, see the
[services README](../../ghost/core/server/services/README.md). The
[application layers guide](application-layers.md) says which layer code belongs
in, including when a capability is a shared module rather than a service.

The [authentication subsystem](../../ghost/core/server/auth/README.md) lives in
`ghost/core/server/auth/`. It keeps the existing authentication middleware,
account workflows and staff permission checks together while their longer-term
ownership is settled.

## Koenig

`koenig/` contains the Lexical editor UI and the `kg-*` packages used to store,
convert, and render Ghost content. These packages were moved into this monorepo
and are local workspace dependencies during development and CI.

The editor is bundled into Admin. Ghost Core also consumes server-side Koenig
packages for content conversion and rendering. See
[`koenig/README.md`](../../koenig/README.md) for the package map and development
commands.

## Shared packages and configuration

`packages/` contains shared libraries used by Ghost Core and the apps. Adapter
base packages define contracts for storage, scheduling, redirects, caching, and
other replaceable services.

`contracts/` contains packages that define the shape of data crossing a
boundary, such as member custom field types or the formats Ghost and installed
apps exchange. Ghost Core may import them anywhere through their public entry
points. See [`contracts/README.md`](../../contracts/README.md).

[`framework/`](../../framework/README.md) contains framework code that does not
depend on Ghost application code, with its own package rules.
[`framework/support/`](../../framework/support/README.md) is code Ghost
imports and uses directly through its `#support/*` import alias.
[`framework/foundation/`](../../framework/foundation/README.md) holds mechanisms
that construct runtime dependencies for injection, such as the logger; Ghost's
boot composes them through its `#foundation/*` import alias.
Ghost's own composition, which chooses and configures those mechanisms, lives in
[`ghost/bootstrap/`](../../ghost/bootstrap/README.md).

Read [`packages/README.md`](../../packages/README.md) before adding or
modernizing an internal package. New internal packages start from
`packages/_template/`; the template itself is excluded from the workspace.
New contracts start from `contracts/_template/` in the same way; see
[`contracts/README.md`](../../contracts/README.md#create-a-contract).

`tools/configs/` contains shared configuration packages. Workspaces depend on them by
package name instead of copying configuration into each project.
The [shared ESLint README](../../tools/configs/eslint/README.md) explains the Node and
React factories, standalone exceptions, and plugin dependency rules.

## Tooling ownership

The [tooling guide](../../tools/README.md) defines where shared configuration,
repository automation, contributor commands, Ghost build scripts and installed
Ghost tools belong. Read it before adding or moving a script. The nearby READMEs
list the current tools and execution contracts.

## Workspace dependencies

Workspace packages declare local dependencies with `workspace:` versions. pnpm
links those packages from this checkout, so development and CI do not install a
separate npm copy.

External dependency versions are managed in the catalog in
[`pnpm-workspace.yaml`](../../pnpm-workspace.yaml). Use `catalog:` in workspace
manifests rather than adding the same version in several packages.

[Knip](https://knip.dev/) checks that each workspace declares the dependencies
it uses and uses the ones it declares. Run `pnpm lint:dependencies`, which is
also part of `pnpm lint` and CI. When a dependency is used in a way Knip cannot
trace, such as a name passed as a string or a file run by path, record it in
[`knip.json`](../../knip.json) as an `entry` or `ignoreDependencies` item. Knip
also fails on `knip.json` items it no longer needs.

`pnpm knip` prints the full report, including unused files and exports. CI does
not enforce those.

## Nx tasks

Nx reads the package dependency graph and runs tasks in the required order. For
example, a build runs dependency builds before the project that consumes them.
Nx also caches declared task outputs.

Useful commands from the repository root are:

```bash
pnpm nx show projects
pnpm nx show project <project-name>
pnpm nx graph
pnpm nx run <project-name>:<target>
```

The root `pnpm build`, `pnpm lint`, and `pnpm test` commands use Nx to run the
matching targets across the monorepo.

## Source and production builds

Some TypeScript packages expose a `source` export condition alongside their
compiled output. Ghost Core's development server and tests enable this
condition, so they can load raw TypeScript from packages such as
`@tryghost/kg-default-nodes` without rebuilding after every change.

Production does not enable the `source` condition. It uses the compiled files
from `build/`, and the Ghost release contains those production files rather than
package source. Browser applications also use their normal build outputs.

Koenig's published `kg-*` packages retain separate ESM and CommonJS outputs as
part of their existing public package contract: `import` resolves from
`build/esm/` and `require` resolves from `build/cjs/`. Their package `files`
lists include `build/` but not `src/`, so the raw TypeScript used by the source
condition is never published. New internal packages use the ESM-only contract
documented in [`packages/README.md`](../../packages/README.md).

This means a source edit may work immediately in development while a production
build still needs `pnpm build`. Run the build when changing package exports,
build configuration, or code included in a release artifact.

## Related repositories

Some parts of Ghost live in separate repositories:

- [`TryGhost/gscan`](https://github.com/TryGhost/gscan) validates Ghost themes.
- [`TryGhost/Ghost-CLI`](https://github.com/TryGhost/Ghost-CLI) installs and
  manages production Ghost sites.
- [`TryGhost/Source`](https://github.com/TryGhost/Source),
  [`TryGhost/Casper`](https://github.com/TryGhost/Casper), and
  [`TryGhost/Themes`](https://github.com/TryGhost/Themes) contain official
  themes.
- [`TryGhost/framework`](https://github.com/TryGhost/framework) contains shared
  Node.js packages used by Ghost.
- [`TryGhost/SDK`](https://github.com/TryGhost/SDK) contains tools for working
  with Ghost's APIs.
