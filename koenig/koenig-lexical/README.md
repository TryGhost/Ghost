# Koenig - Lexical edition

Ghost editor, based on the Lexical framework.

The package is published as an ES module only. Consuming apps import the editor
from `@tryghost/koenig-lexical` and its stylesheet from
`@tryghost/koenig-lexical/style.css`.

## Development

The editor can be run in two modes:
- standalone mode: demo version that runs without a dependency on Ghost
- integrated mode: integrated into Ghost Admin

### Standalone mode

Run `pnpm dev` to start the editor in standalone mode for development on http://localhost:5173. This command generates a demo site from the `index.html` file, which renders the demo app in `demo/demo.jsx`.

### Integrated mode

All Koenig packages are part of the Ghost monorepo workspace, so no linking is
needed — run `pnpm dev:lexical` from the monorepo root. That starts the normal
Ghost dev environment plus the editor's `dev:integrated` target, which rebuilds
the editor (and kg-default-nodes / kg-default-transforms) on every change. In
this mode Admin's dev server reads the editor's `dist` directly instead of
pre-bundling it.

Now, if you open a post in Ghost Admin (http://localhost:2368/ghost in the main checkout), it uses your local version of the editor. Changes to the editor reach Admin a few seconds later, once the editor has been rebuilt.

### Specific card setup

#### Gif card

To see this card locally, create a `.env.local` file in the `koenig-lexical` root package with a Klipy API key:
```
VITE_KLIPY_API_KEY=xxx
```

Get a Klipy key at https://partner.klipy.com

#### Bookmark & Embed cards

These cards make external web requests. Since the demo doesn't have a server to process these requests, we must fetch these resources on the front end. To do this we need to enable CORS, which is most easily done with a browser extension like 'Test CORS' for Chrome. Otherwise you will see blocked requests logging errors in the console. This can also be avoided by using test data directly without fetching via `fetchEmbed.js`.

## Additional notes

### Project structure

**`/src`**

The main module source. `/src/index.js` is the entry point for the exposed module and should export everything needed to use the module from an external app.

**`/demo`**

Used for developing/demoing the editor. Renders a blank editor with all features enabled.

### Read-only

Lexical's editable flag on the top-level editor is the one switch. An app makes
the editor read-only with `setEditable(false)` on the editor instance it gets
from `registerAPI`, and editable again with `setEditable(true)`. While the flag
is off the document can be read, selected and copied, and nothing the reader
does in the editor changes it:

- typing, pasting and dropping do nothing. Lexical ignores its own input
  events, and Koenig refuses the rest: input the browser would still apply in
  the moment before the change is rendered, and anything dropped on the
  document, which is also kept from the browser so a dropped link or file is
  not opened
- placing the cursor rewrites nothing. The text shortcuts for dashes, dividers
  and the paywall, and the tidying of an unfinished link search, wait for the
  next change once the editor is editable again
- the format and link toolbars, the plus and slash card menus, and the emoji,
  link search, Unsplash, GIF and video thumbnail pickers are not rendered,
  including one that was open when the flag went off. The image editor is a
  window of its own and stays open, but what it saves is refused
- no card is selected or in edit mode, and none can be selected, edited,
  inserted, deleted or dragged. A card that was open is closed, a drag under
  way is abandoned, and an empty card is not removed, since that would change
  the document
- a card takes no pointer input and no new focus, and a control in it that
  already had focus gets no keys or clicks, so its own buttons, links, inputs
  and media controls do nothing. Shortcuts with Ctrl or Cmd pass untouched to
  the browser and the app, and Tab still moves focus, so text can be copied and
  focus can leave the card. A card's text is still part of a selection drawn
  across it, of find-in-page and of the accessibility tree
- a file chosen in a file dialog that was opened before the flag went off is
  not taken
- a picker, link field or name field a card had open is closed for good, not
  shown again when the editor is editable. Link search results are offered
  again with the editor's next change, if the cursor is still in the search.
  The Unsplash and GIF selectors are the exception: each is all there is of
  its card until an image is chosen, so it is shown again

The flag does not cover:

- updates the app makes itself, with `editor.update()` or the API it gets from
  `registerAPI`, such as `insertParagraphAtTop`. Lexical allows those in a
  read-only editor. `insertFiles` is the exception: it inserts cards, which is
  refused
- work a card had already started, such as fetching a bookmark or picking a
  colour from the screen, which fills the card in when it finishes
- links in the text. They are ordinary links in a read-only document and open
  when clicked

A card's nested editor has an editable flag of its own, which in most cards
follows the card's edit mode. Lexical copies the top-level flag to every nested
editor when it changes, so those cards put their editors back once the editor
is editable again: a card that is not being edited stays closed.

The `readOnly` prop is a different, narrower thing: it only turns off drag
reordering and adds a `readonly` attribute to the content element. It does not
set the flag, and the editor can still be typed in.

### Styling

**CSS**

Styling should be done using Tailwind classes where possible.

All styles are scoped under `.koenig-lexical` class to avoid clashes and keep styling as isolated as possible. PostCSS nesting support is present to make this easier.

- Styles located in `src/styles/` are included in the final built module.
- Styles located in `demo/*.css` are only used in the demo and will not be included in the built module.

When packaging the module, styles are built into a separate `dist/style.css`, which consuming apps import alongside the module.

**Content fonts**

A host can restyle the text a writer writes by setting these variables on an
ancestor of `.koenig-lexical`. Each falls back to the editor's own typography,
so a host that sets none sees no change.

| Variable                            | Applies to                                                                        | Default                 |
| ----------------------------------- | --------------------------------------------------------------------------------- | ----------------------- |
| `--kg-font-body`                    | Paragraphs, lists, quotes, tables, the placeholder and callout, toggle and CTA text | Georgia                 |
| `--kg-font-body-scale`              | Multiplies the body's font sizes                                                  | `1`                     |
| `--kg-font-body-line-height`        | The body's line height                                                            | `1.6em`                 |
| `--kg-font-body-tracking`           | The body's letter spacing                                                         | inherited               |
| `--kg-font-heading`                 | Headings, and the heading and subheading text of header, signup, product and toggle cards | Inter         |
| `--kg-font-heading-scale`           | Multiplies the H1–H6 font sizes                                                   | `1`                     |
| `--kg-font-heading-tracking-scale`  | Multiplies the H1–H6 letter spacing                                               | `1`                     |
| `--kg-font-code-size`               | Inline code's font size, relative to the text around it                           | `.8em`                  |
| `--kg-font-code-vertical-align`     | Inline code's vertical alignment; `baseline` suits code set at the body's size    | `middle`                |

In Tailwind, `font-body`, `font-heading` and `text-body` read the same variables.
Captions, buttons, link previews and the editor's own controls are not content
and always stay in Inter.

**SVGs**

SVGs can be imported as React components in the [same way as create-react-app](https://create-react-app.dev/docs/adding-images-fonts-and-files/#adding-svgs). Typically files are stored in `src/assets/`.

All imported files are processed/optimised via SVGO (see `svgo.config.js` for optimisation config) and included in the built JS file.

## Testing

We use [Vitest](https://vitest.dev) for unit tests and
[Playwright](https://playwright.dev) for browser acceptance testing. Ghost's
end-to-end test suite lives in the repository's top-level
[`e2e/`](../../e2e/) directory.

Package tests live in `test/unit/` and `test/e2e/`, with shared test helpers in
`test/utils/`.

- `pnpm test` runs all tests and exits
- `pnpm test:unit` runs unit tests
- `pnpm test:unit:watch` runs unit tests and starts a test watcher that re-runs tests on file changes
- `pnpm test:unit:watch --ui` runs unit tests and opens a browser UI for exploring and re-running tests
- `pnpm test:acceptance` runs browser acceptance tests headlessly
- `pnpm test:acceptance:slots` runs the same acceptance tests with card fields
  kept in slots of the main document (see "Card fields" below)
- `pnpm test:acceptance:headed` runs acceptance tests with the browser visible
- `pnpm test:acceptance:report` generates an HTML report
- `pnpm test:acceptance:quiet` uses minimal output, showing failures only
- `pnpm test:acceptance --ui` opens Playwright's [UI mode](https://playwright.dev/docs/test-ui-mode)
  in watch mode for exploring and re-running acceptance tests
- `pnpm test:slowmo` runs headed acceptance tests with a 100ms delay between
  instructions (some tests may fail or time out due to the added delays)
- `pnpm test:acceptance:firefox` runs the acceptance tests in Playwright's
  Firefox. Install it once with `pnpm exec playwright install firefox`. Neither
  `pnpm test:acceptance` nor CI runs Firefox. Tests that fail in Firefox are
  marked with `fixmeInFirefox` and the reason.

Acceptance tests start their own Vite demo server on port 5185, separate from
Admin's development server on 5174. They never reuse an existing server or move
to another port if it is occupied. Set `KOENIG_TEST_PORT` when running tests from
multiple worktrees, for example `KOENIG_TEST_PORT=5186 pnpm test:acceptance`.
The port must be an integer between 1 and 65535.

Use `pnpm dev:test` to run the test demo manually on the same configurable port.
The acceptance runner requires that port to be free, so stop the manual server
before running tests. For collaboration development, `pnpm dev:multiplayer`
starts the demo and WebSocket server together; acceptance tests do not start the
unused WebSocket server.

The demo's `/#/collaboration` page runs two or three editors on one page, joined
by an in-memory network in place of a WebSocket server, so it needs no server.
`test/e2e/collaboration.test.ts` drives that page. `?clients=3` sets the number
of editors and `?content=<document JSON>` the saved post each one is given.

#### Card fields

A card's rich-text fields are kept in nested editors, or in slots of the main
document when the host passes `cardFieldMode="slots"` to `KoenigComposer`. The
prop is read once, when the editor is created. Collaboration needs slots:
`enableMultiplayer` is ignored, with an error in the console, without them.

The acceptance suite passes both ways. `pnpm test:acceptance` runs it with
nested editors, the default, and `pnpm test:acceptance:slots` with slots, by
setting `VITE_CARD_FIELD_MODE=slots` for the demo server and the tests. The two
kinds of field put different elements in the page, so a test that names a
field's element uses `cardFieldSelector` or `cardFieldHtml` from
`test/utils/e2e.ts`, and a test of behaviour that differs says so with
`CARD_FIELD_MODE`. A demo page takes `?cardFields=slots` or `?cardFields=nested`
to choose for that page.

The acceptance-test commands use these environment variables:

- `KOENIG_TEST_PORT=5186` changes the demo server port.
- `PLAYWRIGHT_HEADED=true` shows the browser UI.
- `PLAYWRIGHT_HTML_REPORT=true` generates an HTML report.
- `PLAYWRIGHT_SLOWMO=100` adds a delay in milliseconds between browser actions.
- `KOENIG_TEST_FIREFOX=true` adds the `firefox` project.

Before tests are started we build a version of the demo app that is used for the unit tests.

When developing it can be useful to limit unit tests to specific keywords (taken from `describe` or `it/test` names). That's possible using the `-t` param and works with any of the above test commands, e.g.:

- `pnpm test:unit:watch -t "buildCardMenu"`

### How to debug acceptance tests on CI

You can download the report in case of tests were failed. It can be found in the actions `Summary` in the `Artifacts` section.
To check traces, run command `npx playwright show-trace trace.zip`.
More information about traces can be found here https://playwright.dev/docs/trace-viewer

### ESM in acceptance tests

Node enables ECMAScript modules if `type: 'module'` in package.json file. It leads to some restrictions:
- [No require, exports, module.exports, __filename, __dirname](https://github.com/GrosSacASac/node/blob/master/doc/api/esm.md#no-require-exports-moduleexports-__filename-__dirname)
- [Mandatory file extensions](https://github.com/GrosSacASac/node/blob/master/doc/api/esm.md#mandatory-file-extensions)
- [No require.extensions](https://github.com/GrosSacASac/node/blob/master/doc/api/esm.md#no-requireextensions). It means we don't have control over the extensions list. Further will be a description of why this is important.

We can make file extension optional with [--experimental-specifier-resolution](https://nodejs.org/api/cli.html#--experimental-specifier-resolutionmode)
flag, which we use. But node is not recognized `jsx` extension.
It can be solved with [node loaders](https://github.com/nodejs/loaders-test/tree/main/commonjs-extension-resolution-loader), whereas
as they're still in [experimental mode](https://nodejs.org/api/esm.html#esm_experimental_loaders), there is no appropriate
implementation for this use case.
The same issue was raised in the babel repo, but the loader won't be added while node loaders are
in [experimental mode](https://github.com/babel/babel/issues/11934).

We can add our loader implementation to solve the issue. Still, in reality, we shouldn't need real
JSX components in acceptance tests. It can be a situation when some constants locate in the `jsx` file. In this case,
we can move them to js file. If it is a problem in the future, we can add our implementation of the loader or
add an extension to all imports in the project.

### Editor integration

There's a [vitest vscode extension](https://marketplace.visualstudio.com/items?itemName=ZixuanChen.vitest-explorer) that
lets you run and debug individual unit tests/groups directly inside vscode.

## Shipping

Koenig packages are versioned and published as part of the Ghost monorepo's
workspace package release process. See the Koenig [shipping guide](../README.md#shipping).
