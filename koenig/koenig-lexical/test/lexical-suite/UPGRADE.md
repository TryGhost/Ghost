# Lexical 0.13.1 → 0.54.0 upgrade

Koenig and the four `kg-*` packages that depend on Lexical now run on Lexical
0.54.0, the latest release.

This document summarises the upgrade. `UPGRADE-NOTES.md`, next to this file,
has the detail for each step: every code change and why, every test that
changed, and the decisions made along the way.

## How the upgrade was tested

An earlier upgrade, to 0.14, broke general editing in production and was
reverted. Koenig's own tests didn't catch it, because they cover Koenig's
cards and behaviours, not basic text editing. So before changing any version,
we ported Lexical's own editing tests into Koenig.

- **Lexical's playground e2e tests** are copied unchanged into `upstream/` and
  run against Koenig's demo editor (`pnpm test:lexical-suite`).
  - `adapter/` maps each playground action to what a Koenig user would do.
  - `expectations/` lists every test where Koenig differs from the playground,
    with a reason: an intentional Koenig choice, something Koenig doesn't have,
    a test-harness limit, or a bug. See `README.md`.
- **Each step re-synced these tests** to the Lexical release it moved to.
- **A control run checked each step:** Lexical's own playground at the same
  tag, run in the same browser. A test that failed in Koenig and also in the
  playground was Lexical's problem. A test that failed only in Koenig was
  Koenig's.
- **New stored-document tests** check that old posts still load and render the
  same. The corpus holds seven documents that Koenig on 0.13.1 saved, covering
  every card and node type and the old formats. Each document must render to
  the same HTML and email HTML, and must save the same JSON when opened in the
  editor.
- **New Admin browser test:** it opens each of those documents in Admin's real
  editor and checks the post isn't marked as changed.
- **Every step had to pass all of these:**
  - unit tests, type checks and lint for the five Koenig packages;
  - koenig-lexical's full acceptance suite, run twice;
  - the ported Lexical suite;
  - Ghost's unit tests, type checks and database tests that touch Lexical;
  - Admin's editor tests and editor acceptance tests.

The upgrade went through eleven steps: 0.14.5, 0.17.1, 0.22.0, 0.25.0, 0.29.0,
0.38.2, 0.45.0, 0.49.0, 0.51.0, 0.53.0 and 0.54.0. Each step ended green
before the next began. The release notes between steps are summarised in
`UPGRADE-NOTES.md`.

### Firefox and timings

The steps up to 0.53.0 ran in Chrome only. Koenig's full acceptance suite was
then run in Firefox at 0.13.1 and at 0.53.0, and no test that passed at 0.13.1
failed at 0.53.0. The 0.54.0 step ran the Firefox project too.

`pnpm test:acceptance:firefox` now runs a `firefox` project in Playwright's
Firefox. It skips 72 tests in Firefox only: 64 fail there at 0.13.1 too, and
eight need Chrome. Neither `pnpm test:acceptance` nor CI runs the project.

On a 10-core Mac at 0.53.0, the Lexical suite took 102 s, of which the 50 ms
pause between actions cost about 20 s. The default acceptance run took 154 s,
and the Firefox run 89 s. `UPGRADE-NOTES.md` has the detail.

## What changed in Koenig

### Dependencies

- Every `lexical` and `@lexical/*` package comes from one `lexical` group in
  the pnpm catalog, so they always move together. `@lexical/extension` joined
  the group at 0.45.
- `@lexical/headless` 0.36 added `happy-dom` as a dependency for an entry Koenig
  doesn't use. A pnpm override removes it, because it linked a second copy of
  vitest and would add it to Ghost's production install.
- From 0.51, Lexical publishes ES modules only. Ghost Core still loads
  Koenig's CommonJS builds with `require`, which works on every Node version
  Ghost supports. Ghost was booted and its database tests that cover
  rendering, email and imports pass.

### Code adapted to Lexical's changes

- **Command listeners** must return `true` or `false` from 0.30. 28 Koenig
  listeners were `async`, so they returned promises, which Lexical counts as
  handled. The emoji plugin's listener swallowed every key.
- **Card editors (nested editors)** changed several times:
  - They get the main editor's namespace and only their card's own nodes.
  - They register Koenig's text node, so content copied from the post pastes
    in Lexical's format instead of falling back to HTML.
  - Koenig alone decides whether a card editor is editable.
  - They clear their selection before Lexical commits them on removal, so undo
    restores the card rather than its inner editor.
  - Main-editor key handlers ignore commands sent up from card editors.
  - All card HTML is saved through one helper, `generateNestedEditorHtml`. It
    reads with the editor active, writes each block's text direction, and
    strips Lexical's `data-lexical-managed-linebreak` attribute.
- **Editors are built from Lexical extensions** (`buildEditorFromExtensions`).
  This brings in the triple-click fix, which Lexical moved into an extension in
  0.45. Rich text, lists, links and history still come from the React plugins.
