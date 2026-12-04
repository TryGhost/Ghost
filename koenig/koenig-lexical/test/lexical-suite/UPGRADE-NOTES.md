# Lexical upgrade notes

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
