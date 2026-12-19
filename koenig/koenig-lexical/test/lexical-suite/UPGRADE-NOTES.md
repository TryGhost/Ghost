# Lexical upgrade notes

Notes for the final upgrade document, one section per version step. Each
section says what changed in Koenig and Ghost and why, which tests changed,
and what is still open.

## Preparation on 0.13.1

These changes are correct on Lexical 0.13.1 and remove breakage that later
Lexical versions would cause. None of them changes the Lexical version.

### Changed

- **Signup card insert command.** `SignupNode` destructured a property that
  doesn't exist from `createCommand()`, so `INSERT_SIGNUP_COMMAND` was
  `undefined`. The card menu still worked because Lexical keys listeners by
  the command object and `undefined` is a valid `Map` key. Lexical's later
  command types reject it. The command is now created directly.
- **Zero-argument node constructors.** Lexical 0.49 creates nodes with
  `new Klass()` for `$config()`, cloning and collaboration. `ExtendedTextNode`
  and `TKNode` now default to empty text, `ExtendedHeadingNode` to `h1` (as
  Lexical's `HeadingNode` does), `AtLinkNode` to no link format and
  `AtLinkSearchNode` to empty text and no placeholder.
- **`KoenigDecoratorNode.transform` removed.** It returned `null`, which the
  base class already returns. From 0.38 Lexical registers static transforms
  from every superclass, and 0.49's built-in nodes drop static `transform`.
- **`ExtendedQuoteNode.importJSON` builds its own node.** It used to return
  `QuoteNode.importJSON()`, which relies on the editor's node replacement to
  produce an `ExtendedQuoteNode`. An editor that registered only
  `ExtendedQuoteNode` failed to load the document. 0.49 makes calling a
  built-in node's static `importJSON` unsupported. It now copies format,
  indent and direction by hand, like the other `Extended*` nodes, because
  `updateFromJSON()` only arrives in 0.23. Stage 4 should move all of them to
  `$createX().updateFromJSON(json)`.
- **`withKlass` on node replacements.** The `ExtendedText`, `ExtendedHeading`,
  `ExtendedQuote` and `EmailEmbed` replacements now name the replacing class,
  so a transform registered on the base class also runs on the replacement.
  `registerDefaultTransforms`, `ReplacementStringsPlugin` and the TK text
  entity now register once, on the base class.
  - Behaviour change: the alignment and denest transforms now run on quotes.
    Pasting or importing a quote that holds a card or a heading now splits it
    around the card or heading, and quote alignment is removed. Covered by
    `kg-default-transforms` unit tests, a `kg-html-to-lexical` test and the
    `node-transforms` acceptance test. `kg-html-to-lexical` output for such
    HTML changes, so Ghost Core API snapshots that convert quotes holding
    cards may change.
  - The replacement constants moved below their classes because `withKlass`
    reads the class when the module loads.
- **Nested editors get the main editor's namespace.** `setupNestedEditor`
  creates nested editors with `KOENIG_EDITOR_NAMESPACE` (`'KoenigEditor'`),
  the namespace `KoenigComposer` gives the main editor. Lexical only pastes
  its own clipboard format between editors with the same namespace. On 0.13.1
  `LexicalNestedComposer` copies the namespace anyway. From 0.29 it doesn't
  when the nested editor has its own nodes, so without this change paste
  between the main editor and card editors would fall back to HTML.
- **`KEY_MODIFIER_COMMAND` replaced by `KEY_DOWN_COMMAND`** in
  `KoenigBehaviourPlugin` and `FloatingToolbarPlugin` (deprecated in 0.31).
  Lexical dispatches `KEY_DOWN_COMMAND` before its own key handling instead of
  last, but none of Koenig's shortcuts has a Lexical default, and each branch
  checks its own modifier keys. The shortcut handler stays registered after
  the `KEY_DOWN_COMMAND` handler that stops key presses from card inputs.
- **`$nodesOfType` replaced** in `AtLinkPlugin` with a `$dfs()` walk
  (deprecated in 0.21).
- **`HtmlOutputPlugin` reads instead of updating.** It generated a nested
  editor's HTML inside `editor.update()` from an update listener, queueing an
  empty update on every change. It now reads the editor state that
  `OnChangePlugin` passes in, as Koenig's card nodes already do in
  `exportJSON`.

### Not changed, and why

- **`initialNodes` on `KoenigNestedComposer` and `KoenigCaptionEditor` stays.**
  It isn't redundant on 0.13.1: without it, `LexicalNestedComposer` replaces
  the nested editor's nodes with every node of the main editor, which would
  let cards be pasted into captions. 0.29 keeps the nodes passed to
  `createEditor`, so drop `initialNodes` at Stage 5, once the 0.29 behaviour
  is in place.
- **`kg-lexical-html-renderer` still renders inside `editor.update()`.** Its
  update callback is `async`, so an error thrown while rendering, for example
  by a card's `exportDOM`, becomes an unhandled promise rejection: `onError`
  never sees it and `render()` returns `''`. Moving the render into a read
  sends those errors to `onError`, and Ghost Core's `lexical.validate()` uses
  an `onError` that throws, so a post with such a card would start failing
  validation on save. That is a behaviour decision for Ghost Core, not
  preparation. When it's made, note that the render must first commit the
  update in which `registerRemoveAtLinkNodesTransform` runs (a discrete empty
  update on 0.13.1, or `editor.read()` from 0.17, which flushes pending
  updates), or at-link nodes reach the output.
- **Multiplayer** was left alone, as asked.
- **Storybook stories** still call `createEditor()` without a namespace. They
  aren't part of any test. From 0.29 `LexicalNestedComposer` warns about the
  ones that pass `nodes`.

### Found along the way

- `useKoenigTextEntity` is now equivalent to Lexical 0.13.1's
  `useLexicalTextEntity`: Koenig kept its own copy only because the upstream
  hook registered on `TextNode`, which `withKlass` now covers. Replacing it
  with the upstream hook would make TK behaviour follow Lexical's later
  rewrite of `registerLexicalTextEntity`, so decide that at a stage with the
  TK tests in view.
- Vite pre-bundles `@tryghost/kg-default-transforms` for the demo and test
  server (`optimizeDeps.include`), and the bundle contains its own copy of
  `@tryghost/kg-default-nodes`. The transforms therefore see different
  `ExtendedHeadingNode` and `AtLinkNode` classes from the editor's. It works
  because Lexical matches node registrations by type string, but it's the
  same class of problem as two copies of `lexical`. The pre-bundle is also
  cached in `node_modules/.vite/deps` and isn't rebuilt when the workspace
  package's build changes, so delete that folder after rebuilding
  `kg-default-transforms` or `kg-default-nodes` before running acceptance
  tests.
- The Nx cache entry for `@tryghost/kg-default-nodes:build` restored a
  `build/esm` without `visibility.js` in this worktree, which fails
  `visibility-smoke.test.ts`. Running with `--skip-nx-cache` once rebuilt it
  correctly.
- Some acceptance tests fail intermittently on 0.13.1 before any of these
  changes, when run with `--repeat-each=5`: `email-card.test.ts` "is removed
  when left empty" and `bookmark-card-with-search.test.ts` "handles URL-like
  inputs". In the full suite `ListsCopyAndPaste.spec.mjs` "Copy list items
  and paste back into list" also failed once and passed on rerun, which
  matches a system clipboard race between parallel workers.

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

## 0.14.5 → 0.17.1

Lexical 0.15 to 0.17 change how HTML is imported, add a `textStyle` field to
paragraphs, add `editor.read()`, drop `role="textbox"` from read-only editors,
let a pasted paragraph merge into an empty quote, and make `ContentEditable`
clear its editor's root element when it unmounts. No API that Koenig imports
was removed.

### Dependencies

- Every `lexical` and `@lexical/*` version now comes from one group in the
  `pnpm-workspace.yaml` catalog, and the five packages use `catalog:`. A stage
  is a one-line-per-package change in one place, and the packages can't drift
  apart. `pnpm why lexical` shows a single copy, 0.17.1.
- `@lexical/yjs` 0.17.1 still imports `@lexical/selection` without declaring
  it; Lexical declares it from 0.18. Its package extension stays, keyed to
  0.17.1, as does the `@lexical/react` extension for its optional `yjs` and
  `@types/react` peers.

### Code changes

- **Quotes with nested paragraphs.** Koenig imports
  `<blockquote><p>Hello</p><p>World</p></blockquote>` as one quote with two
  line breaks between the paragraphs. From 0.15, Lexical's HTML import wraps
  the text of a block nested in another block in a temporary block node, and
  puts a line break between two of them when it removes them. Koenig's quote
  importer moved those wrappers into the quote, which gave four line breaks.
  It now moves their contents (`ExtendedQuoteNode`).
- **Alignment on list items.** From 0.15, Lexical copies a pasted block's
  `text-align` onto the blocks it creates from its children, so a pasted list
  with `text-align: left` gave list items with that alignment. Koenig already
  strips alignment from paragraphs, headings and quotes; the default transforms
  now strip it from list items too.
- **Undo restoring a card left it deselected.** In 0.17, `ContentEditable`
  calls `setRootElement(null)` when it unmounts. A card's caption editor keeps
  its last selection after focus leaves it, so when undo brought a deleted card
  back, Lexical put the browser's selection back into the caption, and the main
  editor dropped the card's selection. Nested editors now clear their selection
  when their content-editable unmounts (`NestedEditorSelectionPlugin`, added by
  `KoenigNestedComposer`). Found by the bookmark, code block and video cards'
  "can undo/redo without losing caption" tests; bisected to 0.17.0.
- **`editor.read()`.** The HTML renderer reads with `editor.read()`, which
  commits the transforms' pending update first, instead of an `editor.update()`
  that changed nothing. `HtmlOutputPlugin` reads the state it is given with
  `editorState.read(fn, {editor})`. The card nodes' own
  `getEditorState().read()` calls were left alone.
- kg-html-to-lexical's blank document gained `textStyle: ''`, which
  `SerializedParagraphNode` now requires.
- Admin's change detector ignores `textStyle` as well as `direction` and
  `textFormat`, because the reconciler sets it from a paragraph's first text
  node when the editor mounts.

### Behaviour changes accepted in tests

- Paragraphs serialize `textStyle`; fixtures in the kg packages, koenig-lexical
  and Ghost's posts input serializer test gained `textStyle: ''`.
- A read-only nested editor has no `role="textbox"`; 19 koenig-lexical
  acceptance snapshots dropped it.
- `$generateNodesFromDOM` wraps a card inside a bare block element, such as
  `<figure>` or `<div>`, in a paragraph, as it does any inline content there.
  Koenig's denest transform lifts the card out when the nodes are inserted, so
  pasting and kg-html-to-lexical still put cards at the top level. The card
  import tests in kg-default-nodes now look inside that paragraph, and three
  "PRE>CODE" tests that wrapped their input in `<figure>` by mistake now use a
  bare `<pre>`.
- Pasting several paragraphs at the start of a quote keeps the first in the
  quote (`QuoteNode.canMergeWhenEmpty`, #6367), as list items already did.
- The Google Docs paste fixture is indented, so its list items hold whitespace
  around their paragraphs, which Lexical 0.15+ imports as extra line breaks, as
  its own playground does. Minified Google Docs HTML gives clean list items.

### Lexical suite sync

- `sync.ts` clones `https://github.com/meta/lexical.git`, and the suite runs
  Lexical 0.17.1's tests. `regression/5583-select-list-followed-by-element-node`
  was added; its test is listed as `harness`.
- The adapter gained `getPageOrFrame`, `pressInsertLinkButton` (Koenig's link
  input, as for the `.link` button) and a `selectFromInsertDropdown` that maps
  the divider to Koenig's `---` shortcut. It mirrors the upstream helper
  changes: `assertHTML` retries for up to five seconds and takes the new
  `actualHtmlModificationsCallback`, `pasteFromClipboard` without data presses
  the paste shortcut, `dragMouse` takes `slow`, and `locate` and
  `getEditorElement` are synchronous. The placeholder selector moved to
  `.ContentEditable__placeholder`.
- The demo pre-bundles `@tryghost/kg-default-transforms` (`optimizeDeps`), and
  Vite doesn't notice when the workspace package is rebuilt. Delete
  `node_modules/.vite` after rebuilding it, or the demo keeps the old build.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig,
and Lexical's own 0.17.1 playground with the same specs three times each in
Chrome 158.

- Removed: "Headings - stays as a heading when you press enter in the middle of
  a heading", which passes 10 of 10 runs in Koenig now.
- Updated every `lexical-bug` entry to Lexical 0.17.1 and this run's counts,
  keeping hand-written notes.
- Reclassified four former `lexical-bug` entries that Lexical's 0.17.1
  playground passes: the "* " and "--- " markdown shortcuts join their siblings
  (undo grouping, and the divider card), the toolbar active-state test is
  `harness` (it reads the playground's toolbar classes), and "Copy and paste
  two paragraphs into list on an existing item" is `likely-koenig-bug`, flaky.
- Added 24 entries for tests that are new or changed in 0.17.1:
  - `likely-intentional`: five typed-URL and email autolink tests (Koenig has
    no AutoLinkPlugin), the pasted link with alignment (#3193, Koenig strips
    alignment), and Cmd+Backspace over a pasted image (Koenig's image is a
    block card).
  - `likely-koenig-bug`: two tests that paste plain text containing email
    addresses. Koenig's MarkdownPastePlugin links them with `mailto:`, then
    `sanitizeHtml` drops the href, leaving `<a href="">`.
  - `lexical-bug`: two `execCommand("insertText")` tests and two paragraph
    format persistence tests, which fail or flake in the playground too.
  - `not-applicable`: eight table tests, one colour and one font-size test.
  - `harness`: the #5583 regression test, which puts a divider inside a list.
- Added "Copy list items and paste back into list" as `likely-koenig-bug`,
  flaky. It passed at 0.14.5, but at 0.17.1 it fails in 4 of 7 full suite runs:
  Backspace runs before Lexical reads the last caret move. It passes 10 of 10
  runs alone, the playground passes 13 of 13, and Koenig on 0.14.5 with the
  same specs passed 3 of 3 full runs. The cause is not found.

Counts by initial check, before → after: likely-intentional 17 → 25,
likely-koenig-bug 26 → 31, lexical-bug 63 → 62, harness 10 → 12,
not-applicable 62 → 72; 178 → 202 entries.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1032 tests |
| kg-default-transforms unit and types | pass, 21 tests |
| kg-lexical-html-renderer unit and types | pass, 77 tests |
| kg-html-to-lexical unit and types | pass, 42 tests |
| koenig-lexical unit (with typecheck) | pass, 196 tests |
| koenig-lexical acceptance (all projects) | 1058 passed, 180 skipped, 3 flaky failures (see below) |
| Lexical suite | 150 passed, 153 skipped; one other flake in 7 runs (see below) |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |

### Outstanding

- **Pasted email addresses become empty links.** Pasting plain text that
  contains an email address gives `<a href="">`, because `sanitizeHtml` allows
  only `http(s):`, `/` and `blob:` URLs. This predates the upgrade; Lexical
  0.17.1's tests only now cover it. Allowing `mailto:` in `sanitizeHtml`, or
  turning off email linkification for pasted text, needs a decision.
- **List item alignment** is now stripped on paste. If Koenig should keep list
  alignment, remove the new transform.
- **Flaky tests.** The last full acceptance run failed three tests that pass
  when rerun. Email card "is removed when left empty" flaked at 0.14.5 too.
  Emoji picker "can put emojis back to back without spaces" and "emojis retain
  text formatting on menu insert" fail 1 to 3 of 10 runs under parallel load on
  0.14.5 and 0.17.1 alike. The HTML output plugin test read the output before
  React rendered it; it now waits for the text, and passes 20 of 20. Floating
  toolbar "can create link (with search)" fails 1 of 10 on 0.17.1 and 2 of 20
  on 0.14.5. In the Lexical suite, "Nested List › Can create a list containing
  inline blocks and then toggle it back to original state" failed once in seven
  full runs.
- **"Copy list items and paste back into list"** may be a real regression in
  how quickly Lexical 0.17.1 reads caret moves under load. It is listed as
  flaky so the suite stays green; it needs a look before the next stage.

## 0.17.1 → 0.22.0

Lexical 0.18 to 0.22 declare the dependencies their packages were missing,
deprecate `$nodesOfType`, report existing nodes to new mutation listeners,
add case text formats and the experimental `getDOMSlot`, validate the points
Lexical reads from the browser in development builds, and stop
`registerNodeTransform` from marking every node dirty. That last change has a
bug that 0.23 fixes, and Koenig works around it here.

### Merge verification

HEAD had just merged the stage 0 preparation into the 0.17.1 stage. Every
suite passed on the merge. The full acceptance run failed three tests: the
known email card and floating toolbar "create link (with search)" flakes, and
one more:

- **Backspace in an emptied @-link search.** "removes at-linking when
  backspacing" failed 4 of 10 runs alongside the other @-link tests, at the
  0.17.1 commit before the merge as well, so the merge didn't cause it.
  Lexical reads the caret in the empty search as a point on the at-link node
  itself, after the search node, and the @-link plugin's Backspace handler
  only recognised a caret in the search or on the ZWNJ. The handler now
  reverts the at-link for that point too (unit test `AtLinkPlugin.test.tsx`).

The stale Nx cache described in the preparation notes struck again: a cached
`kg-default-nodes` build without the newer exports broke the
`kg-lexical-html-renderer` build. `--skip-nx-cache` avoids it.

### "Copy list items and paste back into list"

Not Koenig. Lexical only reads a keyboard caret move when Chrome dispatches
`selectionchange`, and its Backspace handler extends the selection it last
read. Event traces of the failing test showed no `selectionchange` between
the last caret move and Backspace, so Backspace extended a stale caret and
left "r" of "four". Traces of Koenig and of Lexical's 0.17.1 playground show
the same delay between a caret move and `selectionchange`: 3 to 4 ms in
Koenig and 3 to 7 ms in the playground, so Koenig's plugins don't hold the
event back. The difference is the harness. Upstream's `assertHTML` and
`assertSelection` take about 250 ms between the last caret move and the copy;
the adapter's took about 4 ms, so Backspace could arrive before Chrome had
reported the move. A person's next key always comes after the event.

The adapter's `assertSelection` now waits for an animation frame and a task
before checking, as its block-type shortcuts already did. The test passed 4 of
4 full suite runs at 0.17.1 afterwards, as did "Nested List › Can create a list
containing inline blocks and then toggle it back to original state", which
had failed 2 of 3. The test's expectation entry is removed.

### Pasted email addresses

`sanitizeHtml` now allows `mailto:` URLs. `MarkdownPastePlugin` renders pasted
plain text as markdown, which links email addresses with `mailto:`, and
`sanitizeHtml` dropped every URL that wasn't `http(s):`, `/` or `blob:`,
leaving `<a href="">`. A `mailto:` URL can't run script, and the pattern is
anchored at the start, so `javascript:…mailto:` stays blocked. The unit test
that listed `mailto:` as disallowed, added with the March 2026 URI hardening,
now checks it is allowed. A paste-behaviour acceptance test covers the
paste.

- "Auto Links › Handles multiple autolinks in a row" passes, so its
  expectation is removed.
- "Auto Links › Can create link for email when pasting text with urls" now
  fails only on a `www.` address without a scheme, which Koenig's markdown
  renderer doesn't link (`fuzzyLink: false`). It is reclassified from
  `likely-koenig-bug` to `likely-intentional`, as for "Can create link when
  pasting text with urls".

### Dependencies

- The `lexical` catalog group is at 0.22.0, and `pnpm why lexical` shows a
  single copy.
- `@lexical/yjs` 0.22 declares `@lexical/selection` (facebook/lexical#6574),
  so its package extension is gone. `@lexical/react` 0.22 still imports `yjs`
  in its collaboration plugin and React's types in its declarations without
  declaring either, so its extension stays, keyed to 0.22.0.
- koenig-lexical gained `proper-lockfile` and its types as devDependencies,
  through the catalog, for the suite's clipboard lock.

### Code changes

- **Registering transforms (Lexical bug).** From 0.22 `registerNodeTransform`
  marks only the nodes of the transform's type dirty, and finds them in the
  last committed editor state (facebook/lexical#6894). If an update is pending
  and has removed one of those nodes, marking it dirty throws "Lexical node
  does not exist in active editor state". 0.23 fixes it
  (facebook/lexical#7016). Two Koenig paths hit it:
  - `registerDefaultTransforms` registered its ten transforms one after
    another, so on a document with invalid nesting, such as a list inside a
    heading, an earlier transform removed a node that a later registration
    then marked dirty. It now registers them all in one update, so every node
    is marked before any transform runs, and the transforms run in one pass.
    The `kg-default-transforms` "registers all transforms" and "handles lists
    inside headings" tests failed without it.
  - `HtmlOutputPlugin` replaced a nested editor's content in a layout effect,
    and the plugins that register transforms after it then found the removed
    nodes. Nested editors with HTML stayed empty. The update is now discrete.
    The HTML output plugin acceptance tests failed without it.
- **ZWNJ node.** The @-link node keeps a zero-width non-joiner before its
  search node as a caret stop. `ZWNJNode` rendered the character only in its
  DOM, with empty text in the editor state, so a caret after it had an
  offset past the end of the node. 0.22's development build validates every
  point Lexical reads from the browser (`$validatePoint`), which threw as
  soon as text was typed into a new @-link, and the search was lost. The
  node's text is now the character itself. The @-link plugin puts the caret
  after it, instead of an element point on the search text node, and treats
  the caret on the ZWNJ, at the start of the search or on the at-link node as
  the start of the search for Backspace, Escape, paste and formatting. Unit
  tests in `AtLinkPlugin.test.tsx` cover each caret position.
- **Case formats.** `TextFormatType` gained `capitalize`, `lowercase` and
  `uppercase`. The HTML renderer renders them as plain text, since Koenig
  can't apply them; a renderer test covers it.
- **Exported fragments.** `DOMExportOutput.element` may now be a
  `DocumentFragment`. The HTML renderer renders a fragment returned by a card
  or a custom node renderer as its contents.
- **`AtLinkSearchNode.updateDOM`** takes `prevNode: this`, as 0.22's
  `TextNode` declares it.
- **TK mutation listener.** From 0.21 `registerMutationListener` reports the
  nodes already in the editor when it registers (facebook/lexical#6857).
  `TKPlugin` relies on it: a loaded document's TK nodes are reported as
  created, and the TK context keys nodes by key, so nothing is counted twice.
  A new acceptance test loads a document with TKs and checks the indicators;
  it passes on 0.17.1 too, where the text entity's registration happened to
  report them as updated.

- **Deleting a whole document between two cards.** With a card first and
  last, select-all followed by Backspace removed every node in 0.22 and left
  the cursor on an empty root. 0.17.1 left an empty paragraph. Lexical's own
  0.22.0 playground does the same as Koenig did, so the change is Lexical's.
  `KoenigBehaviourPlugin` registers a root transform that adds and selects a
  paragraph when the cursor is on an empty root. A root loaded empty has no
  cursor, so opening an empty post doesn't change it. A new selection
  acceptance test covers it; it fails without the transform on 0.22.0 and
  passes on 0.17.1.

### Not changed, and why

- **`getDOMSlot`.** The at-link node renders its icon before its children,
  outside Lexical's knowledge. 0.22's experimental `getDOMSlot` could declare
  it, but the API is experimental until later versions and the caret
  problems above didn't come from the icon. Revisit when it is stable.
- **`$onUpdate` (#6894) and link creation from non-text points (#6883)**
  needed no change: nothing in Koenig uses `$onUpdate`, and the linking and
  floating toolbar acceptance tests pass.

### Lexical suite sync

- `sync.ts` copied Lexical 0.22.0's tests. The suite's 38 spec paths all
  still exist. Four specs are new upstream and stay out: `KeyboardShortcuts`
  tests the playground's own shortcut bindings (Cmd+Alt+1 for a heading,
  where Koenig uses Ctrl+Alt+1), `SpecialTexts` and `SelectionAlwaysOnDisplay`
  test playground plugins Koenig doesn't use, and regression 6870 is about
  tables.
- The adapter gained 0.22's new exports: `IS_TABLE_HORIZONTAL_SCROLL`,
  `wrapTableHtml` and `createHumanReadableSelection` as upstream has them,
  `clickTableCellActiveButton` as an unsupported action, and the new
  `hasLinkAttributes`, `selectionAlwaysOnDisplay` and
  `shouldAllowHighlightingWithBrackets` fixtures, which Koenig ignores.
- `withExclusiveClipboardAccess` holds a `proper-lockfile` lock in the system
  temp folder while a test copies and pastes, because the system clipboard is
  shared by every worker and every test run on the machine. Upstream's
  version releases its lock before an async callback finishes; the adapter's
  waits for it.
- `dragMouse` with `slow` moves the mouse in ten steps, which is what
  upstream's new code intends. Upstream passes the step count where
  Playwright expects an options object, so its slow drag is a single move.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig,
and Lexical's own 0.22.0 playground with the same specs three times each in
Chrome 158. Every test that passed 3 of 3 in Koenig while listed was run 10
more times.

- Removed 31 entries for tests that now pass 10 of 10 in Koenig:
  - 22 markdown shortcut tests whose undo also removed the characters typed
    before the shortcut (`likely-koenig-bug`, verdict `intentional`). Koenig
    now puts the shortcut in its own undo step, as the playground does. The
    change comes with Lexical 0.18 to 0.22; the 0.22 run without Koenig's
    transform registration change gave the same result. The exact Lexical
    commit isn't identified.
  - Eight `lexical-bug` entries (`execCommand("insertText")` with all text
    selected both ways, four TextEntry tests and two list copy and paste
    tests). Some still fail in the playground; the
    adapter's wait for `selectionchange` makes Koenig pass them.
  - The `harness` entry for "Can convert multi-formatted text into a link
    (backward)", which passes now that the adapter's reads of the selection
    wait for Lexical.
- Reclassified:
  - "HTML Links CopyAndPaste › Copy + paste an anchor element" from
    `lexical-bug` to `harness`. The playground passes it 3 of 3 at 0.22.0. It
    fails in Koenig because the adapter's `.link` links the selection straight
    away, so the link input the test types into has already closed.
  - "Lists CopyAndPaste › Copy and paste two paragraphs into list on an
    existing item" from `likely-koenig-bug` to `lexical-bug`: the playground
    passes it 2 of 3 at 0.22.0, and Koenig 8 of 10.
- Added "Nested List › Can create a list containing inline blocks and then
  toggle it back to original state" as `likely-koenig-bug`, flaky. In 2 of
  5 full runs at 0.22.0 Koenig's floating toolbar never appeared for a
  Shift+ArrowLeft selection, so Lexical hadn't read it. It passes alone and
  in the playground, and it flaked at 0.17.1 too.
- Kept "TextFormatting › Can select text and italicify it with the
  shortcut", which passed 10 of 10 on its own but then failed 1 of 3 full
  suite runs, as the playground fails 2 of 3.
- Updated every remaining `lexical-bug` entry to Lexical 0.22.0 and this run's
  counts, keeping hand-written notes.
- Added 18 `not-applicable` entries for tests that are new or changed in
  0.22.0: nine for the new lowercase, uppercase and capitalize formats, one
  for the playground's link attributes option, and eight that use playground
  features the adapter throws `UnsupportedPlaygroundAction` for (tables, a
  collapsible, a YouTube embed, colour, alignment and the markdown toggle).
- "Selection › can delete text by line with CMD+delete" changed upstream:
  from 0.22 Cmd+Backspace deletes a line's text and leaves its empty
  paragraph (facebook/lexical#6719). Koenig passes the new version.

Counts by initial check, before → after: likely-intentional 26 → 26,
likely-koenig-bug 28 → 6, lexical-bug 62 → 54, harness 12 → 12,
not-applicable 72 → 90; 200 → 188 entries. The 200 includes this stage's
earlier changes: two `likely-koenig-bug` entries removed and one moved to
`likely-intentional`.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1040 tests |
| kg-default-transforms unit and types | pass, 24 tests |
| kg-lexical-html-renderer unit and types | pass, 80 tests |
| kg-html-to-lexical unit and types | pass, 43 tests |
| koenig-lexical unit (with typecheck) | pass, 207 tests |
| koenig-lexical acceptance (all projects) | 1077 passed, 188 skipped, 1 known flaky failure in each of the last two runs (see below) |
| Lexical suite | 165 passed, 159 skipped in each of three runs on its own; passed in both full acceptance runs |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |

### Outstanding

- **Markdown shortcut undo.** The team had set the verdict `intentional` on
  22 entries where Koenig's undo removed the characters typed before a
  markdown shortcut. On 0.22.0 Koenig behaves like the playground, so the
  entries are gone. If the old grouping was wanted, it needs Koenig code now.
- **ZWNJ text.** An @-link's text content now includes the zero-width
  non-joiner. At-link nodes are editor-only and the renderer removes them,
  but anything that reads a paragraph's text while a search is open sees it.
- **Empty root.** The root transform is Koenig's answer to a Lexical 0.22
  change. Check at later stages whether Lexical restores the paragraph
  itself, and drop the transform if so.
- **Transform registration.** `registerDefaultTransforms` keeps registering
  in one update after 0.23 fixes the Lexical bug, because it is also one
  transform pass instead of ten. `HtmlOutputPlugin`'s discrete update can
  stay too.
- **`mailto:` links.** Allowing `mailto:` also shows such links in HTML and
  markdown cards in the editor. Ghost renders them on the site already.
- **Flaky tests.** Email card "is removed when left empty" failed in each
  of the last two full runs, as at earlier stages. Bookmark card (with
  searchLinks) "handles URL-like inputs" failed 2 of 20 alone on 0.22.0 and
  3 of 40 on 0.17.1; it checks the result list without retrying while the
  search is debounced. In the Lexical suite, "Nested List › Can create a
  list containing inline blocks and then toggle it back to original state"
  and "TextFormatting › Can select text and italicify it with the shortcut"
  are listed as flaky.
- **Admin's browser acceptance tests** (`vitest.acceptance.config.ts`) were
  not part of this stage's checks.

## 0.22.0 → 0.25.0

Lexical 0.23 to 0.25 add `updateFromJSON()`, write `textFormat` and
`textStyle` on any element, fix the transform registration bug that 0.22
introduced, make `editor.focus()` and list commands synchronous inside
updates, call `collapseAtStart` on ancestors, and rewrite
`deleteCharacter` to walk the node tree (facebook/lexical#7155, #7180).
0.24 also normalises the selection after Firefox moves the caret
(facebook/lexical#7050).

### Dependencies

- The `lexical` catalog group is at 0.25.0, and `pnpm why lexical` shows a
  single copy.
- `@lexical/react` 0.25.0 still imports `yjs` in its collaboration plugin and
  React's types in its declarations without declaring either, so its package
  extension stays, keyed to 0.25.0.

### Code changes

- **`updateFromJSON`.** `ExtendedTextNode`, `ExtendedHeadingNode`,
  `ExtendedQuoteNode`, `TKNode` and `AsideNode` import JSON with
  `new X().updateFromJSON(json)` (or `$createTKNode`), so they read every
  field Lexical's base classes know about instead of the hand-copied subset.
  `ExtendedHeadingNode` and `ExtendedQuoteNode` used to drop `textFormat` and
  `textStyle`. `AtLinkNode` and `AtLinkSearchNode` gained `updateFromJSON`
  for their own `linkFormat` and `placeholder` fields. Koenig's card nodes
  keep their own `importJSON`: their constructor fills in defaults for
  missing fields and migrates old visibility settings, and subclasses already
  inherit it through `new this(data)`.
- **Transform registration.** 0.23 fixed the bug that made
  `registerDefaultTransforms` and `HtmlOutputPlugin` work around 0.22
  (facebook/lexical#7016): marking a new transform's nodes dirty now skips
  nodes a pending update removed, and tags its update `history-merge`.
  Both are back to their 0.17 form: `registerDefaultTransforms` is a plain
  `mergeRegister`, and `HtmlOutputPlugin` no longer forces a discrete update.
  The registrations still run in a single transform pass, because Lexical
  batches the updates they queue. The "registers all transforms", "handles
  lists inside headings" and HTML output plugin tests pass.
- **Undo after deleting a card with a card editor (Lexical change).** From
  0.23.1 `setRootElement(null)` commits the editor's state, tagged
  `history-merge` (facebook/lexical#7023). Card editors share the main
  editor's undo history. When Backspace deleted a callout, header, product,
  toggle, email or bookmark card, its card editor's content-editable unmounted
  during the main editor's commit, and that commit, still holding the card
  editor's old selection, replaced the history's latest entry before the main
  editor recorded the deletion. Undo then restored the card editor instead of
  the card. The 0.17 `NestedEditorSelectionPlugin` cleared the selection in a
  root listener, which runs after that commit. It now queues the update in a
  layout effect cleanup, which React runs before the content-editable after
  it unmounts, so Lexical's commit includes it, holds no selection, and the
  history skips it. A discrete update there broke the signup and email cards,
  whose card editors move between content-editables: typing went to the
  start of the text. Eleven
  "can undo/redo without losing …" acceptance tests failed in a full run at
  0.25.0 without this; the callout one failed 2 of 5 alone and passes 10 of
  10 at 0.22.0. With the change all eleven pass 5 of 5 alone.
- **Typeahead menu anchor (Lexical change).** From 0.25 Lexical's typeahead
  menu re-appends its anchor element, `#typeahead-menu`, to the page on every
  render, so it stays after the menu closes. Koenig's card editors and
  caption editors skipped their Enter and arrow-key handling whenever that
  element existed, a workaround from before Lexical let a menu set its command
  priority. After the emoji menu had been used once, Cmd+Enter no longer left
  a card's edit mode and Enter and the arrow keys no longer left a caption.
  `EmojiPickerPlugin` now gives its menu `COMMAND_PRIORITY_CRITICAL`, so an
  open menu handles those keys first, and the DOM checks are gone. Covered by
  "can use emojis in nested editors", captions "do not steal focus when not
  selected", and a new emoji test that presses Enter in a caption after using
  the menu.
- **Firefox Backspace after a link.** `KoenigBehaviourPlugin` no longer has
  its workaround for Lexical issue 5226. Firefox puts the caret at the start
  of the text after a link when you arrow past it, and Backspace there
  deleted most of the link. 0.24's selection normalisation
  (facebook/lexical#7050) fixed it in Lexical. Checked in Firefox 161 through
  Playwright's `moz-firefox` channel, with the workaround removed: at 0.22.0
  Backspace left only the link's last character, at 0.25.0 it deletes one
  character, whether the caret got there with the arrow keys or was placed
  there directly. Chromium never needed the workaround. Koenig's acceptance
  suite doesn't run Firefox, so no permanent test covers it; Lexical's own
  "Can backspace across a link" test, which runs in the Lexical suite, is
  the one Lexical added for it.
- **Empty root.** The root transform from 0.22 stays: Lexical's 0.25.0
  playground still leaves an empty root after deleting a document that starts
  and ends with a decorator, and the selection acceptance test fails without
  the transform.
- **Unit tests.** From 0.25 an update reads `editor._window` whenever the
  editor has a root element. The `KoenigBehaviourPlugin` and `AtLinkPlugin`
  unit tests mocked `getRootElement()` without setting a root element, which
  now throws "window object not found"; they set a real root element instead
  and tag their updates `skip-dom-selection`, because jsdom can't measure
  text to scroll the selection into view.
- **Paragraph `textFormat`.** `ParagraphNode.updateFromJSON` sets
  `textFormat` to 0 when a stored paragraph lacks it, so kg-default-transforms'
  expected JSON gained `textFormat: 0`.

### Backspace at the start of a block that starts with a link

Checking Backspace beside links, as the survey asked, found a Koenig bug that
predates the upgrade (it behaves the same on 0.13.1): Backspace at the start
of a quote, aside or list item whose first child is a link merged the block
into the one before, where the same block starting with plain text turns into
a paragraph. `KoenigBehaviourPlugin` looked for the block in the caret's
parent, which is the link. It now looks through inline elements for the block
the caret is at the very start of. The new `backspace-behaviour` acceptance
tests cover quotes, asides and list items after a paragraph and after a card,
and a paragraph after a card. Lexical's new "collapseAtStart for bullet list
with text inside autolink" test checks the same behaviour in the playground.

0.25 changed the card case on its own: with a link first in the paragraph
after a card, Backspace did nothing on 0.13.1 and deletes the card on 0.25.0,
as it does for plain text.

### Stored documents

`kg-lexical-html-renderer/test/fixtures/stored-documents/` holds seven
documents as Koenig on Lexical 0.13.1 saved them, covering every card, every
built-in node, text formats, links with attributes, nested and numbered
lists, empty and indented blocks, TK nodes, old visibility formats and the
`text`, `heading` and `quote` types from before Koenig replaced them. Next to
each is the HTML and email HTML that kg-lexical-html-renderer rendered on
0.13.1. All of it was generated from `main` in a separate worktree and must
never be regenerated.

- `stored-documents.test.ts` renders each document and checks the HTML, then
  loads and saves it with a headless editor, renders that and checks it
  again, and checks the saved JSON matches what 0.13.1 saved, apart from
  default `textFormat` and `textStyle` keys.
- koenig-lexical's `stored-documents` acceptance test opens each document in
  the editor and checks the editor saves what Koenig on 0.13.1 saved
  (`test/e2e/fixtures/stored-documents/*.saved.json`), ignoring `textFormat`
  and `textStyle`. That JSON includes the card HTML that card editors rewrite
  when a document opens, which is where 0.46's
  `data-lexical-managed-linebreak` would show up.
- Both pass at 0.22.0 and 0.25.0.
- Once, by hand: the documents the 0.25.0 editor and headless editor saved
  render the same HTML in the 0.13.1 renderer as in the 0.25.0 renderer, so
  an Admin on 0.25 and a Ghost Core on 0.13.1 can be mixed.
- 0.25 writes `textFormat` and `textStyle` on headings, quotes, list items and
  links whose first text is formatted. 0.13.1 ignores unknown keys, and
  Admin's change detector already ignores both.

### Lexical suite sync

- `sync.ts` copied Lexical 0.25.0's tests. Lexical moved the
  `ListMaxIndentLevel` tests into a new `Indentation.spec.mjs`, so the suite
  swaps one for the other. `regression/7163-graphemes` is new and added;
  regression 6974 is about inline decorators, which Koenig doesn't have, and
  stays out.
- The playground's test helpers (`utils/index.mjs` and
  `keyboardShortcuts/index.mjs`) are unchanged between 0.22.0 and 0.25.0, so
  the adapter needed nothing new.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig,
and Lexical's own 0.25.0 playground with the same specs three times each in
Chrome 158. Listed tests that passed 3 of 3, and new failures, were run 10
more times alone, and suspected regressions 10 times at 0.22.0.

- Removed the three `ListMaxIndentLevel` entries with the spec, and the
  entries for three tests Lexical renamed (the horizontal rule test and the
  collapsible and table forward-delete tests).
- Added 15 entries:
  - `not-applicable`: the five `Indentation` tests and the four new
    collapsible and table delete tests, which use playground actions the
    adapter throws `UnsupportedPlaygroundAction` for.
  - `likely-intentional`: the renamed horizontal rule test, which now runs
    because the adapter maps the divider to `---` and fails on Koenig's
    divider card, and "collapseAtStart for bullet list with text inside
    autolink" (Koenig has no autolinking; the Backspace behaviour it checks
    is covered by `backspace-behaviour`).
  - `harness`: "new list item should preserve format … indented" (it indents
    with the playground's Cmd+], which `keyboardShortcuts/index.mjs` sends
    unchanged; Koenig keeps the format), and "Selection › Can delete block
    elements", flaky (see below).
  - `lexical-bug`, flaky: "Can backspace across a link …", which Lexical tags
    `@flaky` and the playground fails 3 of 3, and "TextEntry › First
    paragraph backspace handling", which Koenig and the playground both
    passed at 0.22.0 and both fail at 0.25.0 with the same output.
- Reclassified "Selection › toggle format at the start of paragraph to a
  different format persists the format" from `lexical-bug` to
  `likely-koenig-bug`, flaky: the playground passes it 3 of 3 at 0.25.0, and
  Koenig failed it at 0.22.0 and fails 10 of 10 alone at 0.25.0, though it
  passed once in a full run. It isn't a regression; the cause isn't found.
- Kept four flaky entries that passed 3 of 3 in the comparison run: "Copy and
  paste an inline element into a leaf node" (0 of 10 alone), bold and italic
  with the shortcut (5 and 7 of 10 alone) and "Nested List › Can create a
  list containing inline blocks …" (10 of 10 alone, but it failed full runs at
  0.22.0).
- Updated every `lexical-bug` entry to 0.25.0 and this run's counts, keeping
  hand-written notes.

Counts by initial check, before → after: likely-intentional 26 → 28,
likely-koenig-bug 6 → 7, lexical-bug 54 → 55, harness 12 → 14,
not-applicable 90 → 93; 188 → 197 entries.

#### Stale caret and Backspace

"Can delete block elements" passed 10 of 10 alone at 0.22.0 and fails 6 of 10
at 0.25.0. Traces show that at both versions Lexical still has the caret
where the first of two quick ArrowLeft presses put it when Backspace arrives,
about 2 ms later, because Chrome hasn't reported the second move yet. 0.22's
`deleteCharacter` extended the browser's own selection, which had moved, so
the stale caret didn't matter. 0.25's merges blocks from Lexical's point
without asking the browser (facebook/lexical#7155), so Backspace merges the
paragraph into the heading. The playground passes because its stale caret
is one step further back, in the middle of text, where Lexical still asks the
browser. A person's next key comes after Chrome reports the move, so the
entry is `harness`. The same race now matters more for any test that presses
Backspace straight after moving the caret; the new `backspace-behaviour`
acceptance tests wait 50 ms first.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1040 tests |
| kg-default-transforms unit and types | pass, 24 tests |
| kg-lexical-html-renderer unit and types | pass, 116 tests (36 new stored-document tests) |
| kg-html-to-lexical unit and types | pass, 43 tests |
| koenig-lexical unit (with typecheck) | pass, 207 tests |
| Lint, five packages | pass (existing warnings only) |
| koenig-lexical acceptance (all projects) | last two runs: 1112 passed and 1 known flake (email card "is removed when left empty"), then 1113 passed; 194 skipped |
| Lexical suite | 183 passed, 167 skipped, in each of two runs |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |

Earlier full runs during the stage failed tests that the fixes above cover,
plus the known flakes: floating toolbar "create link (with search)" and
bookmark "handles URL-like inputs".

### Outstanding

- **Firefox.** The Firefox workaround was removed on the strength of a manual
  check in Firefox 161. Koenig's acceptance suite has no Firefox project, so
  nothing guards it. Playwright's `moz-firefox` channel can drive an
  installed Firefox if a Firefox project is wanted.
- **Stale caret.** 0.25's tree-walking `deleteCharacter` makes Lexical's
  known stale-caret bug (fixed in 0.50) change what Backspace deletes when
  Backspace beats Chrome's `selectionchange`. People don't type that fast,
  but automated input might.
- **Typeahead menus.** Only `EmojiPickerPlugin` uses Lexical's typeahead
  menu. Any new typeahead menu in a card editor needs a command priority
  above the card editor's key handlers, as the emoji menu has.
- **"toggle format at the start of paragraph …"** fails in Koenig and passes
  in the playground; the cause isn't found.
- **Empty root.** The root transform from 0.22 is still needed.

## 0.25.0 → 0.29.0

Lexical 0.26 to 0.29 delete a node selection with the default Backspace and
Delete handlers, wrap any non-list-item child that a list receives, move a
list item's text style to CSS custom properties, write `dir` on every element
it exports to HTML, and stop `LexicalNestedComposer` from copying the parent
editor's namespace, nodes or editable flag into a nested editor it doesn't
manage. 0.29 also deprecates `initialNodes`.

### Dependencies

- The `lexical` catalog group is at 0.29.0, and `pnpm why lexical` shows a
  single copy.
- `@lexical/react` 0.29.0 still imports `yjs` in its collaboration plugin and
  React's types in its declarations without declaring either, so its package
  extension stays, keyed to 0.29.0.

### Code changes

- **Nested editors' nodes.** `KoenigNestedComposer`, `KoenigNestedEditor` and
  `KoenigCaptionEditor` no longer pass `initialNodes`. From 0.29 a nested
  editor keeps the nodes and namespace it was created with
  (facebook/lexical#7357), so the nodes a card gives `setupNestedEditor` are
  the only ones its editor allows. Every card editor and caption had been
  given the same nodes both ways, so nothing changes. `KoenigNestedEditor`
  lost its `nodes` prop, which only chose the markdown shortcuts: it now
  offers the list shortcuts when the editor has list nodes.
  `createNestedEditor` creates an editor with Koenig's namespace and the
  given nodes, for `setupNestedEditor` and the Storybook stories, which
  created theirs without a namespace (0.29 warns about that and stops
  inheriting the namespace in 0.32).
- **Card editors' edit mode (Lexical change).** 0.29's
  `LexicalNestedComposer` sets a nested editor's editable flag from the
  parent's when it mounts, as well as when the parent's changes. A call to
  action card's sponsor label editor became editable while the card was
  closed, because no card effect set it back. Koenig's card editors now pass
  `skipEditableListener`, and `KoenigNestedEditorPlugin` alone makes a card
  editor editable while the document is editable and the card is being
  edited. `useEditModeAfterReadOnly`, which existed only to undo Lexical's
  copy of the flag, and the cards' own `setEditable` effects are gone.
  Captions keep Lexical's listener, since they follow the document's flag.
  The read-only "leaves both nested editors of a closed call to action card
  closed once editable again" test failed without this.
- **Deleting a selected card (Lexical change).** From 0.28 Lexical deletes a
  node selection itself, through `DELETE_CHARACTER_COMMAND`
  (facebook/lexical#7323). Koenig deleted a selected card in its Backspace
  and Delete handlers, so Ctrl+H and Ctrl+D on macOS, which Lexical sends
  straight to `DELETE_CHARACTER_COMMAND`, started deleting the card through
  Lexical, leaving the caret on the root; on 0.25 they did nothing.
  `KoenigBehaviourPlugin` now deletes the selected card in a
  `DELETE_CHARACTER_COMMAND` handler, which every delete key reaches, and its
  Backspace and Delete handlers no longer do it themselves. Card editors pass
  their commands on to the main editor, so the handler only acts on commands
  the main editor dispatched; without that check, deleting text in a card
  being edited deleted the card.
- **List items at Backspace.** The survey expected 0.28's list child rule to
  turn Koenig's `listItemNode.replace(paragraph)` into a list item holding a
  paragraph. It doesn't: `ListItemNode.replace` inserts a replacement that
  isn't a list item beside the list, splitting it, and never into it. The
  branch now uses `replace($createParagraphNode(), true)`, which moves the
  children too. The `list-behaviour` and `backspace-behaviour` tests cover
  the first, middle and last item and items after a card.
- **`ExtendedTextNode.isInline`** is gone. 0.29 types `TextNode.isInline()`
  as returning `true`, which the override already inherited.

### Behaviour changes accepted in tests

- **`dir` in card HTML.** 0.27's `ElementNode.exportDOM` writes `dir`, and
  `ListItemNode.exportDOM` does too (facebook/lexical#7282). Card editors save
  their HTML through `$generateHtmlFromNodes`, so a link or list item in a
  caption or a card's text is now saved with `dir="ltr"` (or `rtl`) once the
  editor has worked out its direction, as paragraphs already were. The HTML
  output plugin test expects it. `kg-lexical-html-renderer` renders the main
  document with its own transformers, so post content outside cards is
  unchanged.
- **Typeahead menu anchors.** From 0.26 every typeahead menu plugin appends an
  empty `<div role="listbox" aria-label="Typeahead menu">` to the body when it
  renders, and keeps it there while it is mounted (facebook/lexical#7237,
  #7264). Koenig's emoji menu runs in every editor and caption, so the page
  holds one per editor; under React's Strict Mode, which the demo uses, each
  render that React throws away leaves one behind. The header card test that
  clicked `getByLabel('M')` matched them ("Typeahead menu" contains "m") and
  now selects the size button by its exact label.

### Lexical-format paste into card editors and captions

The survey asked to check that copy and paste between the main editor and
card editors keeps Lexical's format. It didn't, before or after the upgrade:
the main editor saves text as `extended-text` nodes, and card editors and
captions had only Lexical's `TextNode`, so parsing the clipboard failed and
Lexical fell back to the HTML. Card editors and captions now register
`ExtendedTextNode` as the main editor does, and the call to action card's
editor registers `ExtendedHeadingNode` for its headings. Content copied in
any Koenig editor now pastes in Lexical's format into any other that allows
its nodes. Clipboard content holding nodes an editor doesn't allow, such as
cards in a caption, still fails to parse there and falls back to the HTML,
which drops them.

`ExtendedTextNode` also reads the `Strikethrough` and `Highlight` classes Word
puts on spans, and formats a span inherits from its parent span, so
strikethrough and highlighted text pasted from Word into a card's text or a
caption now keeps its format, as it already did in the main editor.

### New acceptance tests

- `nested-editors.test.ts`: Lexical-format paste from the main editor into a
  callout, a caption and a call to action's text, and back from a callout and
  a caption; cards and lists kept out of a callout and a caption and cards
  kept out of a toggle's content; Word's strikethrough and highlight pasted into a callout and a
  caption; and typing into a callout and a caption after deleting all their
  text (0.29 only selects the root after its last child is removed when there
  was a selection, facebook/lexical#7351). The Lexical-format pastes into
  card editors and the Word pastes fail on 0.25.0; the rest pass on both.
- `card-behaviour.test.ts`: every delete key with a selected card, including
  Ctrl+H and Ctrl+D on macOS and Shift+Delete elsewhere. Ctrl+H and Ctrl+D
  did nothing on 0.25.0.
- `list-behaviour.test.ts`: Backspace at the start of the last list item, and
  list markers: the same with formatted and plain item text, no style taken
  from pasted text (0.28 moved a list item's text style to
  `--listitem-marker-*` properties on the `<li>`, facebook/lexical#7325), and
  hidden on items that only hold a nested list. They pass on 0.25.0 and
  0.29.0.

### Checked, no change needed

- **Denesting and splice rules.** 0.28 applies the root's and lists' child
  rules on every insertion (facebook/lexical#7341). `denest` converts list
  items to paragraphs before it moves them, `HtmlOutputPlugin` and
  `generateEditorState` select the root before clearing it and inserting, and
  the `kg-default-transforms` denest tests, the node-transforms and paste
  acceptance tests and the stored documents pass.
- **Clearing nested editors.** `HtmlOutputPlugin` and `generateEditorState`
  select the root before `$getRoot().clear()`, so 0.29's rule about
  selecting the root changes nothing for them.
- **Markdown escaping** (0.29) only affects `$convertToMarkdownString` and
  `$convertFromMarkdownString`, which Koenig doesn't call.

### Lexical suite sync

- `sync.ts` copied Lexical 0.29.0's tests. Every spec path still exists. Two
  new regression tests are added: #7246 (Backspace at the start of a
  paragraph after a list) and #7319 (deleting horizontal rules backwards
  with a range and a node selection), both paths Koenig handles itself.
  Regression 7266 (tables) and 7354 (pasting into a playground poll) stay
  out.
- The adapter gained 0.29's helper changes: `assertTableHTML` as upstream
  has it, `toggleRowHeader` as an unsupported action, `dragMouse` taking an
  options object with the new `mouseDown`, and an `assertHTML` callback that
  may return a promise. `keyboardShortcuts/index.mjs` gained
  `deleteLineBackward` and `deleteLineForward`, which only press keys.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig,
and Lexical's own 0.29.0 playground with the same specs three times each in
Chrome 158. Listed tests that passed 3 of 3, and new failures, were run 10
more times alone.

- Removed "Selection › Can delete block elements" (`harness`, flaky), which
  passes 3 of 3 runs and 30 of 30 alone at 0.29.0; it failed 6 of 10 alone
  at 0.25.0.
- Removed the entries for two tests Lexical renamed, and added them under
  their new names: the horizontal rule test ("carat" became "caret") and
  "can delete line which ends with element backwards with CMD+delete".
- Added 8 entries for tests that are new or renamed in 0.29.0:
  - `not-applicable`: three horizontal rule tests that insert the rule in
    the middle of text, which the adapter's `---` mapping can't do.
  - `likely-intentional`: the two line deletions next to a pasted image,
    which Koenig makes a block card, and the two #7319 tests, which fail on
    the first check because Koenig's divider is a card; card-behaviour's
    delete-key tests cover the deletion itself.
  - `harness`, flaky: "can delete text by line forwards with opt+CMD+delete",
    which presses Cmd+Delete straight after moving the caret, before Chrome
    reports the move; Koenig's result is what the caret one line lower
    gives. Koenig passes 0 of 3 runs and 9 of 10 alone, the playground 2 of 3.
- Kept five flaky entries that passed 3 of 3 in the comparison run: "Copy +
  paste link by selecting its (partial) content" (1 of 10 alone), "Copy and
  paste an inline element into a leaf node" (0 of 10), "Can create a link
  then replace it with plain text" and bold with the shortcut (7 of 10 each)
  and "Nested List › Can create a list containing inline blocks …" (10 of 10
  alone, but it failed full runs at 0.22.0).
- "Links › Can create a link then replace it with plain text #2" stays
  `lexical-bug`: the playground passes it 3 of 3 here but failed 1 of 3 at
  0.25.0, and Koenig passes 9 of 10 alone.
- Updated every `lexical-bug` entry to 0.29.0 and this run's counts, keeping
  hand-written notes.

Counts by initial check, before → after: likely-intentional 28 → 31,
likely-koenig-bug 7 → 7, lexical-bug 55 → 55, harness 14 → 14,
not-applicable 93 → 95; 197 → 202 entries.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1040 tests |
| kg-default-transforms unit and types | pass, 24 tests |
| kg-lexical-html-renderer unit and types | pass, 116 tests (stored documents included) |
| kg-html-to-lexical unit and types | pass, 43 tests |
| koenig-lexical unit (with typecheck) | pass, 207 tests |
| Lint, five packages | pass |
| koenig-lexical acceptance (all projects) | two final runs: 1143 passed, 196 skipped, no failures (stored documents included) |
| Lexical suite | 188 passed, 169 skipped |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |

An earlier full run during the stage failed only the known flakes: email
card "is removed when left empty" and bookmark "handles URL-like inputs".

### Outstanding

- **`dir` in card HTML.** Links and list items in card text and captions
  are now saved with `dir`. It matches paragraphs and is harmless for
  left-to-right text, but it is a change to stored post content; strip it
  in `cleanBasicHtml` if it isn't wanted.
- **Typeahead anchors.** The empty "Typeahead menu" listboxes are a Lexical
  behaviour still present in Lexical's main branch. They are invisible but
  screen readers can reach them, and Strict Mode leaks them in development.
- **Shift+Delete on macOS** with a card selected deletes the first character of the paragraph before
  the card, at 0.25.0 too. Koenig could treat it as Delete.
- **Pasting into single-paragraph editors.** A callout, a caption and a
  toggle heading keep only the first pasted paragraph
  (`RestrictContentPlugin`), so a pasted list after a paragraph is dropped,
  as before the upgrade.
- **Card editors pass key commands up.** Lexical sends a card editor's
  unhandled commands to the main editor at the same priority before the card
  editor's lower-priority handlers. Koenig's main-editor Backspace and Delete
  handlers return `true` whenever focus isn't on the main editor, which ends
  the command before a card editor's own rich-text handler runs, so the
  browser handles those keys in card editors. That predates the upgrade and
  worked in every test, but the new `DELETE_CHARACTER_COMMAND` handler had
  to check which editor dispatched the command.

## 0.29.0 → 0.38.2

Lexical 0.30 to 0.38 run each command listener with the editor it was
registered on and stop at the first listener that returns a truthy value
(0.30), match shortcut modifiers exactly (0.31), build `clone` and
`importJSON` for a node class that declares `getType` without them (0.33),
put `role` back on read-only content-editables (0.33), stop working out each
block's text direction (0.35), require a `<LexicalCollaboration>` provider
for collaboration (0.36), read a typeahead menu's `options.length` once an
option is highlighted (0.37) and keep an editor's selection when it loses
focus (0.38).

### Dependencies

- The `lexical` catalog group is at 0.38.2, and `pnpm why lexical` shows a
  single copy.
- `@lexical/react` 0.38.2 still imports `yjs` in its collaboration plugin and
  React's types in its declarations without declaring either, so its package
  extension stays, keyed to 0.38.2.
- `@lexical/headless` 0.36.2 added a dependency on `happy-dom` for its new
  `@lexical/headless/dom` entry, which Koenig doesn't use. With `happy-dom`
  in the install, pnpm resolved it as `vitest`'s optional peer and linked two
  copies of `vitest`, and `@tryghost/admin:test:types` failed on the browser
  commands Admin's acceptance tests declare. An override in
  `pnpm-workspace.yaml` (`'@lexical/headless>happy-dom': '-'`) removes the
  dependency, which also keeps `happy-dom` out of Ghost's production install.

### Code changes

- **Collaboration provider.** From 0.36 `useCollaborationContext()` throws in
  development builds without a `<LexicalCollaboration>` provider
  (facebook/lexical#7818), and `KoenigComposableEditor` and
  `KoenigNestedComposer` call it on every render. `KoenigComposer` now wraps
  its `LexicalComposer` in one, which card editors share, as Lexical's
  migration note says. Multiplayer stays. Checked by hand: two demo editors
  on `/multiplayer`, joined through a small WebSocket relay, see each other's
  typing in the main editor and in a callout's text, with no errors, at
  0.29.0 and 0.38.2 alike. No automated test covers multiplayer.
- **Listeners that returned promises (Lexical change).** From 0.30 Lexical
  treats any truthy return from a command listener as handled; before, a
  listener had to return `true` (facebook/lexical#7378). 28 Koenig listeners
  were `async`, so they returned a promise.
  - The emoji plugin's `KEY_DOWN_COMMAND` listener handled every key press
    in every editor, so no arrow key, Enter, Backspace, Escape or shortcut
    reached Lexical or Koenig: with the direction change below accounted
    for, 468 of 982 acceptance tests failed. It now looks a typed
    `:shortcode:` up in emoji-mart's data synchronously, and returns `true`
    only when it inserts the emoji. Its old `preventDefault()` after an
    `await` only worked because emoji-mart's search resolves in a microtask.
  - The card insert listeners did nothing asynchronous and are synchronous.
    The image plugin's `INSERT_MEDIA_COMMAND` listener returned a promise for
    every file, so a dropped video or audio file never reached the video or
    audio plugin.
  - `DRAG_DROP_PASTE` starts the upload and returns `true`.
- **Cards that redeclared `getType` (Lexical change).** From 0.33 Lexical
  gives a node class that declares its own `getType` but not its own `clone`
  or `importJSON` versions built from `new Klass()` and `updateFromJSON`.
  koenig-lexical's `CallToActionNode` and `ButtonNode` redeclared the
  `getType` they inherit, so every call to action and button card loaded
  with default values and lost its properties on every edit. The stored
  documents test caught it. The redeclarations are gone, and
  `cardNodes.test.ts` checks that every card with visibility keeps it
  through `importJSON` and `clone`.
- **Main-editor listeners and card editors (Lexical change).** From 0.30 a
  listener on the main editor runs with the main editor active when a card
  editor's command reaches it, where before it saw the card editor's state
  (facebook/lexical#7378). The listener's second argument, the dispatching
  editor, says where a command came from.
  - `KoenigCardWrapper`'s click listener told a click in a card's caption
    from a click on the card by looking the card up in the active editor.
    It now compares the dispatching editor; without that, clicking a code
    card's caption opened the code editor.
  - `KoenigBehaviourPlugin`'s two `KEY_DOWN_COMMAND` listeners on the main
    editor now ignore card editors' key presses, which the card editors'
    own copies of the plugin handle. Otherwise Ctrl+Q, Ctrl+L and the
    heading shortcuts in a card would also act on the main editor's
    selection.
  - A toggle's content, the only card editor that allows lists, relied on
    the main editor's `ListPlugin` acting on its state. `KoenigNestedEditor`
    now adds a `ListPlugin` when its editor has list nodes; without it Ctrl+L
    made no list there and Enter in an empty list item added another item
    instead of ending the list.
- **Emoji menu options.** From 0.37 `LexicalTypeaheadMenuPlugin` reads
  `options.length` once an option is highlighted (facebook/lexical#7899).
  The emoji plugin passed `null`, or emoji-mart's `undefined` for `:,`, which
  crashed the editor. Its results are always an array now.
- **Undo after a markdown shortcut.** `EmEnDashPlugin` queued an update,
  tagged `history-merge`, after every update. At 0.38.2 Lexical commits it
  together with the update a markdown shortcut queues, so the shortcut took
  the tag and undo merged it into the typing before it: undo after typing
  "## " to make a heading emptied the paragraph instead of leaving the "## ".
  The plugin now queues an
  update only when there are dashes to replace. 21 Markdown tests in the
  suite and a new headings acceptance test cover it. It also fixes "can
  undo/redo nested transformations", which the team had given the verdict
  `intentional` (see Outstanding).

### Earlier workarounds checked

- **Empty root.** The root transform from 0.22 stays: Lexical's 0.38.2
  playground still leaves an empty root after select-all and Backspace in a
  document that starts and ends with a decorator.
- **Emoji menu priority.** `COMMAND_PRIORITY_CRITICAL` on the emoji menu
  stays. Without it four emoji tests in card editors and captions fail at
  0.38.2.
- **Markdown shortcuts with escapes.** Lexical 0.31 reads backslash escapes
  when importing markdown (facebook/lexical#7476), but its shortcuts still
  ignore them while typing: `\*not italic*` still italicises. Koenig behaves
  the same at 0.29.0 and 0.38.2.

### Behaviour changes accepted in tests

- **Text direction (0.35, facebook/lexical#7727).** Lexical no longer works
  out a block's direction from its text. The editor renders every top-level
  block without a direction as `dir="auto"`, so the browser decides, and new
  blocks save `"direction": null`. Blocks loaded with a direction keep it.
  Card editors no longer write `dir` into the HTML they save: Arabic typed
  into a callout was saved as `<p dir="rtl">` at 0.29.0 and as `<p>` now.
  Post content outside cards never had `dir` in its rendered HTML. Koenig's
  `assertHTML` ignores `dir="auto"`, and 396 lines of expected HTML lost
  `dir="ltr"`. The node-transforms and paste tests that load JSON with
  `"direction": "ltr"` still expect it.
- **`role="textbox"` on read-only editors (0.33, facebook/lexical#7647)** is
  back, as before 0.17; 37 snapshots gained it.
- **Ctrl+Backspace and Ctrl+Delete on macOS (0.31, facebook/lexical#7443).**
  Lexical matches shortcut modifiers exactly, so on macOS these are no
  longer delete keys. With a card selected they do nothing; in text, Chrome
  still deletes a character for Ctrl+Backspace and nothing for Ctrl+Delete.
  Ctrl+H and Ctrl+D still delete a selected card. card-behaviour checks that
  both keys leave the card.
- **Selection on blur (0.38, facebook/lexical#7941).** The slash menu closed
  on a click in empty space inside it, because Lexical dropped the
  selection when the editor lost focus. It no longer does, so the menu
  stays open. "closes on click outside menu" clicked the middle of the page,
  which is inside the menu; it now clicks outside it, where the menu's
  mousedown handler closes it.

### New tests

- `card-editor-keys.test.ts` presses keys in a callout's text, a toggle's
  content and a code card's caption: Enter, Shift+Enter, Backspace, Delete,
  the arrow keys, Escape, Cmd+Enter, Cmd+B, Cmd+Z, Ctrl+L and list Enter and
  Backspace, the emoji menu's arrow keys, Enter and Escape, and `/` and `@`,
  which only the main editor's menus act on. All 17 pass at 0.29.0 and
  0.38.2; at 0.38.2 the two list tests failed before the `ListPlugin`
  change.
- Text transforms: undo after a heading shortcut leaves the typed shortcut.
- `cardNodes.test.ts` (unit): every card with visibility keeps it through
  `importJSON` and `clone`.

### Lexical suite sync

- `sync.ts` copied Lexical 0.38.2's tests. Every spec path still exists. The
  new ColumnLayout and DateTime specs and regression #7635 (pasting into an
  inline image's caption) test playground features and stay out.
- The adapter gained 0.38's helper changes: `IS_COLLAB_V1` and
  `IS_COLLAB_V2`, a numeric `isCollab` fixture, `SAMPLE_SVG_URL`,
  `getExpectedDateTimeHtml` as upstream has it, `insertDateTime` and
  `selectCellFromTableCoord` as unsupported actions, the new
  `wrapTableHtml`, and `pasteFromClipboard` pasting into the focused editor
  with an optional selector, as upstream.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig,
and Lexical's own 0.38.2 playground with the same specs three times each in
Chrome 158. Lexical's playground passes every test in the suite, including
all 60 it failed at 0.29.0, so no entry stays `lexical-bug`. To tell timing
from behaviour, the suite also ran against Koenig twice with
`PLAYWRIGHT_SLOWMO=25`, which waits 25 ms between Playwright actions.

- Reclassified the 47 `lexical-bug` entries that pass 2 of 2 slowed down
  as `harness`, flaky: their keys arrive before Chrome reports the caret
  move before them, as for "Can delete block elements" at 0.25.0. A
  person's next key comes after Chrome reports the move. Koenig failed most
  of them at 0.29.0 too; the playground no longer does.
- Reclassified the other seven `lexical-bug` entries:
  - `likely-intentional`: two autolink tests (no AutoLinkPlugin), two pastes
    of a top-level `<hr>` (Koenig's divider is a card) and #1384's pasted
    code block (Koenig's code card).
  - `harness`, flaky: "Paste a link into text", whose clipboard data uses
    the type `text`, which Lexical's LinkPlugin reads but no browser sends
    alone (Koenig reads `text/plain`), and the mid-paragraph link test that
    pastes Lexical's format in the playground's namespace.
  - `likely-koenig-bug`, flaky: "Copy + paste link by selecting its (partial)
    content". Koenig copies the link text correctly, but pasting it at the
    end of the paragraph changes nothing, at 0.29.0 too and with a 100 ms
    wait. It passes in full runs and fails 10 of 10 alone. Cause not found.
- Removed "can undo/redo nested transformations", which passes 3 of 3 runs
  and 10 of 10 alone since the `EmEnDashPlugin` change.
- Removed four entries for tests Lexical renamed or split, and added them
  under their new names: the autolink tests became 29 per-URL and 12
  per-address tests (`likely-intentional`), and two list tests had
  "mutliple" corrected.
- Added 20 more entries for tests new in 0.38.2:
  - `not-applicable`: eleven that use playground actions the adapter
    throws `UnsupportedPlaygroundAction` for (date pills, images, the
    markdown toggle, alignment), three that expect the playground's
    font-size import (facebook/lexical#7719), and the #7941 test, which
    focuses the playground's font size input.
  - `likely-intentional`: the two #7685 tests, which paste an `<hr>`, and
    the mutation test that checks for a `text` node where Koenig has
    `extended-text`.
  - `harness`, flaky: "can delete text by line forwards with control+K",
    which moves the caret and presses Ctrl+K straight away, as the
    opt+Cmd+Delete test does; Koenig passes 5 of 10 alone and 2 of 2
    slowed down.
- Updated the remaining flaky entries' counts.

Counts by initial check, before → after: likely-intentional 31 → 78,
likely-koenig-bug 7 → 7, lexical-bug 55 → 0, harness 14 → 64,
not-applicable 95 → 109; 202 → 258 entries.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1040 tests |
| kg-default-transforms unit and types | pass, 24 tests |
| kg-lexical-html-renderer unit and types | pass, 116 tests (stored documents included) |
| kg-html-to-lexical unit and types | pass, 43 tests |
| koenig-lexical unit (with typecheck) | pass, 222 tests |
| Lint, five packages | pass |
| koenig-lexical acceptance (all projects) | two final runs: 1208 passed, 206 skipped, and one known flaky failure each (floating toolbar "create link (with search)", then bookmark "handles URL-like inputs") |
| Lexical suite | 236 passed, 179 skipped |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests (with the `happy-dom` override; without it the types failed) |

Earlier full runs during the stage also failed the known email card "is
removed when left empty" flake.

### Outstanding

- **Right-to-left text in cards.** Card HTML no longer carries `dir="rtl"`
  for right-to-left paragraphs, so on a left-to-right site a callout,
  caption or other card text in Arabic or Hebrew is laid out left to right.
  Koenig could write `dir="auto"` on the blocks it saves from card editors,
  or keep this. It needs a decision.
- **Undo after markdown shortcuts.** The team set the verdict `intentional`
  on "can undo/redo nested transformations", where undo straight after a
  markdown shortcut also removed the characters typed before it. The cause
  was `EmEnDashPlugin`'s extra update, and Koenig now matches the playground
  there as it has for the other shortcuts since 0.22. If the old grouping is
  wanted, it needs its own code.
- **Ctrl+Backspace on macOS** no longer deletes a selected card, though it
  still deletes a character in text. Koenig could handle it for cards.
- **Clicking empty space in the slash menu** now leaves it open.
- **Timing-dependent suite tests.** 51 `harness` entries are flaky because
  the tests type faster than Chrome reports caret moves to Koenig. The
  playground no longer shows this at 0.38.2; the cause of the difference
  isn't known. Lexical 0.50 fixes a stale-selection bug that may remove it.
- **Partial link copy** ("Copy + paste link by selecting its (partial)
  content") pastes nothing in Koenig; cause not found.
- **Multiplayer** has no automated test. The check above used a relay
  written for it, since `y-websocket` 3 no longer ships a server.

## 0.38.2 → 0.45.0

Lexical 0.39 to 0.45 save an element's `textFormat` and `textStyle` only when
the element has no text of its own, but always for paragraphs (0.39), import
`dir` from HTML (0.44), delegate a nested editor's commands to an updating
parent asynchronously (0.43), call `$setTextContent`, which needs an active
editor, when exporting text to HTML (0.45), keep a block's type when
Backspace at its start removes an empty block before it (0.45), move the
selection with nodes moved between parents (0.45), and move triple-click
normalisation and the removal of empty inline elements out of the core into
extensions (0.45).

### Dependencies

- The `lexical` catalog group is at 0.45.0, and `pnpm why lexical` shows a
  single copy. The group gained `@lexical/extension`, which koenig-lexical
  now uses.
- `@lexical/react` 0.45.0 declares `yjs` as an optional peer
  (facebook/lexical#8366), so the package extension now only adds its
  undeclared `@types/react` peer.
- `@lexical/headless` 0.45.0 still depends on `happy-dom`, so the override
  that removes it stays.

### Code changes

- **Card HTML needs an active editor (Lexical change).** From 0.45 a text
  node's `exportDOM` sets its text through `$setTextContent`, which reads the
  active editor. Every card read its editors' HTML with
  `getEditorState().read()` and no editor, which then threw "Unable to find
  an active editor", so saving any card with a card editor failed. Cards and
  `HtmlOutputPlugin` now get the HTML from one function,
  `generateNestedEditorHtml`, which reads with `{editor}` as Lexical's docs
  require. The product, toggle, signup, header and call to action unit tests
  failed without it.
- **Right-to-left text in cards.** Lexical stopped working out a block's
  direction at 0.35, and since then card editors saved their HTML without
  `dir`: Arabic typed into a callout was saved as `<p dir="rtl">` up to
  0.29.0 and as `<p>` at 0.38.2, so on a left-to-right site it was laid out
  left to right. `generateNestedEditorHtml` now writes the direction of each
  top-level block's text, from Lexical's own `getTextDirection`, unless the
  block already has one. That is the HTML Koenig on 0.13.1 saved once a card
  had been edited (the stored callout in the 0.13.1 corpus has
  `<p dir="ltr">`); 0.13.1 dropped it again when a card's HTML was rewritten
  on opening, and Koenig now keeps it. An explicit direction rather than
  `dir="auto"` because email clients support `dir="rtl"` more widely. Cards
  that save only the inline content of their first block, such as image
  captions and header and signup titles, never kept a direction and still
  don't. A unit test (`test/unit/utils/nested-editors.test.ts`) and a
  nested-editors acceptance test cover it; the acceptance test fails without
  the change.
- **Triple click (Lexical change).** From 0.45 the core no longer trims a
  triple-click selection that runs into the start of the next block
  (facebook/lexical#8520). Lexical moved it into
  `NormalizeTripleClickSelectionExtension`, which `RichTextExtension`
  includes but `registerRichText`, and so `RichTextPlugin`, doesn't, though
  the changelog says it does; Lexical's main branch is the same. In Koenig a
  triple click selected the next block's start, so typing over a
  triple-clicked paragraph merged the next paragraph into it. Koenig's main
  editor and card editors are now built with `buildEditorFromExtensions`
  and that extension (`KOENIG_EDITOR_EXTENSIONS`), and `KoenigComposer`
  provides the editor to its plugins through `LexicalComposerContext`, as
  `LexicalComposer` did. Every plugin stays as it was, including
  `RichTextPlugin`; moving to `RichTextExtension` would also bring
  `NormalizeInlineElementsExtension` (see below) and is left for the
  extension migration after 0.54. Two new selection acceptance tests type
  over a triple-clicked paragraph in the main editor and in a toggle's
  content; both fail without the extension. The suite's "Can adjust triple
  click selection paragraph" and "… linebreak" tests failed at 0.45.0
  without it.
- **Paragraph `textFormat` (0.39, facebook/lexical#7971).** An element
  saves `textFormat` and `textStyle` only when it has no text node children,
  except a paragraph, which always saves them, copied from its first text
  node. A paragraph whose first text is bold saves `"textFormat": 1`. The
  stored documents test in `kg-lexical-html-renderer` now treats a
  paragraph's copy of its first text node's format and style as derived,
  like the defaults; 0.13.1 ignores both keys on load.
- **`dir` imported from HTML (0.44, facebook/lexical#8412).** Paragraphs,
  headings and list items take their direction from a `dir` attribute.
  Google Docs writes `dir="ltr"` on every block, so pasted or converted
  Google Docs content now saves `"direction": "ltr"`.
  `kg-html-to-lexical`'s Google Docs tests and the Google Docs paste test
  expect it. The main renderer ignores `direction`, and Admin's change
  detector already ignores it.
- **Test environment.** The at-link search node unit tests set
  `global.Node` beside `document` and `window`, because Lexical 0.45's
  `$setTextContent` reads it.

### Survey items checked, no change needed

- **Backspace at the start of a block (facebook/lexical#8493).** Koenig's
  Backspace handler still converts quotes, asides and top-level list items
  itself; headings fall through to Lexical, which now keeps the heading and
  removes an empty paragraph before it. The `backspace-behaviour` and
  `list-behaviour` acceptance tests pass, and so does Lexical's new
  "removes only the empty previous paragraph and preserves heading" test.
- **Selection following moved nodes (facebook/lexical#8501).** The aside's
  `collapseAtStart`, the list item branch of Koenig's Backspace handler and
  the denest transform all move nodes; the backspace, list and
  node-transforms acceptance tests, which check the caret afterwards, pass.
- **Empty inline elements (facebook/lexical#8497).** Only
  `RichTextExtension` registers `NormalizeInlineElementsExtension`;
  `registerRichText` doesn't, so Koenig's @-link node, which holds a
  zero-width non-joiner and the search node, and empty links during link
  editing are untouched. The @-link and linking acceptance tests pass. A
  move to `RichTextExtension` would need the @-link node to keep its
  content, as it does today, or the extension to be disabled.
- **Nested editor delegation (0.43, facebook/lexical#8308).** A command a
  card editor dispatches while the main editor is in an update now reaches
  the main editor in a later update. The listeners stage 6 changed compare
  the dispatching editor, which Lexical still passes. All 17
  `card-editor-keys` tests pass.
- **`data-lexical-indent`.** 0.45 exports an indented block with a
  `data-lexical-indent` attribute beside its padding. Koenig's card editors
  have no indentation, so card HTML only gets it for indented pasted
  content.

### Timing-dependent suite tests

At 0.38.2 51 suite tests were `harness`, flaky: they pressed keys before
Chrome had reported the caret move before them, and Lexical's playground
passed them while Koenig didn't.

- **Profiling.** A probe (types a sentence, then presses ArrowLeft,
  Shift+ArrowLeft, ArrowLeft and Backspace, and a letter, 15 times each)
  timed the listeners on each event in Koenig's demo and Lexical's 0.45.0
  playground. Koenig's keydown listeners take about 0.3 ms (playground
  1.3 ms), its `selectionchange` listeners about 0.4 ms (playground 21 ms,
  mostly its toolbar), and no timer, message or animation frame task ran
  between a key and its `selectionchange` in either. In both, Backspace's
  keydown arrived before the `selectionchange` of the ArrowLeft just before
  it. So Koenig does no slow work that delays Lexical; Chrome reports the
  move after the next key when Playwright sends keys back to back.
- **The playground fails too now.** Run as before, with no pause between
  actions, Lexical's own 0.45.0 playground failed 214 of 1311 runs (47 tests
  every time, 19 sometimes) with the same stale caret. Lexical has run its
  own tests with Playwright's `slowMo: 50` since 0.43 (facebook/lexical#8248),
  so with its own settings it passes all of them.
- **Change.** The `lexical-suite` project now waits 50 ms between actions
  as Lexical's config does (`playwright.config.ts`; `PLAYWRIGHT_SLOWMO`
  overrides it) and its tests time out after 60 seconds. All 51 timing
  entries pass 3 of 3 in the comparison run and 10 of 10 alone, and are
  removed. The adapter's wait in `assertSelection` stays.

### Lexical suite sync

- `sync.ts` copied Lexical 0.45.0's tests. Every spec path still exists.
  `TextDragDrop.spec.mjs`, new upstream, tests dragging text within a
  paragraph and is added. ComponentPicker, EquationNode and HTML test
  playground features, and regression #8153 runs only in WebKit; they stay
  out.
- The adapter gained 0.45's helper changes: an `ignoreDir` option for
  `prettifyHTML`, `assertHTML` and `wrapTableHtml` (which moves a table's
  `dir` to its wrapper as upstream now does), `dragMouse`'s `offsetEnd`,
  date pill formats in `getExpectedDateTimeHtml`, `resizeTableCell` as an
  unsupported action, and the `hasNestedTables`, `hasFitNestedTables` and
  `shouldDisableFocusOnClickChecklist` fixtures, which Koenig ignores.
  Upstream dropped `LEGACY_EVENTS`; the adapter still exports it as `false`.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig
and Lexical's own 0.45.0 playground with the same specs, both with the 50 ms
pause and in Chrome 158; also once without the pause, as at 0.38.2. Every
listed test that passed 3 of 3 was run 10 more times alone.

- Removed 51 entries that pass 10 of 10 alone: the 49 `harness` timing
  entries above and two `likely-koenig-bug`, flaky entries with the same
  cause, "Nested List › Can create a list containing inline blocks and then
  toggle it back to original state" and "Selection › toggle format at the
  start of paragraph to a different format persists the format".
- Added 12 entries for tests that are new in 0.45.0:
  - `likely-intentional`: four AutoLinks tests (no AutoLinkPlugin), the
    right-aligned list paste (Koenig removes list item alignment), and both
    TextDragDrop tests (Koenig's `DragDropPastePlugin` inserts dropped HTML
    at the selection, not where it is dropped).
  - `not-applicable`: the IME typeahead menu, two checklist tests and the
    collapsible navigation test, which use playground actions the adapter
    throws `UnsupportedPlaygroundAction` for.
  - `harness`: "Pressing Enter scrolls new caret above the on-screen
    keyboard". Lexical 0.45 compares the caret with the visual viewport only
    when the page itself scrolls, and Koenig's demo scrolls the editor in an
    element of its own.
- Recorded this stage's counts on the three remaining flaky entries. With
  the pause all three fail every run. Without it, "Copy + paste link by
  selecting its (partial) content" passed 3 of 3 in the comparison run, as
  it passed full runs before; its cause is still not found.

Counts by initial check, before → after: likely-intentional 78 → 85,
likely-koenig-bug 7 → 5, harness 64 → 16, not-applicable 109 → 113;
258 → 219 entries.

### Admin

- Admin's change tracker compares a post with what a hidden Koenig instance
  saves after loading it, and `clients/admin/src/editor/engine/__fixtures__`
  records that for a set of old documents. Two of them hold card HTML, which
  now has `dir="ltr"` on each paragraph; their recorded states were updated.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1040 tests |
| kg-default-transforms unit and types | pass, 24 tests |
| kg-lexical-html-renderer unit and types | pass, 116 tests (stored documents included) |
| kg-html-to-lexical unit and types | pass, 43 tests |
| koenig-lexical unit (with typecheck) | pass, 227 tests |
| Lint, five packages | pass |
| koenig-lexical acceptance (all projects) | two final runs: 1278 passed with 2 known flaky failures (email card "is removed when left empty", emoji picker "emojis retain text formatting on menu insert"), then 1280 passed; 160 skipped |
| Lexical suite | 304 passed, 133 skipped |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests (after updating two fixtures, see Admin) |

### Outstanding

- **`dir` in card HTML.** Every card paragraph with letters now saves a
  direction, `dir="ltr"` for most posts, and opening a post rewrites its
  cards' HTML with it. This is what Koenig saved for edited cards up to
  0.29, but it is a change to stored content that every post with a card
  will show on its next save.
- **Captions and titles** that cards save without their paragraph (image
  captions, header, signup and product titles, toggle headings) have no
  direction. Their renderers would need `dir="auto"` or the saved direction
  on the element that holds them.
- **Extension migration.** `KoenigComposer` and card editors are now built
  from extensions but still register rich text, lists, links and history
  through the React plugins. Lexical adds behaviour only to extensions now
  (triple click, empty inline elements, click after the last block), so each
  later stage should check the changelog for more of it.
- **Mobile on-screen keyboard.** Lexical 0.45 keeps the caret above an
  on-screen keyboard only when the page itself scrolls. Admin scrolls the
  editor inside an element, so on a phone the caret can still end up under
  the keyboard after Enter.
- **Dragging text inside the editor** does nothing in Koenig, because
  `DragDropPastePlugin` inserts dropped HTML at the selection, which is the
  dragged text. That predates the upgrade; Lexical's new TextDragDrop tests
  only show it.
- **Partial link copy** ("Copy + paste link by selecting its (partial)
  content") still pastes nothing in Koenig; cause not found.

## 0.45.0 → 0.49.0

Lexical 0.46 to 0.49 make traversal methods return the base node type
(0.46), resolve the root element to the root node in
`$getNearestNodeFromDOMNode` (0.46), mark the line break the editor adds to an
empty block with `data-lexical-managed-linebreak` (0.46), give a read-only
content-editable `tabindex="-1"`, measure what Backspace and Delete remove
from the caret Lexical last read rather than by extending the browser's
selection (0.47), add line navigation next to block decorators (0.47), turn a
list item into a paragraph on Backspace at its start in the list plugin
(0.48), and move the built-in nodes to `$config()` (0.49). 0.49 also marks
every node of a freshly parsed state dirty when the state is set, so every
transform runs on a document as it loads.

### Admin: opening an older post

The 0.45.0 step made card editors save each paragraph with a `dir`, and 0.39 copies a
paragraph's first text format into `textFormat`, so opening a post saved by
Koenig on 0.13.1 changes its document. Admin's change tracker compares the
visible editor with what its hidden Koenig instance saves after loading the
same post, and the hidden instance makes the same changes, so the post is not
marked changed. A new Admin acceptance test (`editor-save.acceptance.test.tsx`)
opens each document of the 0.13.1 corpus in Admin's editor and checks that
nothing is saved, the unsaved-changes prompt stays off and the status stays
"Draft - Saved", at 0.45.0 and 0.49.0. Five of the seven documents change on
load; with the baseline comparison turned off, those five fail. No fix was
needed. The test helpers gained `fakeImage`, so the header card can measure its
background image instead of rejecting a promise.

### Dependencies

- The `lexical` catalog group, `@lexical/extension` included, is at 0.49.0,
  and `pnpm why lexical` shows a single copy.
- `@lexical/react` 0.49.0 still uses React's types without declaring them, so
  its package extension stays, keyed to 0.49.0. `@lexical/headless` still
  depends on `happy-dom`, so the override that removes it stays.

### Code changes

- **HTML import for Koenig's nodes (Lexical change).** 0.49 ports the built-in
  nodes to `$config()`, and their static `importDOM` is no longer for callers:
  its type is optional, and it is only set once Lexical has read the class's
  config. `ExtendedTextNode`, `ExtendedHeadingNode` and `ExtendedQuoteNode`
  called the base class's `importDOM` to copy and patch its importers. Every
  editor that registers a replacement also registers the class it replaces,
  so Lexical already collects the base importers; Koenig's nodes now declare
  only what they add. `ExtendedHeadingNode` imports Word's
  `<p role="heading" aria-level>` and `ExtendedQuoteNode` its blockquotes, as
  before. `ExtendedTextNode` reads a span's formats itself: Lexical only
  applies the nearest span's formats to the text inside it, and Word puts a
  run's formats, partly as `Strikethrough` and `Highlight` classes, on an
  outer span around an unstyled inner one, so the importer reads a span's own
  style and classes and its parent's. It used to patch Lexical's span
  conversion and add the parent's bold, italic, underline and classes; it now
  covers the same set, plus the parent's strikethrough, subscript and
  superscript styles. New kg-html-to-lexical tests (`test/sources/word.test.ts`)
  cover Word runs with each format and with all of them, the `Strikethrough`
  class without a style, subscript and superscript, Word headings, and Google
  Docs spans and titles.
- **Rendering stored documents (Lexical change).** From 0.49 `setEditorState`
  marks every node of a freshly parsed state dirty, so every node transform
  runs on the document. The renderer set the parsed state on its editor to
  run the transform that removes @-link nodes, so it also ran `ListNode`'s
  own transform, which merges adjacent lists of the same type: the stored
  `lists` document rendered its separate lists as one, and an ordered list
  that starts at 3 lost its `start`. The renderer now removes @-link nodes
  while it parses the document (`parseEditorState`'s update function and a
  new `$removeAtLinkNodes` in kg-default-transforms), never sets the state,
  and renders from the parsed state with `editorState.read(…, {editor})`.
  The stored-documents test caught it.
- **ArrowUp next to a card (Lexical change).** From 0.47 Lexical's rich text
  ArrowUp and ArrowDown handlers check whether the caret is on the line next
  to a block decorator by moving the browser's selection a line and back
  (facebook/lexical#8775). That resets the column the browser keeps for line
  moves, so ArrowUp through a paragraph after a card jumped to the start of a
  line. Koenig already decides card selection for these keys itself; when the
  caret moves within a block next to a card, its handlers now let the browser
  move it. The card-behaviour test "moving through paragraph with breaks to
  card" failed 5 of 5 without it; a new ArrowDown test, which keeps the column
  through a paragraph before a card, failed 2 of 10 without it.
- **`$getNearestNodeFromDOMNode` (Lexical change, 0.46).** The root element
  now resolves to the root node. `DragDropReorderPlugin` drops cards before or
  after the node it resolves from the root element's children; it now refuses
  a drop whose target is the root or missing. `KoenigBehaviourPlugin`'s click
  handler for the space above a card checks it found a card. The floating link
  toolbar already only acts on links.
- **List Backspace.** 0.48's list plugin turns a top-level list item into a
  paragraph on Backspace at its start, splitting the list, and outdents a
  nested one (facebook/lexical#8829). Koenig's Backspace handler did the
  first itself, in two branches (an empty item and a populated one); both are
  gone. Lexical's handler walks up through first children to the list item,
  so a list item that starts with a link is still handled. The list,
  backspace and card-behaviour acceptance tests and the email editor's list
  test pass.
- **Traversal types (0.46).** `denest.ts` assigned `getParentOrThrow()` to a
  variable typed as the transform's node type; it is now an `ElementNode`.
  kg-default-transforms also had two ambient `declare module
  '@tryghost/kg-default-nodes'` files from before kg-default-nodes had types,
  which hid its real exports; they are gone. No other package needed a change:
  the strict packages and koenig-lexical's typecheck pass.

- **Text dropped from outside the editor.** Lexical 0.49's new TextDragDrop
  test drags plain text from an element outside the editor with a real
  mouse drag, and Koenig dropped nothing. `DragDropPastePlugin` cancels
  `dragover` so the caret stays put, which also stops the browser inserting a
  drop itself, and its drop handler only inserted HTML. It now inserts plain
  text too, at the caret, as it does HTML. This predates the upgrade. A new
  `DragDropPastePlugin` acceptance test drags text in from outside the editor;
  it fails without the change. Changeset: `drop-plain-text.md`.

### Behaviour changes accepted in tests

- **Legacy node types (Lexical bug, 0.49 only).** 0.49 builds `importJSON`
  for the ported built-in nodes as `new Klass().updateFromJSON(json)`, which
  skips registered node replacements, so stored `text`, `heading` and `quote`
  nodes load as Lexical's own classes and save under the same types instead
  of becoming `extended-text`, `extended-heading` and `extended-quote`.
  Lexical 0.50 applies replacements on load again (facebook/lexical#9061).
  Both renderers handle both types, and `TextNode` transforms registered with
  `withKlass` reach both. Four tests map the old types to the new before they
  compare, each with a note to remove it at 0.50: the stored-documents tests
  in kg-lexical-html-renderer and koenig-lexical, Admin's after-load corpus
  test, and kg-default-transforms' "registers all transforms", whose expected
  heading type is `heading` for now.
- **Transforms on load (0.49).** Setting a freshly parsed state runs every
  node transform. In the editor that was already true of Koenig's own
  transforms, which register after the document loads; the node-transforms
  tests that load a paragraph holding a card through `setEditorState` no
  longer show the stray empty paragraphs the old reconcile left in the DOM.
- **`tabindex="-1"` on read-only editors.** Lexical gives a read-only
  content-editable `tabindex="-1"`, so 38 lines of expected HTML gained it on
  card editors that aren't being edited. The main editor keeps focus when the
  document becomes read-only, so the read-only test that checks Enter can't
  pick a link search result now moves focus away before pressing Enter.
- **Managed line breaks (0.46).** The `<br>` that keeps an empty block
  selectable carries `data-lexical-managed-linebreak="true"` in the editor's
  DOM. Koenig's `assertHTML` ignores it, as it ignores `dir="auto"`; the
  Lexical suite compares it, as upstream does. `$generateHtmlFromNodes` at
  0.49 doesn't write it, so card HTML is unaffected: a new
  `generateNestedEditorHtml` unit test checks that line breaks and empty
  paragraphs are saved as plain `<br>`s, ready for 0.50, which exports a
  managed `<br>` for empty blocks.
- **Backspace and Delete straight after a caret move (0.47).** Lexical now
  measures what Backspace and Delete remove from the caret it last read,
  without extending the browser's selection (facebook/lexical#8774). Chrome
  reports a caret move a few milliseconds after the key, so a test that
  presses Backspace straight after arrow keys deleted at the old caret. A
  person's next key comes later. Five card-behaviour and email editor tests
  now wait for the move to be read (`waitForSelectionRead`, shared with the
  suite's adapter) before deleting.

### Survey items checked, no change needed

- **`data-lexical-managed-linebreak` in stored HTML.** Not written by HTML
  export at 0.49 (see above).
- **Copying a node selection with an element (0.46).** Koenig's cards are
  decorators, so copying a selected card is unchanged; the card copy tests
  pass.
- **`LexicalCommand` is invariant (0.49).** The strict packages and
  koenig-lexical's typecheck pass without changes.
- **IME in text entities (0.47).** Segmented text nodes switch to normal mode
  while composing. TK nodes are normal text entities and the @-link search is
  plain text, so neither is segmented. New acceptance tests compose text
  after a TK, before a TK and into a TK (it ends the TK), and compose an
  @-link search; all pass.
- **Composing into Koenig's text (Lexical bug, 0.47 to 0.52).** When a
  composition ends, Lexical replaces the composed node with a new `TextNode`
  if its class is a subclass (`$cleanupComposedSubclass`). Every Koenig text
  node is an `ExtendedTextNode`, so each composition ends by replacing the
  node with a new one of the same text, which history records as its own
  step: after typing with an input method, the first undo changes nothing
  visible. Lexical 0.53 keeps the composed node (facebook/lexical#9291). The
  suite's two History IME tests are listed as `lexical-bug` until then.
- **Empty root.** Lexical 0.49 no longer leaves an empty root after deleting
  a document that starts and ends with cards: the selection test passes
  without Koenig's root transform. The transform stays for now, because
  registering it marks the root dirty, which gives every loaded document an
  update, and Admin's change tracker waits for that report from both editor
  instances: without it, a post holding only cards never reports, and
  `koenig-post-editor.load.test.tsx` fails for the old visibility documents.
  Removing it needs Koenig to report a loaded document on purpose.
- **Emoji menu priority and the triple-click extension** are still needed:
  four emoji tests fail without `COMMAND_PRIORITY_CRITICAL`, and
  `registerRichText` still doesn't normalise a triple click.

### Lexical suite sync

- `sync.ts` copied Lexical 0.49.0's tests. Every spec path still exists. New
  specs about named slots (CardSlot, PullQuoteSlot, ReviewSlot,
  SlotCollabConvergence, SlotHostArrowEscape), ruby annotations, the
  SelectBlock extension and shadow DOM test playground features and stay out.
- The adapter gained 0.49's helper changes: `advanceHistoryClock` (Koenig's
  `HistoryPlugin` keeps its clock to itself, so it waits out the 1000 ms
  merge window, as upstream's tests did before), `freezeCollabUndoGrouping`
  as a no-op, `waitForTypeaheadMenuOption` as an unsupported action, the IME
  helpers `imeCompose`, `HIRAGANA_SUSHI`, `HIRAGANA_MOJIA` and
  `typeSushiMojia` as upstream has them, and `wrapTableHtml`'s second wrapper
  element.
- **Control.** Lexical's 0.49.0 playground wasn't run: installing the
  playground's dependencies in the `lexical-0490` clone was refused by the
  session's permission check. New entries give Koenig's counts and say the
  playground wasn't run; the comparison used the 0.45.0 control.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig
and compared with the 0.45.0 playground run. No listed test passes now. Added
15 entries for tests that fail and are new or changed in 0.46 to 0.49:

- `likely-intentional`: two Unicode autolink tests (no AutoLinkPlugin), the
  divider card ArrowUp and click-between-decorators tests (Koenig selects
  cards itself), and "dropping inside the source range is a no-op" (Koenig
  cancels `dragover` over text so drops go to the caret).
- `harness`: five "via pasting Lexical text" link tests, which upstream
  skipped until 0.49 and which paste Lexical's format in the playground's
  namespace, as the existing mid-paragraph entry does.
- `not-applicable`: the shadow root ArrowDown test (a collapsible) and the
  changed inline element selection test, which clicks the playground's UI.
- `lexical-bug`: the two History IME tests (see "Composing into Koenig's
  text").

"Native drop of text from a non-Lexical drag source inserts it" failed too and
passes since the drop fix.

Counts by initial check, before → after: likely-intentional 85 → 90,
likely-koenig-bug 5 → 5, lexical-bug 0 → 2, harness 16 → 21, not-applicable
113 → 115; 219 → 233 entries.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1040 tests |
| kg-default-transforms unit and types | pass, 25 tests |
| kg-lexical-html-renderer unit and types | pass, 116 tests (stored documents included) |
| kg-html-to-lexical unit and types | pass, 50 tests (7 new Word and span format tests) |
| koenig-lexical unit (with typecheck) | pass, 228 tests |
| Lint, five packages | pass |
| koenig-lexical acceptance (all projects) | two final runs: 1302 passed with 1 known flaky failure (email card "is removed when left empty"), then 1299 passed with 4 known flaky failures (that test, bookmark "handles URL-like inputs" twice, emoji picker "emojis retain text formatting on menu insert"); 152 skipped |
| Lexical suite | 321 passed, 125 skipped |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |
| Admin acceptance: editor save, leave guard and editor specs | pass, 136 tests (7 new) |

### Outstanding

- **Legacy node types** load as Lexical's own classes until 0.50; four tests
  map them, each marked for removal at 0.50.
- **Undo after composing** takes an extra step until Lexical 0.53
  (facebook/lexical#9291).
- **Empty root transform** is no longer needed for its own purpose but gives
  Admin its load report (see above). Removing it needs a decision on how
  Koenig reports a loaded document.
- **Lexical's ArrowUp/ArrowDown probe** is still in Lexical's main branch;
  Koenig bypasses it only next to cards. Report it upstream?
- **Control.** The 0.49.0 playground wasn't run (permission check). The new
  entries' initial checks rest on reading Lexical's code and changelog.
- **Read-only focus.** The main editor keeps focus while read-only
  (`tabindex="-1"`), so keys pressed while read-only, or right after editing
  is allowed again, reach the editor.

## 0.49.0 → 0.51.0

Lexical 0.50 and 0.51 publish ES modules only (0.51), apply registered node
replacements when importing JSON again (facebook/lexical#9061), check stored
values against each built-in node's JSON schema, end a block's exported HTML
with a marked `<br>` after a trailing line break (#8765), put a zero-size
`<img>` outside a card that starts or ends a block (#8922), show the block
cursor before any block decorator (#8888), leave a quote alone for the
heading and list shortcuts (#7407), collapse a select-all delete to an empty
paragraph (#8884), and stop ignoring a caret move after a selection the
editor applied itself (`selectionChangeFromDOMUpdatePoints`).

### Dependencies

- The `lexical` catalog group, `@lexical/extension` included, is at 0.51.0,
  and `pnpm why lexical` shows a single copy.
- `@lexical/react` 0.51.0 still uses React's types without declaring them, so
  its package extension stays, keyed to 0.51.0. `@lexical/headless` still
  depends on `happy-dom`, so the override that removes it stays.

### ES modules only (0.51)

Lexical's packages are now `"type": "module"` with no CommonJS build. Ghost
Core loads the CommonJS builds of kg-default-nodes, kg-default-transforms,
kg-lexical-html-renderer and kg-html-to-lexical with `require()`, and those
`require('lexical')`. Node's `require()` of ES modules handles that: it is on
without a flag or a warning in every Node version Ghost supports (`^22.23.5 ||
^24.22.3 || ^26.13.1`), and Lexical's ES modules have no top-level `await`, the
one thing it can't load. Nothing in the Koenig packages or Core changed.

- **Why not load the ES builds from Core, or drop the CommonJS builds.**
  Either is a bigger change than the upgrade needs: Core is CommonJS, so it
  would need `import()` at every call site, or a CommonJS-to-ESM move. With
  ES-only Lexical every consumer, CommonJS or ES, now shares one Lexical
  instance, which removes the dual-package hazard the 0.14 notes describe.
  Dropping the CommonJS builds stays a follow-up after 0.54, as the survey
  proposed.
- **Checked.** A plain `node` process (no test runner) `require`s all four
  CommonJS builds without warnings under `NODE_ENV=production`, converts HTML
  to Lexical and renders it. Ghost booted with `pnpm dev:up` and served its
  site and posts. The Admin API end to end: `posts.test.ts` and `pages.test.js`
  create posts and pages with Lexical and with HTML (`?source=html`) through the
  Admin API on a booted Ghost with MySQL, `email-previews.test.js` renders the
  email HTML of a Lexical post, and `rendered-content.test.js` loads rendered
  posts on the front end; with every other database test that mentions
  Lexical, 47 files and 1041 tests pass. Creating a post on the dev server
  itself needed signing in with the owner's real password, which an agent
  doesn't enter, so the database tests stand in for it. Ghost's unit tests,
  which cover Lexical rendering and HTML conversion, pass.

### Code changes

- **Card HTML with a trailing line break (Lexical change).** From 0.50
  `$generateHtmlFromNodes` ends a block whose last child is a line break with a
  second `<br data-lexical-managed-linebreak="true">`, because a `<br>` that
  ends a block doesn't render. `generateNestedEditorHtml`, which every card
  uses to save its editors' HTML, removes the attribute and keeps the `<br>`,
  so a line break typed at the end of a callout's or caption's text now shows
  on the site as it does in the editor; before, the site dropped it, and so did
  the editor when it reopened the card. Lexical's HTML import drops the last
  `<br>` of a block, so the saved HTML loads back to the same document. Two
  unit tests cover it: the 0.49 test that empty paragraphs and line breaks
  save as plain `<br>`s, and a new one for the trailing break, which failed
  before the change. The renderer output and the stored-documents tests are
  unchanged.
- **Heading tags outside h1-h6 (Lexical change).** 0.51's `HeadingNode` schema
  loads a tag outside h1-h6 as h1. kg-lexical-html-renderer renders such a
  heading as h2 (the November 2026 fix for invalid heading tags), so
  `ExtendedHeadingNode.updateFromJSON` now loads one as h2; stored `heading`
  nodes reach it through the node replacement. An `h7` tag, which the renderer
  used to keep, is now h2 as well: Lexical's node can't hold it. New
  kg-default-nodes tests (`extended-heading.test.ts`) load both types with
  valid and unknown tags; the renderer's two invalid-tag tests now render with
  Ghost's nodes, as Core does.
- **"# " at the start of a quote (Lexical change).** From 0.50 Lexical's
  heading and list shortcuts leave a quote alone, because replacing it would
  lose the quote (#7407). Koenig's quote is a block type like a heading, and
  its headings test expects "# " at the start of a quote to make a heading, so
  `MarkdownShortcutPlugin` wraps Lexical's `HEADING` transformer to do that.
  The list shortcuts in a quote now stay text; nothing tested them.
- **Decorator boundary anchors (Lexical change).** The `<img
  data-lexical-decorator-boundary>` Lexical puts beside a first or last card
  is a child of the editor's root element. `DragDropReorderPlugin` treated
  every root child as a drop target, and the drag handler took the first
  child's top margin for its drop indicator; both now skip the anchor.
  Koenig's `assertHTML` ignores the anchor and `assertSelection` doesn't count
  it in paths and offsets, as upstream's helpers do; tests that looked up
  `img` on the page now look in the image card.
- **Backspace and Delete at the edges of a card's text.** Lexical measures
  what Backspace and Delete remove by moving the browser's caret. In a card
  editor at the start or end of its text, that move leaves the card for the
  main editor: the main editor took the selection, and the next letters typed
  in the card were lost. At 0.49.0 this happened with text before or after the
  card, and for Delete with the card first. From 0.50 the decorator boundary
  anchor gives the caret somewhere to go beside a card that starts the
  document too, so card-editor-keys' "Backspace in empty text keeps the card"
  failed 7 of 10 runs. `KoenigNestedEditorPlugin` now treats a deletion
  forwards at the end of a card's text, or backwards at the start of a
  paragraph that starts it, as having nothing to remove; a list item, quote or
  heading there still turns into a paragraph through Lexical. New
  card-editor-keys tests cover Delete in empty text, both keys at the edges of
  text, and both keys in a callout after a paragraph; all failed before.
  Changeset: `card-text-edge-delete.md`.
- **Renderer errors (regression from the 0.49 step, found by the database
  tests).** The 0.49 step stopped the renderer setting the parsed state on its
  editor. Lexical's `setEditorState` had rejected an empty state, which is what
  parsing gives for a document that doesn't parse (Lexical passes the error to
  the editor's `onError`, which does nothing by default) or that has no blocks.
  So Core saved a post with `{"notLexical": true}` as its Lexical, and an
  import whose mobiledoc converted to no blocks saved a blank post, instead of
  rejecting them as invalid. `render()` now rejects both, passing a parse
  error to `onError` first. New renderer tests cover both; Core's
  "Errors with an invalid lexical state object" and importer "does not blank a
  post whose mobiledoc sections are all unsupported" pass again (both failed
  at 0.49.0).
- **`registerUpdateListener` return values (0.50 types).** No update or
  mutation listener returns a value. `PlusCardMenuPlugin` passed its effect's
  dependency list to `registerUpdateListener` instead of `useEffect`, so it
  registered a new listener on every render; fixed.

### Behaviour changes accepted in tests

- **Stored node types (0.50, #9061).** Stored `text`, `heading` and `quote`
  nodes load as `ExtendedTextNode`, `ExtendedHeadingNode` and
  `ExtendedQuoteNode` again. The four mappings the 0.49 step added are gone:
  both stored-documents tests, Admin's `after-load.test.tsx` and
  kg-default-transforms' "registers all transforms" pass without them.
- **Schema defaults on load (0.50, 0.51).** A stored value outside a built-in
  node's schema loads as the default: kg-default-transforms' denest test,
  whose input has `mode: 0` and no `direction`, now saves `mode: "normal"` and
  `direction: null`.
- **`undefined` fields (0.51).** `toJSON()` writes `textFormat` and
  `textStyle` keys with `undefined` values on elements that don't save them,
  the root included. `JSON.stringify` drops them, so stored documents are
  unchanged; kg-html-to-lexical's tests compare the stringified output.
- **Key order (0.51).** Exported JSON puts schema fields such as `tag`,
  `textFormat` and `textStyle` before `type`. Tests that compared Lexical JSON
  as a string (two Core input serializer tests, the v1 importer test and
  koenig-lexical's `assertRootChildren`) now compare parsed JSON. Two Core
  Admin API snapshots gained `textFormat` and `textStyle` on paragraphs
  converted from HTML, which Lexical has written since 0.14; the database
  suites weren't part of earlier steps' checks.
- **Block cursor (0.50, #8888).** Lexical now shows its block cursor before a
  card whenever the caret sits on the root before it, not only when nothing
  or another card comes first. Clicking into the editor after a card drag
  gave that caret for a moment, before Chrome reported the click; the
  drag-and-drop tests wait for the click to be read. Koenig's theme has no
  block cursor style, so it is invisible, and Lexical hides the caret while
  it shows.

### Earlier workarounds checked

- **Waits for Chrome to report a caret move.** 0.50's
  `selectionChangeFromDOMUpdatePoints` fix stops Lexical ignoring the move
  after a selection it applied itself; it doesn't make Chrome report a move
  before the next key. Without `waitForSelectionRead`, the five card-behaviour
  and email editor tests that delete after arrow keys fail 10 of 10 runs each.
  Without the adapter's wait in `assertSelection`, the suite failed 2 tests in
  3 runs ("Copy + paste in front of or after a link", "Copy and paste an inline
  element into a leaf node"). Lexical's own 0.51.0 config still uses `slowMo:
  50`. All three stay.
- **Caret moves after a click.** Two card-behaviour tests flaked at 0.51.0:
  "moving through paragraph to card" failed 4 of 120 runs alone (0 of 120 at
  0.49.0), and "keeps the caret's column moving through a paragraph before a
  card" 5 of 30 (2 of 30 at 0.49.0). Event traces show the arrow keys arriving
  before Chrome reported the click, so Koenig decided with the caret Lexical
  had before the click; in the first test Koenig selected the card, and then
  Lexical read the caret Chrome reported late and replaced the card selection
  with a caret before the card. Why 0.49.0 never did that in 120 runs isn't
  pinned down. Both tests now wait for the click to be read and pass 240 of
  240 and 30 of 30.
- **Empty root transform, emoji menu priority, triple-click extension:**
  unchanged from 0.49 (still needed for Admin's load report, four emoji tests
  and `registerRichText` respectively).

### New tests

- `selection.test.ts`: select-all followed by Backspace, Delete or cut, in a
  document that starts with a heading, a quote or a list, leaves one empty
  paragraph, and typing makes a paragraph. 7 of the 9 fail at 0.49.0, which
  left an empty heading, quote or list item (#8884).
- `card-editor-keys.test.ts`: Backspace and Delete at the edges of a callout's
  text, empty or not, and after a paragraph.
- Unit tests for the trailing line break in card HTML, heading tags on load,
  and the renderer rejecting a document that doesn't parse or has no blocks.

### Lexical suite sync

- `sync.ts` copied Lexical 0.51.0's tests. Every spec path still exists. New
  upstream: `SelectAllDelete.spec.mjs`, about clearing a document, is added
  and passes; `ClickableLinks.spec.mjs` tests the playground's link editor and
  clickable-link plugin and stays out.
- The adapter gained 0.51's helper changes: `waitForCollabFrame` and
  `reloadCollabFrame` as unsupported actions (Koenig's demo has no
  collaboration mode), and decorator boundary anchors removed from compared
  HTML and from selection paths, as upstream.
- **Control.** Lexical's 0.51.0 playground ran this time (its dependencies
  installed in `scratchpad/lexical-0510`), on Chrome 158 with Lexical's 50 ms
  pause, three runs each: it passes every test in the suite.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig
and compared with the 0.51.0 playground. No listed test passes now.

- Added 11 entries for tests new in 0.50 and 0.51: ten "Checklist space key"
  tests (`not-applicable`, Koenig has no check lists) and "Shows block cursor
  before a horizontal rule preceded by a paragraph" (`likely-intentional`:
  Koenig shows the block cursor too, but its divider is a card).
- The seven 0.49 entries whose playground run was missing now record the
  0.51.0 control (playground passes, Koenig fails), and the three flaky entries
  record this run's counts.
- The two History IME entries stay `lexical-bug`: the playground passes them
  because its text nodes are plain `TextNode`s, and the bug only replaces
  subclasses; Lexical 0.53 fixes it.

Counts by initial check, before → after: likely-intentional 90 → 91,
likely-koenig-bug 5 → 5, lexical-bug 2 → 2, harness 21 → 21, not-applicable
115 → 125; 233 → 244 entries.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1044 tests |
| kg-default-transforms unit and types | pass, 25 tests |
| kg-lexical-html-renderer unit and types | pass, 119 tests (stored documents included) |
| kg-html-to-lexical unit and types | pass, 50 tests |
| koenig-lexical unit (with typecheck) | pass, 229 tests |
| Lint, five packages | pass |
| koenig-lexical acceptance (all projects) | two final runs: 1328 passed with 1 known flaky failure each (email card "is removed when left empty"); 162 skipped |
| Lexical suite | 334 passed, 135 skipped |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Ghost database tests that mention Lexical (e2e-api, e2e-frontend, integration) | pass, 47 files, 1041 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |
| Admin acceptance: editor save, leave guard, editor, post editor and boundary cards specs | pass, 140 tests |

Two earlier full runs failed card-editor-keys "Backspace in empty text keeps
the card" (fixed above) and the known flakes: bookmark "handles URL-like
inputs", email card "is removed when left empty" and emoji picker "can put
emojis back to back without spaces".

### Outstanding

- **Heading tags above h6** now render as h2; the renderer kept `h7` before.
  Lexical's heading node can't hold one, so keeping it would need Koenig's own
  heading node. Decide whether h2 is right.
- **List shortcuts in a quote** ("- ", "1. ") now leave the text as typed,
  following Lexical; "# " still makes a heading. Decide whether lists should
  match headings.
- **Invisible block cursor.** Lexical hides the caret while its block cursor
  shows, and Koenig's theme doesn't style the cursor, so a caret on the root
  before a card is invisible. Koenig selects cards itself, so a person rarely
  sees it, but the theme could style `blockCursor`.
- **Ghost's database suites** found two regressions from the 0.49 step that
  its checks missed. They should be part of every later step's checks.
- **Keys before Chrome reports a click or caret move** still change what
  Koenig does; the waits in tests stand for a person's pace.

## 0.51.0 → 0.53.0

Lexical 0.52 and 0.53 run `SELECTION_CHANGE_COMMAND` before reconciliation
(0.52), read the browser's caret on the keydown of an arrow key, Backspace,
Delete, Enter or Tab instead of waiting for `selectionchange` (#9283), keep a
composed `TextNode` subclass instead of replacing it (#9291), drop `role` and
the other text box ARIA attributes from a read-only `ContentEditable`
(#9270), and remove `getCommonAncestor` and the deprecated type arguments of
node traversal (#9238, #9479).

This step was meant to end at 0.54.0, the latest release. Lexical 0.54.0 was
published on 2 December 2026, and the repository's `minimumReleaseAge` of three
days keeps it out of installs until 5 December 16:48 UTC, so this step stops
at 0.53.0. The items that only 0.54 provides are listed under Outstanding.

### Dependencies

- The `lexical` catalog group, `@lexical/extension` included, is at 0.53.0,
  and `pnpm why lexical` shows a single copy.
- `@lexical/react` 0.53.0 still uses React's types without declaring them, so
  its package extension stays, keyed to 0.53.0. Checked: without it the
  install and every type check pass, but `@lexical/react`'s types silently
  become `any` (assigning `ContentEditable` to a `number` compiles), because
  `@types/react` isn't linked beside `@lexical/react`. `@lexical/headless`
  still depends on `happy-dom`, so the override that removes it stays.

### Code changes

- **List shortcuts at the start of a quote.** "- " and "1. " at the start of
  a quote turn it into a list again, as they did on 0.13.1 and as "# " already
  turns it into a heading. `MarkdownShortcutPlugin` wraps Lexical's
  `HEADING`, `UNORDERED_LIST` and `ORDERED_LIST` transformers the same way:
  in a quote, the wrapper swaps the quote for a paragraph and lets Lexical's
  transformer convert that, so a list shortcut in a quote after a list of the
  same type joins it, as for a paragraph. The 0.51 heading wrapper, which
  built the heading itself, now uses the same wrapper. New tests in
  `text-transforms/lists.test.ts` and `headings.test.ts`; the three list
  tests fail without the change. Changeset: `quote-list-shortcuts.md`.
- **Block cursor.** Lexical shows its block cursor, and makes the caret
  transparent, when the caret is on the root before a card; from 0.50 it does
  so before any card. Koenig's theme had no `blockCursor` class, so the caret
  vanished there. The theme now gives it `kg-block-cursor`, drawn like the
  caret: a 1px line in the text colour, 1.2em high, blinking once a second,
  in the space before the card. Two `selection.test.ts` tests put the caret
  before a card after a paragraph and before a card that starts the document,
  and check the line's class, colour, width, animation and position, and
  that typing there adds a paragraph and removes the cursor; both fail
  without the class. Changeset: `block-cursor.md`.

### Behaviour changes accepted in tests

- **Read-only card editors (#9270).** A read-only content-editable no longer
  has `role="textbox"`, `aria-readonly` or `aria-autocomplete`; 37 lines of
  expected card HTML lost them. The read-only tests waited for
  `aria-readonly` to know React had rendered a change of the editable flag;
  they now wait for `contenteditable`.

### Survey items checked

- **DOM reads in selection-driven updates (0.52).** Koenig registers no
  `SELECTION_CHANGE_COMMAND` listener. Its floating toolbars and plus button
  read the DOM in update listeners, which still run after reconciliation.
- **Read-only ARIA (0.53).** See above. Admin's editor tests find the body
  with `getByRole('textbox')`, which matches the editable main editor, and
  pass.
- **IME undo (0.53, #9291).** Composing into an `ExtendedTextNode` keeps the
  node, so undo after typing with an input method no longer needs an extra
  step. The two History IME `lexical-bug` entries pass 3 of 3 in the
  comparison run and 10 of 10 alone, and are removed.
- **Lexical error #68.** It can't be reproduced at 0.51.0 or 0.53.0. The
  abandoned Ghost pull request that patched it (a pnpm patch of Lexical
  0.13.1, none of which is in this branch) reproduced it with a selection from
  a list item's text to the root offset after the list. That selection, with
  a paragraph and a divider card after the list, replaces the text without
  an error at 0.51.0 in a headless editor with Koenig's nodes. The error is
  raised by `LexicalNode.getNodesBetween`, which `RangeSelection.getNodes`
  stopped calling in 0.26 to 0.29, and which neither Lexical nor Koenig calls
  at 0.51 or 0.53. 0.54 rewrites `getNodesBetween` without the invariant, so
  no regression test was added.
- **kg-html-to-lexical, update rollback and typing after a selected card**
  change only at 0.54 (see Outstanding). The kg-html-to-lexical tests, the
  renderer's error tests and the card-behaviour tests pass at 0.53.0.

### Earlier workarounds checked

- **Waits for Chrome to report a caret move.** 0.53 reads the browser's caret
  on the keydown of the keys that act on it (#9283), so a key pressed before
  `selectionchange` acts on the moved caret. The waits Koenig's own tests
  added for this are gone: `waitForSelectionRead` in five card-behaviour
  tests, the email editor's list test and the three drag-and-drop tests, and
  the 50 ms wait in `backspace-behaviour`. Without them those files passed 10
  of 10 runs, and the two click tests that flaked at 0.51.0 ("moving through
  paragraph to card" and "keeps the caret's column …") and the drag-and-drop
  tests passed 100 of 100 each. The adapter's wait in `assertSelection`
  stays: without it three suite tests failed once in three runs ("Can create
  a link with some text after, insert paragraph, then backspace …", "Can
  create a link then replace it with plain text", "Can create a list and
  partially copy some content out of it"). So does the suite's 50 ms pause,
  as Lexical's own config keeps it.
- **Emoji menu priority.** Still needed: without a command priority four emoji
  and card-editor-keys tests fail. `COMMAND_PRIORITY_HIGH` would also pass
  them, but only because of registration order, so the menu keeps
  `COMMAND_PRIORITY_CRITICAL`.
- **Empty root transform.** Still needed for Admin's load report: without it
  `koenig-post-editor.load.test.tsx` fails for the two old visibility
  documents, as at 0.49.
- **Managed line break strip.** Still needed: `$generateHtmlFromNodes` still
  marks the trailing `<br>`, and the trailing line break unit test fails
  without the strip.
- **Triple-click extension.** `registerRichText` still doesn't include
  `NormalizeTripleClickSelectionExtension`.
- **`@lexical/react` package extension.** Still needed (see Dependencies).

### New tests

- `text-transforms/lists.test.ts` and a headings test: shortcuts at the start
  of a populated quote.
- `selection.test.ts`: the block cursor before a card.
- `card-behaviour.test.ts`: typing with a selected divider card puts the text
  at the start of the paragraph after it. It is marked `test.fail`: at 0.53.0
  Chrome types the text backwards at the start of the document ("yxFirst")
  and Firefox (checked through Playwright's `moz-firefox` channel) drops it.
  It passes with a copy of 0.54's handler (facebook/lexical#9845) in place;
  remove `test.fail` at 0.54.

### Lexical suite sync

- `sync.ts` copied Lexical 0.53.0's tests. Lexical moved much of its
  playground coverage into faster unit and browser tests
  (facebook/lexical#9322), so the suite shrank from 469 to 297 tests:
  - `TextFormatHTMLCopyAndPaste.spec.mjs` is gone; its two tests are now a
    browser test of the playground (`src/__tests__/browser`). It is removed
    from `lexical-suite.json` with its expectations file.
  - `regression/7163-graphemes.spec.mjs` is gone; grapheme deletion is now a
    browser test of the `lexical` package. Removed.
  - Many tests in the remaining specs were removed, among them the per-URL
    autolink tests, the indentation limits, the markdown text format
    shortcuts and the case format tests.
  - New specs at 0.53 (collaboration, context menu, code block scrolling,
    initialization) test playground features and stay out.
- The adapter gained 0.53's helper changes: `assertCaret`,
  `stubYouTubePlayer` and `waitForTimerTick` as upstream has them (the
  copied `keyboardShortcuts/index.mjs` now imports `waitForTimerTick`),
  `clearEditor` waiting a timer tick, `assertSelection` retrying for up to
  five seconds, `dragMouse` without `slow`, and worker-scoped `isCollab`,
  `isPlainText` and `isRichText` fixtures, so a `test.skip` callback can read
  them before a page exists. `IS_COLLAB_Y` and `getLocalDateValue` are 0.54
  additions and aren't needed yet.
- The adapter's link button restores the selection after Koenig's link
  input closes. It put a selection edge that fell between two text nodes into
  the earlier node, so after linking a whole word the selection started at
  the end of the text before the link. It now puts the start into the next
  node and the end into the one before, so the selection stays in the link,
  as the playground's does; "Can delete text up to a link and then add text
  after", which now checks the selection after linking, passes.
- **Control.** Lexical's 0.53.0 playground ran in `scratchpad/lexical-0530`
  on Chrome 158 with Lexical's 50 ms pause, three runs each: it passes every
  test in the suite.

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig
and compared with the 0.53.0 playground. Listed tests that passed were run 10
more times alone.

- Removed 86 entries for tests Lexical removed (no listed test was renamed),
  among them two that the team had given the verdict `intentional` ("Copy +
  paste a code block with BR" and "Copy + paste a paragraph element between
  horizontal rules") and the three flaky entries, including "Copy + paste link
  by selecting its (partial) content".
- Removed the two History IME `lexical-bug` entries (see above).
- No new entries: the one new failure was the adapter's selection after
  linking, fixed above.

Counts by initial check, before → after: likely-intentional 91 → 42,
likely-koenig-bug 5 → 4, lexical-bug 2 → 0, harness 21 → 14, not-applicable
125 → 96; 244 → 156 entries.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1044 tests |
| kg-default-transforms unit and types | pass, 25 tests |
| kg-lexical-html-renderer unit and types | pass, 119 tests (stored documents included) |
| kg-html-to-lexical unit and types | pass, 50 tests |
| koenig-lexical unit (with typecheck) | pass, 229 tests |
| Lint, five packages | pass |
| koenig-lexical acceptance (all projects) | two final runs: 1195 passed with 2 known flaky failures (bookmark "handles URL-like inputs", email card "is removed when left empty"), then 1194 passed with those two and emoji picker "emojis retain text formatting on menu insert"; 130 skipped |
| Lexical suite | 194 passed, 103 skipped |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Ghost database tests that mention Lexical (e2e-api, e2e-frontend, integration) | pass, 47 files, 1041 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |
| Admin acceptance: editor save, leave guard, editor, post editor and boundary cards specs | pass, 140 tests |

The first full run at 0.53.0 failed the 37 read-only card editor snapshots and
the read-only tests that waited for `aria-readonly` (fixed above), the two
History IME suite tests that now pass, and "Can delete text up to a link and
then add text after" (fixed in the adapter).

### Outstanding

- **Lexical 0.54.0.** It becomes installable on 5 December 2026 at 16:48 UTC.
  The step to 0.54.0 still has to:
  - remove `test.fail` from card-behaviour's "types at the start of the
    paragraph after the card" (facebook/lexical#9845). With a divider card
    that ends the document selected, typed text is lost in Chrome and
    Firefox at 0.53.0. 0.54's fix moves the caret on `beforeinput`, which
    Chrome doesn't fire there, so it probably still loses the text; check it.
  - check kg-html-to-lexical's output for the spaces 0.54 keeps around
    `<strike>`, `<font>` and similar elements (#9744) and the formats it keeps
    on Word for the web's nested spans (#9919), which `ExtendedTextNode`'s
    importer reads as well;
  - check that an update discarded when `onError` rethrows (#9509) changes
    nothing for Ghost Core's `lexical.validate()` and the renderer;
  - expect `<li>` elements in the editor to lose `value` where the browser's
    count is right (#9958; about 50 expected `value` attributes in koenig-lexical's
    tests), and Koenig's direction for card text to follow
    `getTextDirection`'s new `dir="auto"` rule (#9942);
  - sync the suite to v0.54.0: it adds `IS_COLLAB_Y` and
    `getLocalDateValue` (from `utils/dateTime.mjs`), and renames five listed
    tests (four list conversions lose a trailing space, and the #2523
    formatting test gains a `;`);
  - confirm that Lexical error #68 stays unreachable (see above).
- **Lost verdicts.** Two tests the team had given the verdict `intentional`
  left the suite with Lexical's move to unit and browser tests; their
  behaviour (pasting a code block with `<br>`s, and a paragraph between
  horizontal rules) is no longer checked against Koenig.
- **Suite coverage.** The suite runs 297 of Lexical's tests, down from 469,
  because Lexical moved them out of its playground tests. Porting Lexical's
  browser tests (`src/__tests__/browser`) would need a different adapter,
  since they drive an editor directly rather than the playground page.
- **Earlier outstanding items** that this step doesn't change: heading tags
  above h6 render as h2, the empty root transform only serves Admin's load
  report, Lexical's ArrowUp/ArrowDown probe beside cards, read-only focus.

## Firefox and timings

The acceptance suite ran only in Chrome, so nothing had checked the upgrade in
Firefox. These runs compare Firefox at 0.13.1 (`e3c6e83e69`, before any
upgrade) with 0.53.0, test by test, by title.

### Firefox at 0.13.1 and 0.53.0

Two Firefoxes were used: Playwright's Firefox 159 (Playwright 1.65.1's build,
installed with `pnpm exec playwright install firefox`) and the installed
Firefox 161 through Playwright's `moz-firefox` channel. Each 0.13.1 run used
the same test helpers as the 0.53.0 run beside it.

| Run | 0.13.1 | 0.53.0 |
| --- | --- | --- |
| Firefox 161, helpers as they were | 718 passed, 166 failed | 791 passed, 185 failed |
| Firefox 161, paste and copy fixed | 799 passed, 85 failed | 884 passed, 92 failed |
| Playwright's Firefox, paste, copy and clipboard permission fixed | 812 passed, 72 failed | 900 passed, 76 failed |

Every run skipped 27 tests. 0.53.0 has 93 tests that 0.13.1 doesn't, and one
0.13.1 test was renamed.

- **No regressions.** In every pair of runs, no test passed at 0.13.1 and
  failed at 0.53.0, so there was nothing to rerun or fix. The 76 failures at
  0.53.0 were the same in a second run.
- **Fixed by the upgrade** in Playwright's Firefox: two select-all tests,
  creating a link with search from the toolbar and with the shortcut, and two
  emoji `:shortcode:` completions. In Firefox 161, the two select-all tests
  and closing the slash menu with a click outside.
- **Test helpers.** Firefox ignores the `clipboardData` given to the
  `ClipboardEvent` constructor and gives the event an empty one, so every
  simulated paste was empty. The helpers now fill the event's own. Firefox
  has no clipboard-read permission, so `grantPermissions` threw; it is now
  granted only in Chromium. Firefox on macOS keeps the Mac's keys, where Home
  scrolls the page, so `moveToLineStart` presses Cmd+Left there.
- **The two Firefoxes disagree.** 44 tests fail in both, 32 only in
  Playwright's Firefox (mostly code cards and image captions) and 48 only in
  Firefox 161 (mostly snippets, inputs and colour pickers in cards). Neither
  set changes between 0.13.1 and 0.53.0.

### Firefox project

`pnpm test:acceptance:firefox` runs every test that isn't for Chrome in
Playwright's Firefox. Playwright's Firefox comes with Playwright, so any
machine and CI can install the same build; CI's Playwright setup already
installs it for koenig-lexical. The project is added only when
`KOENIG_TEST_FIREFOX` is set, because it takes longer than the chromium
project (see Timings), so `pnpm test:acceptance` and CI don't run it.

The run passes: 904 passed and 99 skipped, 72 of them in Firefox only.
`fixmeInFirefox` marks the 64 tests that fail in Firefox with one of seven
reasons in `FIREFOX_FAILURES`, each of which fails tests in Firefox at 0.13.1
too:

- **Code card shortcut** (27 tests): Playwright's Firefox leaves a code card
  made with ``` out of edit mode. Firefox 161 opens it.
- **Arrow keys** (12): ArrowUp and ArrowDown at the edge of a card's editor
  don't leave the card. Both Firefoxes.
- **@-links** (8): typing @ doesn't start a link search. `AtLinkPlugin` reads
  the editor state on the browser's `input` event, and in Firefox Lexical
  hasn't read the typed @ into the state by then. Both Firefoxes.
- **Caption focus** (5): a new image card's caption takes focus a moment late
  in Playwright's Firefox, so the first character typed is lost.
- **Mouse drags** (5): drags select or drop elsewhere than in Chrome.
- **File chooser** (4): clicking the image placeholder opens no file chooser.
- **Not investigated** (3).

`skipInFirefox` skips eight tests that need Chrome: four compose text through
the Chrome DevTools Protocol, and four race a key against the switch to
read-only, which Firefox renders before it handles the key.

### Timings

Wall-clock times at 0.53.0 on a 10-core Mac with Playwright's default five
workers. Nothing else ran, apart from Spotlight indexing on one core.

| Command | Time | Result |
| --- | --- | --- |
| `pnpm test:lexical-suite` | 102 s | 194 passed, 103 skipped |
| `pnpm test:acceptance --reporter=line` | 154 s | 1196 passed, 130 skipped, 1 flaky failure |
| chromium and chrome projects only | 77 s | 1002 passed, 27 skipped, 1 flaky failure |
| `pnpm test:acceptance:firefox --reporter=line` | 89 s | 904 passed, 99 skipped |

- **The 50 ms pause doesn't dominate.** With `PLAYWRIGHT_SLOWMO=1` the
  Lexical suite took 82 s, so the pause costs about 20 s of its 102 s. Without
  it 7 of the suite's tests failed, as expected for the timing-dependent
  tests. In the full run the suite adds about 77 s to the 77 s of the other
  projects, since its tests are long.
- **Flaky failures.** The full run failed email card "is removed when left
  empty", already listed as flaky. The chromium-only run failed emoji picker
  "can put emojis back to back without spaces", which then failed 1 time in
  5 and 1 in 20 alone: the second `:` stayed in the text.

### Outstanding

- **Firefox in CI.** Adding the Firefox project to CI's koenig-lexical job
  would add about 90 s to it. The tests marked for Firefox were found on
  macOS; CI runs Linux, where some may behave differently.
- **Firefox bugs in Koenig.** @-links, arrow keys out of card editors and the
  image placeholder's file chooser fail in both Firefoxes, at 0.13.1 too. The
  user should decide whether to fix them; the @-link cause is known.

## 0.53.0 → 0.54.0

Lexical 0.54 types into a paragraph after a selected block decorator instead
of leaving the text to the browser (facebook/lexical#9845, #9876, #9904),
keeps the spaces around `<strike>`, `<font>` and similar elements on HTML
import (#9744), applies the conversions of every enclosing `<span>` (#9919),
discards an update that throws even when `onError` rethrows (#9509), writes an
`<li>`'s `value` only where the browser's count is wrong (#9958), and finds a
text's direction as the browser does for `dir="auto"` (#9942). This step was
held back from the 0.53 step by the repository's `minimumReleaseAge`; pnpm
installed 0.54.0 on 5 December 2026 at 16:52 UTC without any exclusion.

### Dependencies

- The `lexical` catalog group, `@lexical/extension` included, is at 0.54.0,
  and `pnpm why lexical` shows a single copy.
- `@lexical/react` 0.54.0 still imports React's types without declaring
  `@types/react`, so its package extension stays, keyed to 0.54.0.
  `@lexical/headless` still depends on `happy-dom`, so the override that
  removes it stays.

### Code changes

- **Typing with a captioned card selected (Lexical change).** 0.54 registers a
  `KEY_DOWN_COMMAND` listener in `registerRichText` that, with a block
  decorator selected, prevents the key's default action and types the key
  into a paragraph after it. Koenig's caption editor moved focus to the
  caption from a document `keydown` listener, which runs after the editor's
  own, so typing with an image card selected put the text in a paragraph after
  the card and the caption stayed empty: nine acceptance tests of captions
  failed (card-behaviour, card-editor-keys' code card caption, image card and
  the emoji picker in a caption). `CaptionPlugin` now registers its own
  `KEY_DOWN_COMMAND` listener on the main editor at `COMMAND_PRIORITY_HIGH`,
  which moves focus to the caption and stops Lexical's listener; moving focus
  during keydown still sends the key's text to the caption. It ignores key
  presses from card editors (`dispatchingEditor`), as Koenig's other key
  listeners do.
- **Typing with a divider selected (Lexical fix).** The text now goes into a
  paragraph of its own after the card, or into the empty paragraph that
  follows it, in Chrome and Firefox, with the card in the middle or at the end
  of the document. At 0.53 Chrome typed the text backwards at the start of the
  document and Firefox dropped it. #9845 alone would have joined the text to
  the next paragraph, which is what card-behaviour's `test.fail` test
  expected; #9876 changed that before release. The test now expects a
  paragraph of its own and has no `test.fail`, and two new tests cover a card
  that ends the document and a card followed by an empty paragraph.
- **Word span formats (#9919).** Lexical now applies an outer span's formats
  to the text in an inner span, which `ExtendedTextNode`'s span conversion did
  by reading the parent's formats. Reading only the span's own formats was
  tried and reverted: Word also puts a heading style's italic on the
  paragraph around a run, and the run's end-of-paragraph space took it from
  there, so paste-behaviour's Word heading test split a heading 4 into an
  italic run and a plain space. The conversion keeps reading the parent's
  formats, and its comment now names the case it still covers. New
  kg-html-to-lexical tests cover three nested spans and a span's formats not
  reaching the next span.
- **Case formats (since 0.22).** Lexical's HTML import reads `text-transform`
  on `<strong>`, `<em>`, `<b>` and the other inline format elements into
  uppercase, lowercase and capitalize formats. Koenig has no theme class,
  toolbar button or shortcut for them, and card text saves them back as
  `text-transform`, so pasted card text could show in a different case on the
  site than in the editor. `ExtendedTextNode` now wraps Lexical's conversions
  for those elements and drops the three case formats, which covers paste,
  card editors and kg-html-to-lexical. Stored documents keep any case formats
  when they load. New tests: a kg-html-to-lexical test, a
  `generateNestedEditorHtml` unit test, a paste acceptance test and a callout
  paste test in `nested-editors.test.ts`.

### Behaviour changes accepted in tests

- **`<li value>` (#9958).** An `<li>` in the editor has no `value` where the
  number matches the list's own count, which for Koenig's lists is always:
  48 expected `value` attributes in eight acceptance test files are gone.
  Exported HTML keeps every `value`, so card HTML (card-editor-keys' toggle
  tests) and the renderer are unchanged.
- **Spaces around inline elements (#9744).** `<p>is <strike>old</strike>
  now</p>` converts to "is old now", where 0.53 dropped both spaces. A new
  kg-html-to-lexical test covers `<strike>`, `<font>`, `<small>`, `<big>` and
  `<nobr>`. `<strike>` doesn't import as strikethrough.
- **Text direction (#9942).** `generateNestedEditorHtml` saves each block of a
  card's text with `getTextDirection`'s result, which now skips emoji,
  symbols and variation selectors to the first letter, as the browser does for
  the editor's `dir="auto"` blocks. "🎉 שלום" now saves as `rtl` (it was `ltr`),
  and "🎉 123" saves no direction. A new unit test covers both. Of the 2306
  blocks of text in the stored-documents corpus (kg-lexical-html-renderer's
  documents and koenig-lexical's saved copies), only one string gets a
  different direction under the new rule, a callout's emoji field, which
  isn't card text and isn't saved with a direction.

### Survey items checked

- **Update rollback (#9509).** Before 0.54 an update whose `onError` rethrew
  left its pending state behind; 0.54 discards it first. Ghost Core's
  `lexical.validate()` passes an `onError` that throws, but the renderer never
  runs an update: it parses with `parseEditorState`, whose error handling is
  unchanged, and renders in `editorState.read()`. kg-html-to-lexical runs one
  discrete update; Core calls it without `onError`, so Lexical's default,
  `console.error`, reports the error and the update was already discarded at
  0.53. Nothing changes for either; the renderer's error tests, Core's
  "Errors with an invalid lexical state object" and the database tests pass.
- **Lexical error #68.** The installed 0.54.0 build has no "getNodesBetween:
  ancestor is null" invariant: 0.54 rewrote `LexicalNode.getNodesBetween`
  without it, and neither Lexical nor Koenig calls the method on the paths
  that used to reach it. It stays unreachable, so no regression test.
- **`insertText` at an inline element's edge (#9863)** and the other 0.54
  reconciler fixes: no test changed.

### Earlier workarounds checked

- **Adapter wait in `assertSelection`.** Removed. Without it the suite passed
  606 of 606 tests in each of two runs of `--repeat-each=3`; at 0.53 three
  tests failed once in three runs. The adapter still waits before standing in
  for a click on a playground menu (`pressShortcut`), and the suite keeps
  Lexical's 50 ms pause.
- **Emoji menu priority.** Still needed: without `COMMAND_PRIORITY_CRITICAL`
  two emoji picker and two card-editor-keys tests fail.
- **Empty root transform.** Still needed for Admin's load report: without it
  `koenig-post-editor.load.test.tsx` fails for the two old visibility
  documents ("hidden instance crashed"). Its own purpose is covered by
  Lexical: selection's "deletes the whole document when it starts and ends
  with cards" passes without it.
- **Managed line break strip.** Still needed: `$generateHtmlFromNodes` still
  marks the trailing `<br>`.
- **Triple-click extension.** `registerRichText` still doesn't include
  `NormalizeTripleClickSelectionExtension`; only `RichTextExtension` does.
- **`@lexical/react` package extension.** Still needed (see Dependencies).

### New tests

- `card-behaviour.test.ts`: typing with a selected divider in the middle of
  the document, at its end and before an empty paragraph (replacing the
  `test.fail` test).
- kg-html-to-lexical: spaces around inline elements, three nested Word spans,
  a span's formats staying inside it.
- `nested-editors.test.ts`: direction of card text that starts with an emoji
  or symbol.

### Lexical suite sync

- `sync.ts` copied Lexical 0.54.0's tests (from the `lexical-0540` clone).
  Every spec path still exists and the copies match the tag byte for byte.
  The list specs no longer expect `value` on `<li>`s; Links gains tests of
  clicking links before `selectionchange` (which pass), clicking a
  one-character link and dragging out of the link editor's URL input; List
  gains a check-list space test. No listed test was renamed, so no
  expectation key changed: the five renames the 0.53 notes expected aren't
  between the 0.53.0 and 0.54.0 tags, and every key already matches a 0.54
  title.
- The adapter gained 0.54's helpers: `IS_COLLAB_Y`, `getLocalDateValue` (as
  upstream's `utils/dateTime.mjs`; no spec imports that file, so it isn't
  copied) and `'y'` in the `isCollab` fixture's type.
  `getExpectedDateTimeHtml` uses `getLocalDateValue` as upstream's does.
- `getPageOrFrame` maps the playground selectors that have a Koenig
  counterpart, as the other helpers do. The #9940 test locates `.link-input`
  through it, which waited out the 60 s test timeout; a timed-out test doesn't
  count as an expected failure. `.ContentEditable__root` maps to Koenig's
  editor.
- **Control.** Lexical's 0.54.0 playground ran in `scratchpad/lexical-0540`
  on Chrome 158 with Lexical's 50 ms pause, three runs each: it passes every
  test it runs (900 runs; 21 are skipped in Chromium upstream).

### Expectations

Run with `LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 --repeat-each=3` against Koenig
and compared with the 0.54.0 playground. Every listed test still fails 3 of
3; no listed test passes now.

- Added four entries for tests new in 0.54: the two "Clicking a
  one-character link" tests and the #9940 drag test as `harness` (they read or
  drag the playground's floating link editor, which Koenig doesn't have; the
  playground passes all three 3 of 3), and the check-list space test as
  `not-applicable`.

Counts by initial check, before → after: likely-intentional 42 → 42 (12 with
the verdict `intentional`), harness 16 → 19, not-applicable 97 → 98; 155 →
159 entries.

### Test results

| Suite | Result |
| --- | --- |
| kg-default-nodes unit and types | pass, 1044 tests |
| kg-default-transforms unit and types | pass, 25 tests |
| kg-lexical-html-renderer unit and types | pass, 119 tests (stored documents included) |
| kg-html-to-lexical unit and types | pass, 53 tests |
| koenig-lexical unit (with typecheck) | pass, 230 tests |
| Lint, five packages | pass |
| koenig-lexical acceptance (all projects) | two final runs: 1207 passed each, with known flaky failures (bookmark "handles URL-like inputs" twice and once, email card "is removed when left empty" both times, emoji picker "emojis retain text formatting on menu insert" once); 132 skipped |
| koenig-lexical acceptance, Firefox project | pass, 909 passed, 99 skipped |
| Lexical suite | 202 passed, 105 skipped |
| Ghost unit (`pnpm nx run ghost:test:unit`) and `ghost:test:types` | pass, 12621 tests |
| Ghost database tests that mention Lexical (e2e-api, e2e-frontend, integration) | pass, 47 files, 1041 tests |
| Admin editor tests and `@tryghost/admin:test:types` | pass, 2258 tests |
| Admin acceptance: editor save, leave guard, editor, post editor and boundary cards specs | 139 of 140 pass in each of two runs; the other fails at 0.53 too (see Outstanding) |

The first full run at 0.54.0 failed the nine caption tests and the 24
acceptance tests whose expected HTML had `<li value>` (both fixed above), and
the suite's list tests, which still ran 0.53's specs.

The Firefox project passes with no new `fixmeInFirefox` marks. Typing with a
selected divider, which failed in Firefox at 0.53, passes there now.

### Outstanding

- **Admin's "opens a post saved by an older editor without marking it changed
  (cards)"** fails 6 of 10 runs alone at 0.54.0 and 5 of 10 at 0.53.0 (same
  worktree, 0.53 lockfile and builds), so it isn't from this step; it passed
  the one run each earlier step made. The status shows "Draft" for a moment
  before "Draft - Saved", and nothing is saved. The change tracker reports
  `SCRATCH_DIVERGED_FROM_SECONDARY`: while both instances mount, the visible
  editor's header card has `textColor` `#000000` and the hidden instance's
  `#FFFFFF`. The header card picks a text colour from its background image as
  it mounts, and the two instances finish at different times. Decide whether
  Admin should wait for the hidden instance before reporting, or the header
  card should settle its colour before reporting a change.
- **Typing with a selected card** now starts a paragraph of its own after
  the card, as Lexical does. Decide whether Koenig wants the text joined to
  the next paragraph instead.
- **Earlier outstanding items** that this step doesn't change: heading tags
  above h6 render as h2, the empty root transform only serves Admin's load
  report, Lexical's ArrowUp/ArrowDown probe beside cards, read-only focus,
  Firefox in CI and the Firefox-only Koenig bugs.