- **Koenig's custom nodes:**
  - Constructors gained default arguments.
  - Text, heading, quote, TK and aside nodes import with `updateFromJSON`.
  - The text, heading and quote nodes no longer call Lexical's static
    `importDOM`.
  - Call-to-action and button nodes no longer redeclare `getType`, which made
    them lose their properties from 0.33.
- **Deleting a selected card** now goes through one `DELETE_CHARACTER_COMMAND`
  handler, so every delete key does the same thing.
- **Lists:** Koenig's own list Backspace handling is replaced by Lexical's
  (0.48). Markdown list and heading shortcuts at the start of a quote still
  convert it, as they did on 0.13.1.
- **The block cursor** that Lexical shows before a card is styled
  (`kg-block-cursor`), so the caret is visible there.
- **Typing with a captioned card selected** still types into its caption.
  From 0.54 Lexical types into a paragraph after a selected card, so the
  caption takes the key in a key-down command listener that runs before
  Lexical's.
- **The HTML renderer** uses `editor.read` and renders parsed state without
  setting it. It still rejects documents it can't render.

### User-facing bugs fixed along the way

Several of these existed before the upgrade and showed up through the new
tests.

- Backspace at the start of a quote, aside or list item that starts with a link
  merged it into the block before.
- Pasted email addresses became links with no URL.
- Strikethrough and highlight pasted from Word into cards were lost.
- Plain text dragged into the editor from another app was dropped nowhere.
- Right-to-left text in cards was laid out left to right.
- Typing was lost after Backspace or Delete at the edge of a card's text.
- Ctrl+L on a toggle's content made no list, and Enter didn't end an empty
  list there.
- Undo straight after a markdown shortcut emptied the paragraph. This was
  `EmEnDashPlugin` merging updates.
- The signup card's insert command was undefined.
- Quotes skipped Koenig's alignment and denest transforms.
- Backspace sometimes left an emptied @-link search open.
- Ctrl+L or Ctrl+Alt+L on a list with several items merged them into one
  paragraph. `KoenigBehaviourPlugin` reused one paragraph node for every item.
- Typing with a divider or other card selected lost the text, or in Chrome
  typed it backwards at the start of the post. Lexical 0.54 fixes this.
- Opening a post with a header or signup card on an image could change the
  card's text colour, and Admin showed the post as unsaved for a moment. The
  cards measured the image each time they mounted, and Admin's two editors
  finished at different times. They now pick a text colour only when the
  writer changes the image or the layout.
- Pressing Enter soon after typing a URL in a link or bookmark input could use
  the URL without its last characters, or a post that a search for its first
  letters found. A URL's option now comes from what's typed, and search results
  for anything but the current text are ignored.
- Picking an emoji from the menu straight after typing could leave part of the
  `:shortcode` in the text. The menu now replaces the shortcode as typed.
- Text pasted with a `text-transform` style, such as
  `<strong style="text-transform: uppercase">`, kept an uppercase, lowercase
  or capitalize format from Lexical 0.22. The editor doesn't show these
  formats and has no way to remove them, and card text saved them, so the site
  showed "BOLD UPPER" where the card showed "Bold upper". Paste and HTML
  import now drop the three case formats.

## Behaviour changes to know about

Lexical changed these deliberately, and Koenig follows them. Tests were
updated to match.

- **Stored JSON.** Paragraphs now store `textFormat` and `textStyle`, copied
  from their first text. 0.13.1 documents still load, and 0.53 documents
  render the same in the 0.13.1 renderer.
- **Card HTML.** Each block carries a `dir` attribute, and opening a post
  rewrites its cards' HTML that way. Koenig saved this up to 0.29 too. Admin
  doesn't mark the post as changed, because its comparison editor makes the
  same change.
- **Card text.** A trailing line break in card text now shows on the site.
  Each block's saved direction follows the browser's `dir="auto"` rule from
  0.54, so text that starts with an emoji takes the direction of its first
  letter.
- **Headings and lists:**
  - Heading tags above h6 load as h2.
  - From 0.54, an `<li>` in the editor has a `value` only where its number
    differs from the list's own count. Saved and rendered HTML keep every
    `value`.
- **Typing with a card selected** types into a new paragraph after the card,
  or into the empty paragraph after it (0.54).
- **HTML conversion** keeps the spaces around `<strike>`, `<font>` and
  similar elements (0.54).
