# Lexical upgrade notes

Notes for the final upgrade document, one section per version step. Each
section says what changed in Koenig and Ghost and why, which tests changed,
and what is still open.

## 0.13.1 → 0.14.5

Lexical 0.14 has two changes that reach Koenig: an ESM build with
`development` and `production` export conditions, and a `textFormat` field on
paragraphs. The only API removal, `TableNode.canExtractContents`, isn't used
by Koenig.

### ESM build and export conditions

Lexical 0.13 shipped only CommonJS and picked its development or production
build from `NODE_ENV`. Lexical 0.14 adds `.mjs` files and `development`,
`production` and `node` export conditions
([facebook/lexical#5618](https://github.com/facebook/lexical/pull/5618),
[#5737](https://github.com/facebook/lexical/pull/5737),
[#5858](https://github.com/facebook/lexical/pull/5858)). Two things follow.

- **One process can now load two copies of Lexical.** A `require()` gets the
  CommonJS build and an `import` gets the ESM build, and the two don't share
  editor state. Four koenig-lexical unit tests used
  `require('@lexical/headless')` while the source they test uses `import`, so
  nodes were created against one copy and the active editor lived in the other
  ("Unable to find an active editor"). The tests now use `import`.
- **Tests run Lexical's development build.** Vite and Vitest resolve the
  `development` condition outside production builds, so the demo, the
  Playwright suites and every Vitest run now load `Lexical.dev`, where 0.13's
  `NODE_ENV=test` gave them the production build. The development build has
  extra invariants and warnings, which surfaced the following:
  - kg-default-nodes' `generateDecoratorNode` tests constructed node classes no
    editor had registered. Lexical's development build throws for that. Each
    test now registers its generated class with its own headless editor.
  - A SignupNode test created a PaywallNode by mistake. It now creates a
    SignupNode.
  - `createCommand()` returns `{type}` in the development build and `{}` in the
    production build. The card-menu test compared against `{}` and now compares
    against `INSERT_SNIPPET_COMMAND` itself.
  - Lexical warns, once per class whenever an editor is created, about node
    classes that inherit `getType`, `clone`, `importJSON`, `exportJSON` or
    `decorate` rather than declaring their own. Every Koenig card node inherits
    them from `generateDecoratorNode`, so creating an editor logs about 100
    warnings. 0.13.1 had the same check, so Ghost under
    `NODE_ENV=development` already logged them. Ghost's unit-test console guard
    failed 22 tests on them, so the guard now ignores exactly these messages
    (`ghost/test/utils/vitest-setup.ts`).

Production builds are unaffected. Vite's library and app builds resolve the
`production` condition, and Ghost core loads the CommonJS build, which still
chooses by `NODE_ENV`.

### Paragraph `textFormat`

Paragraphs now store `textFormat`, the text format to use for the next text
typed into them, so that bold or italic carries over to a new line
([facebook/lexical#5822](https://github.com/facebook/lexical/pull/5822)).
`exportJSON()` always writes it, so new and re-saved documents gain a
`"textFormat": 0` key on every paragraph. Like `direction`, the reconciler sets
it on mount from the paragraph's first text node.

- A paragraph imported from JSON without the key gets `textFormat: undefined`,
  which `JSON.stringify` drops. An end-to-end check in the demo editor showed
  that typing into such an empty paragraph, after a click or an arrow key,
  still produces text with `format: 0`.
- kg-html-to-lexical's blank document now includes `textFormat: 0`, because
  `SerializedParagraphNode` requires it.
- Admin's change detector (`clients/admin/src/editor/engine/lexical-compare.ts`)
  already ignored `direction` because the reconciler infers it. It now ignores
  `textFormat` for the same reason, so opening an older post doesn't mark it
  as changed.
- Test expectations gained `textFormat: 0` where Lexical now writes it:
  kg-default-transforms (denest and the combined transforms test),
  kg-html-to-lexical, koenig-lexical's image and markdown card acceptance tests,
  and Ghost's posts input serializer test. kg-default-transforms' helper now
  compares the stored JSON form, so imported paragraphs' `textFormat:
  undefined` doesn't count as a difference, as it doesn't once saved.

### Dependencies

- Every `lexical` and `@lexical/*` dependency in the five Koenig packages is
  pinned to 0.14.5, and the install has a single copy of each.
- `@lexical/react` 0.14 moved its tree view into the new
  `@lexical/devtools-core`, which declares `@lexical/html` itself, so the
  `@lexical/html` package extension for `@lexical/react` is gone. The
  `@lexical/yjs` extension (it still imports the undeclared
  `@lexical/selection`) and the `@lexical/react` peer extensions remain.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1032 tests |
| kg-default-transforms unit and types | pass, 20 tests |
| kg-lexical-html-renderer unit and types | pass, 77 tests |
| kg-html-to-lexical unit and types | pass, 42 tests |
| koenig-lexical unit (with typecheck) | pass, 196 tests |
| koenig-lexical acceptance (chromium and chrome) | 910 passed, 27 skipped, 1 flaky failure (see below) |
| Lexical suite | 141 passed, 139 skipped, no "expected to fail but passed" |
| Ghost unit (`ghost/`, full) | pass, 12621 tests |
| Admin editor tests and types | pass |

The Lexical suite still runs Lexical 0.13.1's tests. No `test.fail` entry
started passing and no test newly failed, so the expectations files are
unchanged.

### Outstanding

- **Node classes and Lexical's node contract.** Lexical expects every
  registered node class to declare its own `getType`, `clone`, `importJSON`,
  `exportJSON` and, for decorator nodes, `decorate`. Koenig's card nodes inherit
  them from `generateDecoratorNode`, and koenig-lexical's nodes subclass those
  again. It works, but the development build warns, and Ghost's test guard now
  ignores the warnings. Lexical's node-replacement API (`{replace, with,
  withKlass}`) or the later `$config` API may be a better fit than
  subclassing. The user should decide whether to redesign this.
- **Ghost DB test snapshots were not run.** Ghost's integration and e2e suites
  need MySQL. Any snapshot of Lexical that Ghost generates from HTML may need
  `"textFormat":0`.
- **Three acceptance tests flaked once each** across three full runs: email
  card "is removed when left empty", read-only "is not changed by Enter in the
  URL field of a bookmark card" and embed card "shows loading wheel". Each
  passed 5 times out of 5 with `--repeat-each=5`, and none fails in a way tied
  to Lexical, so they look like timing flakes under full parallel load. CI's
  retries absorb them.
