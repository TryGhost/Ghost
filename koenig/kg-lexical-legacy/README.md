# Koenig on Lexical 0.13.1

Koenig's server packages as they were published before the Lexical upgrade,
bundled into one file. Ghost renders, validates and converts content with this
copy while a site has the `lexicalUpgrade` Labs flag off, so the upgrade can be
rolled out per site and rolled back.

Delete this package, its catalog entries and the flag once the upgrade is
generally available.

## What it bundles

[`src/index.ts`](./src/index.ts) re-exports three npm aliases from the
`pnpm-workspace.yaml` catalog:

- `DEFAULT_NODES` from `@tryghost/kg-default-nodes`
- `LexicalHTMLRenderer` from `@tryghost/kg-lexical-html-renderer`
- `htmlToLexical` from `@tryghost/kg-html-to-lexical`

[`build.ts`](./build.ts) bundles them with esbuild, Lexical 0.13.1 and their
own `@tryghost/*` dependencies included, into `build/index.cjs`. Only `jsdom`
stays external.

## Why it's a bundle

The release archive points every Koenig package name at the workspace package
it packs (see `ghost/scripts/pack.mts`). Installed from npm, the published
renderer would import the workspace `kg-default-nodes`, which is on the current
Lexical, and fail. Bundled, nothing in it resolves a Koenig package name at
runtime.

In development Ghost resolves the `source` export instead, which loads
`src/index.ts` and the npm copies directly, so `pnpm dev` needs no build.

Admin's editor needs no bundle of its own: the published `koenig-lexical` is
already one file that imports only React. Admin aliases it as
`@tryghost/koenig-lexical-legacy`.
