# Ghost Codebase Documentation

Welcome to the Ghost codebase documentation! These docs are for anyone wanting
to work on the Ghost codebase. For self-hosting, themes, or using Ghost APIs,
see the [official Ghost documentation](https://docs.ghost.org/).

## Quick Start

With the [prerequisites](contributing/development-setup.md#prerequisites)
installed:

```bash
git clone --recurse-submodules git@github.com:TryGhost/Ghost.git
cd Ghost

pnpm bootstrap
pnpm dev
```

Ghost will be available at:

- **Main site**: [http://localhost:2368](http://localhost:2368)
- **Admin panel**: [http://localhost:2368/ghost/](http://localhost:2368/ghost/)
- **Development email**: [http://localhost:8025](http://localhost:8025)

`pnpm dev` also starts the supporting MySQL and Redis containers, plus Admin and
Portal development watchers.

For more detail, see the
[development setup guide](contributing/development-setup.md) including first-run
setup, development variants, and troubleshooting.

## Repository Structure

```text
Ghost/
├── clients/           # Admin and public frontend clients
│   ├── admin/          # React Admin
│   ├── portal/         # Member Portal
│   ├── comments-ui/    # Comments
│   └── shade/          # Admin design system
├── ghost/             # Ghost server and frontend rendering
│   ├── bootstrap/      # Puts Ghost together and starts it
│   ├── shared/         # Shared application modules bootstrap starts, such as limits
│   ├── core/server/    # APIs, models, and services
│   ├── core/frontend/  # Theme rendering and helpers
│   ├── content/        # Default themes, adapters, and local content
│   └── test/           # Server tests
├── koenig/            # Editor and content-format packages
├── packages/          # Shared libraries and adapter contracts
├── contracts/         # Data shapes shared across boundaries
├── tools/             # Repository tooling workspaces
│   ├── configs/       # Shared build, lint, test, and TypeScript config
│   ├── scripts/       # Repository automation
│   └── gx/            # Contributor CLI and code generators
├── e2e/               # Browser end-to-end tests
└── docker/            # Local development containers and services
```

pnpm links the workspaces and Nx runs their tasks in dependency order. For more
detail, see the [monorepo structure guide](codebase/monorepo-structure.md). The
[configuration guide](codebase/configuration.md) explains how Ghost Core loads
defaults, local overrides, environment variables, and secrets. The
[authentication guide](codebase/authentication.md) maps staff, integration, and
member authentication to the current codebase.

## Contributing a change

Before contributing, please read:

1. [Contributing Guide](../.github/CONTRIBUTING.md) - Guidelines for contributions
2. [Code of Conduct](../.github/CODE_OF_CONDUCT.md) - Community standards

To contribute or add translations, see
[Translating Ghost](contributing/translating-ghost.md). For more detail on
adding translatable product copy, see the
[internationalization guide](practices/internationalization.md).

## Guides

Codebase guides explain how the main systems fit together:

- [Codebase direction](codebase/direction.md)
- [Runtime architecture](codebase/runtime-architecture.md)
- [Application layers](codebase/application-layers.md)
- [Ghost Core services](../ghost/core/server/services/README.md)
- [Support](../framework/support/README.md)
- [Authentication](codebase/authentication.md)
- [Configuration](codebase/configuration.md)
- [Database structure](codebase/database.md)
- [Events](codebase/events.md)
- [Internal caching](codebase/internal-caching.md)
- [Jobs system](codebase/jobs.md)
- [Post analytics](codebase/post-analytics.md)
- [Site UUID](codebase/site-uuid.md)
- [Stripe flows](codebase/stripe-flows.md)
- [Theme compatibility](codebase/theme-compatibility.md)

Practice and contributor guides explain how to make and verify changes:

- [Code style guide](practices/code-style-guide.md)
- [API design](practices/api-design.md)
- [Database migrations](practices/database-migrations.md)
- [Dependencies](practices/dependencies.md)
- [Browser E2E testing](contributing/e2e-testing.md)
- [Codebase documentation](contributing/documentation.md)
- [Email testing](contributing/testing-email.md)
- [Error handling](practices/error-handling.md)
- [Feature flags](practices/feature-flags.md)
- [Internationalization](practices/internationalization.md)
- [Internal package migrations](contributing/internal-package-migrations.md)
- [Tooling ownership](../tools/README.md)
- [Performance testing](contributing/performance-testing.md)
- [Stripe testing](contributing/testing-stripe.md)
- [Testing Ghost updates](contributing/testing-ghost-updates.md)
- [Test data](contributing/test-data.md)
- [Testing development URLs and devices](contributing/testing-development-urls.md)

Reference guides provide tables and other information to look up while working
on Ghost:

- [Node.js compatibility](reference/node-compatibility.md)
- [TypeScript inventory](reference/typescript-inventory.md)

### Finding Issues to Work On

- [Good First Issues](https://github.com/TryGhost/Ghost/labels/good%20first%20issue) - Great for newcomers
- [Help Wanted](https://github.com/TryGhost/Ghost/labels/help%20wanted) - Issues that need attention

### Development Workflow

1. **Clone** the repository
2. **Create a branch** for your changes
3. **Make your changes** and write tests
4. **Run `pnpm check`** to ensure everything works
5. **Commit** following our commit message conventions
6. **Submit a pull request** to the `main` branch

For more detail, see the [contribution workflow](contributing/workflow.md).

### Testing

Use `pnpm check` as the default one-stop command for formatting checks, linting,
and testing. Add tests at the closest layer to the behavior you changed. Browser
end-to-end tests run separately from `pnpm check`.

For more detail, see the [testing guide](contributing/testing.md) including how
to choose a test suite, run focused tests, and use the separate browser test
lane.

### Shipping

Admin uses continuous delivery on Ghost(Pro), so every commit to `main` can ship
before the next server release. Keep Admin compatible with server versions that
are still live. Public Ghost releases include Admin and the server every
Tuesday.

For more detail, see the [shipping guide](contributing/shipping.md) including
when changes reach Ghost(Pro), self-hosted installs, npm, jsDelivr, and the
Docker Official Image.

## Additional Resources

- **[Official Documentation](https://docs.ghost.org/)** - User and developer docs
- **[Ghost Forum](https://forum.ghost.org)** - Community support and discussions
- **[API Documentation](https://docs.ghost.org/content-api/)** - Content and Admin API reference
- **[Theme Documentation](https://docs.ghost.org/themes/)** - Theme development

## Getting Help

- **Forum**: [forum.ghost.org](https://forum.ghost.org)
- **Support**: [See SUPPORT.md](../.github/SUPPORT.md)
- **Issues**: [GitHub Issues](https://github.com/TryGhost/Ghost/issues)

## License

Ghost is open source software licensed under the [MIT License](../LICENSE).
