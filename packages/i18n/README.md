# i18n

i18n translations for Ghost

## Develop

This is a monorepo package.

For a fresh clone or worktree, follow the setup instructions from the repository
root:

```bash
corepack enable pnpm
pnpm bootstrap
```

After setup, run package commands from `packages/i18n` or with
`pnpm --filter @tryghost/i18n <command>`.

## Translate

`pnpm translate` extracts translation keys with
[i18next-cli](https://github.com/i18next/i18next-cli) into `locales/` and syncs
`locales/context.json`. `i18next.config.js` lists the sources each namespace
scans. `extract.js` runs the extractor and, through `merge-catalog.ts`, keeps
the same existing plural and context keys i18next-parser kept. Run it through
`pnpm translate` rather than `i18next-cli extract`, which keeps a different
set. See the
[internationalization guide](../../docs/practices/internationalization.md).

## Test

- `pnpm lint` run just eslint
- `pnpm test` run lint and tests