- **Read-only editors:**
  - Read-only card editors have no `role="textbox"`, `aria-readonly` or
    `aria-autocomplete` (0.53, #9270). Screen readers don't announce them as
    text boxes.
  - The main editor keeps focus while read-only.
- **Markdown shortcut undo** now matches Lexical. The team had marked the old
  grouping, where undo also removed the characters typed before the shortcut,
  as intentional. It came from Koenig's dash plugin, not a choice anyone made
  in code.
- **Lexical's ported suite** runs with a 50 ms pause between actions, as
  Lexical's own suite has since 0.43. Without it, the tests type faster than
  Chrome reports caret moves, and the playground fails them too.

## Outstanding

### Needs a decision

1. **Node classes and Lexical's node contract.** Card nodes inherit `clone`,
   `importJSON` and so on from `generateDecoratorNode`. Lexical's development
   build warns about every one, and Ghost's test console guard now ignores those
   warnings. The long-term fix is to move to Lexical's `$config` and extension
   APIs.
2. **Mailto links.** Allowing `mailto:` in `sanitizeHtml` also lets those links
   show in HTML and markdown cards in the editor.
3. **List item alignment** is stripped on paste, like paragraphs. Remove the
   transform if lists should keep it.
4. **`dir` in stored card HTML.** See above. It could be stripped in
   `cleanBasicHtml` if unwanted. Captions and titles that cards save without
   their paragraph still carry no direction.
5. **Heading tags above h6 render as h2.** Keeping `h7` would need Koenig's own
   heading node.
6. **Empty-root transform.** Lexical no longer needs it, but Admin's change
   tracker relies on the load report it causes. Removing it needs Koenig to
   report a loaded document on purpose.
7. **Block cursor style** is a caret-like vertical line. The playground uses a
   horizontal line.
8. **Firefox in CI.** The Firefox project would add about 90 s to CI's
   koenig-lexical job.
9. **Firefox-only Koenig bugs.** These predate the upgrade:
   - Typing @ doesn't start a link search. `AtLinkPlugin` reads the editor
     state on the browser's `input` event, before Lexical has read the @.
   - ArrowUp and ArrowDown don't leave a card's editor.
   - Clicking the image placeholder opens no file chooser.
10. **Code cards in Playwright's Firefox.** A code card made with ``` stays out
    of edit mode there, though Firefox 161 opens it. Fixing the bugs above
    could cover this case too.
11. **Typing with a card selected** starts a paragraph of its own after the
    card, as Lexical 0.54 does. Koenig could join the text to the next
    paragraph instead.

### Known issues

- **"Copy + paste link by selecting its (partial) content"** pastes nothing in
  Koenig. The cause wasn't found, and 0.29 did the same.
- **"toggle format at the start of paragraph"** fails in Koenig and passes in
  the playground. The cause wasn't found, and it predates the upgrade.
- **Keys and selected cards on macOS:**
  - Shift+Delete with a card selected deletes the first character of the
    paragraph before it.
  - Ctrl+Backspace no longer deletes a selected card.
- **Lexical adds empty "Typeahead menu" listboxes** to the page for every
  editor. They are invisible but screen readers can reach them. This is
  still in Lexical's main branch.
- **Mobile keyboard.** Lexical's fix that keeps the caret above an on-screen
  keyboard needs the page itself to scroll, but Admin scrolls the editor inside
  an element.
- **Dragging text within the editor does nothing.** `DragDropPastePlugin`
  inserts the dragged text at the selection. This predates the upgrade.
- **Lexical's ArrowUp/ArrowDown probe** moves the browser's selection. Koenig
  bypasses it next to cards, and it may be worth reporting upstream.
- **Multiplayer** was checked by hand with two tabs and a test relay, but it has
  no automated test.

### After 0.54.0

Nothing from 0.54.0 is left. Lexical error #68, which an abandoned Ghost PR
(TryGhost/Ghost#31151) patched, can't happen at 0.54: Lexical rewrote the code
that raised it.

These follow-ups would build on the upgrade:

- Move the editors to Lexical's extension API, which replaces the deprecated
  `LexicalComposer`.
- Give Koenig's small custom nodes `$config` schemas.
- Replace `ExtendedTextNode`, `ExtendedHeadingNode` and `ExtendedQuoteNode`
  with import rules on Lexical's `DOMImportExtension` (added in 0.45, stable
  from 0.54) and `ClipboardDOMImportExtension`. The extended nodes exist only
  to parse HTML pasted from Word and Google Docs; rules and DOM preprocessing
  do that without node replacements. Stored posts use the `extended-*` types,
  so loading must keep accepting them, and `kg-html-to-lexical` and the
  renderer should move to the same rules.
- Convert HTML and render on the server with `HeadlessExtension` instead of a
  JSDOM per call.
- Drop the CommonJS builds of the Koenig packages.

### Test coverage limits

- **Lexical moved many playground tests** into its own unit and browser tests
  in 0.53, so the ported suite dropped from 469 to 297 tests. Porting Lexical's
  browser tests would need a new adapter that drives an editor directly.
- **Two tests the team had marked intentional left the suite with that move:**
  pasting a code block with `<br>`s, and a paragraph between horizontal rules.
- **The playground control for 0.49.0 wasn't run,** because a permission check
  refused the install. The 0.51.0 control covered those entries.
