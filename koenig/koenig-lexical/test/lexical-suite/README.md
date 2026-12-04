# Lexical's editing tests, run against Koenig

Koenig's own acceptance tests cover the behaviour Koenig adds on top of
Lexical: cards, markdown shortcuts and the floating toolbar. They don't cover
general editing such as typing, caret movement, deletion and paste, so a
Lexical upgrade can break those without a failing test. This suite runs
Lexical's own browser tests against Koenig's demo editor to cover that
general editing behaviour.

## How it works

- `upstream/` holds Lexical's test files for the tag in `lexical-suite.json`,
  copied unchanged by `sync.ts`. Never edit them by hand. A diff of `upstream/`
  after a sync shows how Lexical's tests changed between versions.
- `adapter/` replaces the Lexical playground's test helpers. The copied tests
  import `upstream/utils/index.mjs`, which re-exports the adapter, so they
  drive Koenig's demo editor instead of the playground. The adapter:
  - compares HTML without class names, because Koenig uses its own theme;
  - turns the playground's block-type menu into Koenig's keyboard shortcuts
    for headings, lists and quotes, and its link buttons into Koenig's link
    input, with Koenig's link search turned off to match the playground's
    plain URL input;
  - adds `keyboard.imeSetComposition`, which Lexical's tests get from a
    Playwright fork, by sending Chrome's own IME command;
  - throws `UnsupportedPlaygroundAction` for any playground action with no
    Koenig equivalent, such as alignment, font size, tables and images.
- `expectations/` lists every copied test that Koenig doesn't pass, with what
  Koenig does instead and why. Its files mirror the spec paths in `upstream/`.
  A listed test is expected to fail, so the suite stays green, and Playwright
  reports a listed test that starts passing. Tests for features Koenig doesn't
  have, and flaky tests, are skipped.

## Which tests are included

`lexical-suite.json` lists the specs about general editing: typing, selection,
navigation, deletion, history, IME composition, lists, links, formatting,
markdown shortcuts and copy and paste. Specs about playground features Koenig
doesn't have are left out: tables, images, embeds, code blocks, hashtags,
mentions, alignment, character limits and the playground's own toolbar.

## Flaky tests

Lexical 0.13.1 sometimes ignores a keyboard caret move in current Chrome,
so the next edit happens where the caret was before. Lexical 0.50.0 fixed
this. Many tests fail in some runs and pass in others because of it, in
Lexical's own playground as well as in Koenig. Every test listed as a
`lexical-bug` is marked `flaky` and skipped, and a few tests that usually pass
still fail now and then. CI's two retries absorb those. Run with
`LEXICAL_SUITE_IGNORE_EXPECTATIONS=1` to run the skipped tests too.

## Commands

Run from `koenig/koenig-lexical`.

```bash
pnpm test:lexical-suite
```

```bash
LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 pnpm test:lexical-suite
```

```bash
node test/lexical-suite/sync.ts
```

```bash
node test/lexical-suite/report.ts
```

The first runs the suite. The second runs every test as Lexical wrote it and
ignores the expectations. The third copies Lexical's tests again after you
change `lexical-suite.json`. The fourth prints every listed difference as a
markdown table.

## Adding a spec

1. Add its path, relative to Lexical's
   `packages/lexical-playground/__tests__`, to `lexical-suite.json` and run
   `sync.ts`.
2. Run it with `pnpm test:lexical-suite`. Map any playground action the adapter
   can't handle, or list the test as `harness`.
3. For each failing test, add an entry to its expectations file. Run it a few
   times (`--repeat-each=5`) first, and mark it `flaky` if it doesn't fail
   every time.
4. Make an initial check of each failure:
   - `lexical-bug`: the test also fails in Lexical's own playground at the same
     version, in the same browser. Lexical's own CI used an older Chromium, so
     run the playground with a current Chrome to compare.
   - `likely-intentional`: Koenig code deliberately changes the behaviour. Name
     the code or the Koenig test in `evidence`.
   - `likely-koenig-bug`: no Koenig code explains the difference.
   - `not-applicable`: the test is about a playground feature Koenig doesn't
     have.

   Leave `verdict` empty. The team sets it when it reviews the full list.
