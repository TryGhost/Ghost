---
name: email-test-kit
description: Render Ghost's newsletter email in every design theme, walk a person through checking each file in an email testing service such as Parcel, and diagnose and fix what looks wrong. Use when asked to test, check or QA how newsletters look across email clients, or when someone reports a newsletter rendering problem in a specific client.
---

# Email test kit

`pnpm email:test-kit` renders the newsletter email once per design theme from
the local Ghost into `email-test-kit/` at the repository root, with a
`GUIDE.md` and a zip to upload. The person checks the files in their email
testing service; you cannot see email clients, so their **verdict** on each
file is the only evidence of how it looks.

The person may be a designer. Talk about what they will see, not about code.
Give them one step at a time and wait for their answer before the next.

## 1. Have Ghost running

Run `pnpm dev:status`. If this checkout's Ghost is not running, start it with
`pnpm dev:up` and note that you started it. Leave a Ghost the person already
had running exactly as it is.

## 2. Build the kit

Run `pnpm email:test-kit`. It opens the folder when it finishes. If the person
says the emails are too tall for their testing service's preview, run
`pnpm email:test-kit --golden-post` instead: it renders a much shorter post
with every card, and is less useful for judging text. Use the same flag when
you re-render a single file later. Give the
person the zip's full path, `<repository root>/email-test-kit/email-test-kit.zip`,
and ask them to upload it and tell you when the emails are there.

## 3. Check one file at a time

Read `email-test-kit/GUIDE.md` in full. It is the only list of files, themes,
settings, known quirks and clients to check: take every detail from it, in its
order.

For each file, tell the person in a few short lines which settings are on, what
to look at, which known quirks to ignore, and which clients to open it in. Then
wait for their verdict for each client: looks right, or what looks wrong.
Record it before you move on. The file is done when every client the guide
lists for it has a verdict or the person has said to skip it.

## 4. Find the cause of a problem

When the person describes something wrong, ask what they see and where until
you can point to the part of the email it is in. Then:

1. Find that part in the file's HTML in `email-test-kit/`.
2. Find a theme where the guide or the person says the same part looks right,
   and compare the two files' HTML for that part. The difference, together with
   the settings the guide lists for each file, names the setting responsible.
3. Follow that setting into the rendering code:
   - [`email-renderer.js`](../../../ghost/core/server/services/email-service/email-renderer.js)
     turns newsletter settings into template data and renders the email.
   - [`email-design.ts`](../../../ghost/core/server/lib/email-rendering/email-design.ts)
     works out colours and styles from the design settings.
   - [`template.hbs`](../../../ghost/core/server/services/email-service/email-templates/template.hbs)
     and its [`partials`](../../../ghost/core/server/services/email-service/email-templates/partials)
     hold the email's layout and styles, with shared styles and the wrapper in
     [`lib/email-rendering/partials`](../../../ghost/core/server/lib/email-rendering/partials).
   - The HTML of each card in the post comes from its renderer in
     [`kg-default-nodes`](../../../koenig/kg-default-nodes/src/nodes), such as
     `button/button-renderer.ts`.
   - Domain terms are in the email service's [`CONTEXT.md`](../../../ghost/core/server/services/email-service/CONTEXT.md).

Explain the cause in plain words: which setting, which part of the email, and
why that client shows it differently. Propose a fix and say which other themes
it could change. Change code only after the person says go ahead.

## 5. Re-check after a fix

The running Ghost restarts itself when a `.js` or `.ts` file in Ghost Core or
the Koenig packages changes, but it does not watch `.hbs` files, and the
renderer reads the templates once per process. After changing a template or
partial, run
`touch ghost/core/server/services/email-service/email-renderer.js` so Ghost
restarts. Either way, wait until `pnpm dev:status` shows Ghost running again.

Run the focused tests for what you changed, such as
`pnpm nx run ghost:test:unit test/unit/server/services/email-service/email-renderer.test.js`
or `test/unit/server/lib/email-rendering/email-design.test.js`.

Then re-render only the affected file with `pnpm email:test-kit <theme-id>`,
where the theme id is the file name without its number and `.html`, such as
`card-dark` for `05-card-dark.html`. This does not rebuild
the zip, so ask the person to upload that one HTML file, check it in the same
clients, and give a new verdict. If the fix could change other themes, run the
full command and re-check those files too.

## 6. Report

When every file has a verdict, give the person a summary they can paste into a
pull request or a Linear issue: a table with one row per file and one column per
client checked, each cell pass, fail or skipped, followed by one line for each
failure or fix saying what was wrong and what changed.

If you started Ghost in step 1, ask whether to keep it running, and stop it with
`pnpm dev:down` unless they want it.
