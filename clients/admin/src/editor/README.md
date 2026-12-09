# Post editor

`clients/admin/src/editor/` is the React post and page editor: the screen, the
Koenig surface it wraps, the settings sidebar beside it, and the publish and
preview flows it opens, plus the restore screen that turns a local copy of a
lost draft back into a post. `api.ts` is the domain's public surface — the shell
mounts both screens lazily through it and everything else here is internal.

Once a signed-in admin is idle, the shell also fetches the editor screen and
Koenig through `api.ts`, so opening the first post doesn't wait on either
download.

The editor opens once it has the site's settings, config and site record and
the current user, which Koenig's cards are configured from. If one of them fails
to load with no copy cached, the editor shows its load error, and Retry reads it
again.

## The modules

| Module                                           | What it is                                                                                                           |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| [`engine/`](engine/README.md)                    | The pure, React-free save engine, change tracker and slug machine. No React, no network, every effect through a port |
| [`session/`](session/README.md)                  | The editing session that composes those three and is the editor's only writer                                        |
| [`settings/`](settings/README.md)                | The settings panel beside the editor and the sections that edit a post's non-body fields                             |
| [`publish/`](publish/README.md)                  | The publish options machine and the publish, update and email-failure flow                                           |
| [`preview/`](preview/README.md)                  | The modal that shows a post as the site renders it or as the newsletter it would be sent as                          |
| `editor-screen.tsx`                              | The route: loads the post, builds the session, and lays out the header, the surface and the sidebar                  |
| `post-editor.tsx`, `koenig-post-editor.tsx`      | The title, excerpt and feature image around the Koenig instances, and the Koenig integration itself                  |
| `editor-header-actions.tsx`, `editor-status.tsx` | The header's publish and preview controls, and the line saying where the post stands or why a save failed            |
| `use-save-feedback.tsx`, `save-toast.ts`         | The toast and button progress that report an explicit save, and the pure copy they show                              |
| `card-config.ts`, `use-post-card-config.ts`      | What Koenig's cards are told about the site and the post they are being edited in                                    |
| `local-revisions.ts`                             | Browser-local copies of drafts holding unsaved work: how they are stored, trimmed and read back                      |
| `email-size.ts`, `use-email-size.ts`             | The estimate of how large a post's newsletter would be, and when the editor makes it                                 |
| `restore/`                                       | The `/restore` screen: lists this browser's local copies and creates a new draft from any of them                    |
| `writing-focus.ts`, `use-writing-focus.ts`       | Hides the editor's chrome while the writer types and brings it back on a pointer move or scroll                      |
| `editor-font.ts`, `use-editor-font.ts`           | The font the writer reads the post in while editing, chosen in the settings panel                                    |
| `settings-open.ts`, `use-settings-open.ts`       | Whether the settings panel opens with the editor, as the writer last left it                                         |
| `lease/`                                         | Whether this tab may edit the document, read from the presence poll, and the avatar and notice for when it may not   |

Two small modules are shared across all of the above. `request-options.ts`
carries the editor's opt-out from the transport's session-expiry redirect, which
every request the editor makes passes: leaving the page would take unsaved
content with it, so the editor surfaces an expired session itself. Until a post
has opened nothing is unsaved, so a first read refused because the session has
expired reloads the page instead: the signed-out admin asks the writer to sign
in and then reopens the post. The opt-out belongs to whichever component starts
a fetch rather than to the cache entry, so a component reading a query key it
shares with a screen outside the editor opts out too. `layering.ts` carries the z-index a confirmation dialog opened from
inside another editor surface needs in order to paint above it.

## Title and excerpt limits

The title is held to 255 characters, counted as the server counts a title:
trimmed, with an emoji and its presentation selector as one character. Past
that the title says so beneath itself and nothing is saved, and a save the
writer asks for is refused with the same message. The inline excerpt is held to
300 characters, counted by code point, and its divider turns red while it is
past them.

## Opening the publish flow

A draft opens the publish flow from three places: the header's Publish button,
its keyboard shortcut and the preview's Publish. A published or sent post whose
newsletter failed opens it from the status line instead, which offers "Retry
now" on an email-only send and "View details" on a published post; the flow
then starts at its email-failure step. Whether a post qualifies is decided by
the flow's own `initialEmailError()`, and the button is offered only to roles
Core lets retry an email, so an Author sees the failure without it.

While the post breaks a rule a save checks, the header's Preview and Publish,
their shortcuts, the preview's Publish, Unpublish and Unschedule open nothing. The
rules are the save's own: an over-long title, excerpt, email subject, meta,
social card or code injection field, an invalid canonical URL, specific-tier
access with no tier, an empty author list, and a publish date staged for a time
that has not passed. Each opener is refused as a save the writer asks for is:
the status line names the rule in red in place of the status, nothing is sent,
and the writer is taken to the field. The title and the excerpt under it take
focus; a field in the settings panel opens the panel, and the field's pane when
it has one, and takes focus there. The email subject is edited in the preview,
so the preview opens on its email tab, its own save refused beside the subject. The preview's
Publish refuses an over-long subject in place: the preview stays open and turns
to its email tab, where the rule is named beside the subject. A refusal of any
other field from the preview's Publish closes the preview first. Update is refused by its save
and takes the writer to the field the same way.

Every opener stays unavailable until the publish inputs have loaded, and so
does the update flow behind Unpublish, Unschedule and a sent post's "Sent" in
the status line. When they fail to load, the header shows the error with a
Retry beside Publish, Unpublish or Unschedule, and for a post whose status line
offers "Sent" or the retry. A read that found the session gone asks for the
password in the editor's sign-in dialog first and reads again once the writer
is back; cancelling it leaves the error, a later background read that fails the
same way does not ask again, and Retry asks again. A published post's status
line reads "Published and sending" while its email is on its way and
"Published and sent" once it is submitted; an email-only send reads "Sent"
throughout. Hovering either, or focusing its link or button from the keyboard,
fades in who it reached ("…to N members of Weekly Digest"), the way a scheduled
post's status reveals its audience, and the posts list says the same on hover;
screen readers always read it. Neither a publish that emails nor a retry
waits for the send, so the status line shows it as the save or retry left it.

After successful completion, the editor follows the publish flow's celebration
handoff to the destination screen. Pages return to `/pages`; scheduled posts
and posts without email return to `/posts`. Immediately published posts with
email, including email-only sends and posts that were emailed previously, open
`/posts/analytics/:id`. Failed saves and rejected retries keep the flow open
so the writer can try again. A publish that emails, or a retry of a failed
send, opens analytics once Core accepts it, but no sooner than 1.5 seconds
after the writer confirms; the send's progress, and any failure after that, is
reported there rather than in the flow.

## Leaving the editor

The header's back link returns a post to the posts list and a page to the pages
list, with the filters and sort order the list was left with. A post opened
from its analytics screen or from the analytics overview instead reads
"Analytics" and returns to the screen it was opened from, path and query string
included. A post or page an app opened reads "Back" and returns to the app, at
the route the app was on when it asked, query and fragment included. Reopening
the app loses anything it kept only in memory, such as an open dialog. Those
screens, and Admin's app page, pass `editorReturnState()` from `api.ts` as
router state; apps never set it themselves. The editor accepts only a path
under `/posts/analytics/`, `/analytics` or an app's route,
`/apps/<installation id>`, and none with `.` or `..` segments. The return
survives a reload, since it lives in the history entry, but a new post never
gets it. While the link leads to analytics, the status line is hidden unless
the post's newsletter failed to send or a save failed.

The link shows its arrow alone at every width, as a square button with no
tooltip, and "Posts", "Pages", "Analytics" or "Back" stays its accessible name.

## Images

The feature image and the X and Facebook card images share one field: a file
picker and drop target, Unsplash while the site has it on, a preview, and
Remove. When the site has Pintura configured, a set image also offers Edit,
which opens it in Pintura; Save and close uploads the result and writes it as an
upload would. While Pintura is open or the edited image is uploading, Edit and
Remove are disabled and the preview shows the upload in progress. An edited
image that fails to upload is reported, leaves the original in place, and is not
counted as a saved edit.

## Dates and times

The publish date in the settings panel and the schedule in the publish flow
share one pair of fields, edited in the site's timezone. The date is typed as
`YYYY-MM-DD` or picked from a calendar. The button at the start of the field
opens the calendar with focus on the chosen day; the arrow keys move between
days, Enter picks one, and focus returns to the button. A click on the field
also opens the calendar but leaves the caret in the field: typing closes it,
and clicking back into the field keeps it open.

A typed date is taken on blur or Enter, and an emptied field puts back the date
already held. In the settings panel Escape puts it back too; in the publish
flow Escape closes the flow instead. With the calendar open, the first Escape
only closes the calendar. Text in another format is refused with
`Invalid date format, must be YYYY-MM-DD`, and a day the calendar does not
have, such as 30 February, with `Invalid date`. A refused date stays in the
field, marked invalid and described by the message, until it is corrected or
discarded; Cmd/Ctrl+S from the field saves nothing meanwhile.

The time is typed on the 24-hour clock, led by the site's timezone, as `HH:mm`,
`H:mm`, `HHmm` or the hour alone, so `20:00`, `2000` and `20` are all 20:00.
Surrounding spaces are ignored. A typed time is taken on blur, and an emptied
field puts back the time already held. Anything else, including three digits
such as `930`, is refused with `Must be in format: "15:00"` and stays in the
field, marked invalid and described by the message, until it is corrected or
emptied; Cmd/Ctrl+S from the field saves nothing meanwhile. Unlike the date,
the time ignores Enter and Escape.

While either field holds a refused entry, nothing goes ahead past it: the
publish flow's Continue, and in the editor the Publish and Update flows,
closing the settings panel and the back link, each take the writer back to the
field instead. The field reports the refusal in the blur that makes it, so the
click that caused the blur already meets it. Preview still opens. A field that
goes away, as the panel's section list does when a pane opens, takes its
refused entry with it.

A new date keeps the time of day already held, and where that time does not
exist on the new day because the clocks go forward, it moves forward with them.
Typing reaches days the calendar does not offer: a publish date still to come
is refused as a chosen time would be, and a schedule earlier than the flow
allows moves up to the earliest it does.

## Save feedback

The header's Update button, a contributor's Save button and Cmd/Ctrl+S report
the save they asked for. Each clears the previous save toast when it starts and,
once the server acknowledges the save, shows one describing the post's new
status against the status it had before: "Post updated" with a "View on site"
link for a published post, "Post updated" for a sent one and "Post saved" for a
draft. A scheduled post's toast reads "Post scheduled" and says when it will be
published or sent in the site's timezone, with the newsletter's audience when
one goes out, and links to the post's preview. A save that fails, is dropped or
is superseded shows nothing, as does one that lands with a different status
because a publish or revert ran ahead of it, and autosaves and the saves the preview and
publish flows make first are never reported.

The Update button reads "Updating..." while its save runs, "Updated" for two and
a half seconds once it lands and "Retry" after a failure; a contributor's Save reads
"Saving" and "Saved". Cmd/Ctrl+S leaves both buttons alone. Reverting a post to
a draft from the update flow shows "Post reverted to a draft." ("Page" for a
page).

A post that has never been saved has no status line. The save that creates it
reads "Saving…" there, and a first save that fails says why.

## Save problems

The status line is where a failed or refused save is reported: its reason, in
red, replaces the status until a later save lands, and stays shown when the
header otherwise hides the status line. A host limit's reason links its "please
upgrade" phrase to the host's upgrade screen. Retry beside the reason repeats a
failed save. There is none for a save the editor refused before sending, since
only fixing the field ends it, nor for a failed publish, schedule or unpublish:
a retry there would save the post without changing its status, so the publish
or update flow is where those are retried. While a collision blocks the next
save, its banner offers the ways out instead.

What the status line cannot hold has a banner above the header, which moves
down with the settings toggle beneath it: a collision, a deleted post, lost
access and a crashed editor, each with Reload or Copy content, and a newer
version saved elsewhere. Changes held back by a field's rule have no banner;
the field names its rule, and the status line does once a save the writer asks
for is refused over it.

The header row's actions line up with the settings toggle. A status that wraps
keeps its first line level with the back link and grows downward.

Below Tailwind's `sm` breakpoint the status stays on the header row beside the
back link, and the header's actions move to the bottom bar: the word count sits
in the bottom-left corner and the actions in the bottom right. The bar's
rightmost action, Publish, Update or Save, is a primary button there, and the
bar names no shortcuts, which still work. `editor-header-actions.tsx` builds one
list of controls and, below the breakpoint, portals them into a slot
`post-editor.tsx` keeps in its footer, so the header and the bar share order,
disabled states, refusals and flows. Only the controls move; the flows they open
stay mounted, so crossing the breakpoint keeps an open flow. A failed publish
inputs load shows its message and Retry there too. While the on-screen keyboard
is open the bar's actions are hidden with the word count.

## The lease

Behind the `editorLeaseV2` Labs flag, which needs `editorPresencePolling`, one
editor tab at a time may edit a post or page. Nobody holds a document until
someone edits it: opening one takes nothing, so a writer who only reads never
locks anyone out, and the first unsaved edit takes the lease. The presence
poll says who holds the document, and `lease/use-edit-lease.ts` turns that
into whether this tab is locked.

The editor reads `editorLeaseV2` once, when it opens, from the site config Admin
already has. Admin reads that config again only when a screen needs it and its
copy is more than five minutes old. A change to the flag therefore never
reaches an open editor: it takes effect in editors opened after Admin has read
it, and at once in a tab that loads Admin again. Turning `editorLeaseV2` off
does not release a tab that is already open.

`editorPresencePolling` is the switch that does. With it off the server
answers 404 for presence, which leaves every open tab with no lease to obey at
its next poll. A tab whose Admin has read the change stays with no lease until
the post is opened again, even if polling is turned back on. One that has not
asks again every five minutes, and takes the lease up again once presence
answers. An editor that opens with polling off has no lease either.

Admin builds older than `editorLeaseV2` read an `editorLease` key instead, and
the oldest of them read it live and run a lease that can discard typing. Core
never serves `editorLease`, whether it is saved, set remotely or set in config,
and the key must never be registered or reused.

- A tab opens for editing when nobody holds the document. It only watches,
  and asks for the lease at once when its first edit leaves it with unsaved
  work. From then on it holds the lease, saved or not, until it leaves,
  another tab takes over, or it shows the outdated notice below.
- A tab that takes a free lease checks that its copy is the latest. When a
  later version was saved by someone it never saw, the tab keeps what was just
  typed and stays read-only with the outdated notice described below, which
  offers Reload and Copy content. Its next save would collide, and what was
  typed can be any length, a paste included. The check is dropped if the lease
  is lost before it answers.
- A tab that held the lease and was given it back after its polls stopped long
  enough for it to lapse treats its copy as possibly behind, since someone may
  have taken the free document and saved meanwhile. It locks while it asks
  whether a later version was saved. If one was, a tab with nothing unsaved
  loads it, and one with unsaved work keeps that work and shows the outdated
  notice. If none was, the tab opens as it is. If the question fails or takes
  over five seconds, the tab opens and asks again, as described below.
- Two tabs that start within a moment of each other are settled by the
  server. The later one is put back to the copy it loaded, with no request,
  locks, and its card says what it typed was not kept. Unsaved work begun
  more than ten seconds earlier is not a lost race and is kept in the tab.
  When the loaded copy cannot be put back, the tab reads the latest one
  instead, and that read is dropped if the tab is no longer locked when it
  lands.
- When the holder leaves, every tab watching reads the latest copy and may
  edit, and the first of them to type takes the lease.
- After a takeover the tab waits before reading, so the previous holder can
  learn of it and its last save can land: three seconds when that holder is no
  longer on the document, and twelve otherwise, which is longer than the
  holder's next poll. Nothing the server lists says the holder's tab has heard:
  a later heartbeat can be another of its tabs, and the writer's own other tab
  is never listed. A tab of the same browser says so itself: it is told of the
  takeover at once, asks the server, locks, and answers that it knows, and the
  wait is then the three seconds. From another browser or device there is no
  such word, and the wait is the twelve.
- A tab that loses the lease saves its draft at once, then locks. Unsaved edits
  to a published post are never saved for the writer, so they stay in that
  tab: its card says the unsaved changes are still here and offers Copy
  content. An outdated tab that took the lease over and then loses it saves
  nothing, since its save could only collide, and keeps the outdated notice.
- A tab that becomes free to edit with unsaved work is not read over. It asks
  the server whether a later version was saved. If none was, it opens as it
  is. If one was, its next save would collide, so it stays read-only and a
  notice above the header says so, with Reload and Copy content. Reload asks
  first, then discards the unsaved work and reads the latest copy. When a save
  from this tab has already collided, the collision banner is shown alone,
  since it offers the same two ways out.
- An outdated tab stays outdated until the writer reloads it, whoever holds
  the lease meanwhile. It gives the lease up and only watches, so others are
  not kept waiting on it, unless the writer took the lease over to get there.
  Such a tab keeps the lease, through polls that fail, until someone else
  holds it.
  Another tab taking the free lease is not a race this tab lost: nothing it
  typed is put back, and it saves nothing. Until the reload the tab shows only
  the outdated notice, with no editing avatar or takeover card, and whoever
  holds the lease meanwhile appears among the viewers.
- While a tab that becomes free to edit catches up, it is locked and dimmed.
  Each read or question is given up after five seconds, which opens the tab on
  the copy it has. A read given up on replaces nothing when it lands later; if
  it found a later version, a tab with nothing unsaved offers it with the
  newer-version notice. A tab whose read failed or was given up on, or whose
  claim's question failed, asks again ten seconds later while it may edit,
  until it is told. Each ask that tells nothing, including one slower than
  five seconds, doubles the wait before the next, up to a minute. With unsaved
  work on an older copy it becomes outdated. With nothing unsaved it is
  offered the later version, never given it, and asks once more at the
  writer's first edit, becoming outdated if the copy is still behind. A reload
  whose copy was kept off typing begun meanwhile counts as no answer, and a
  post that is gone as no later version. A tab already known to be outdated
  stays so. An answer that arrives while a save from this tab is still out
  finds no later version, since that save may be the later version and its own
  answer says whether it collided.
- Closing or reloading the tab gives the lease up at once. A tab that dies
  without telling the server keeps the lease until the server's lease window
  runs out; Edit here or Take over does not wait for that.
- With no lease to obey, the editor behaves as it does without the flag: the
  flag off, a server that does not know the lease, a new post that has not
  been created yet, or presence failing. A tab that was locked behind someone
  first catches up as it does when the holder leaves: it reads the latest copy,
  or, with unsaved work on an older one, shows the outdated notice. If that
  read fails it asks again, as above. While there is no lease, others may save
  unseen, so the tab catches up again once the lease comes back. A tab with
  unsaved work from that spell that finds someone else holding the returned
  lease locks and keeps that work, with Copy
  content; it saves nothing, since the holder claimed a free lease and reads
  no later copy.

A locked tab shows the document read-only at 75% opacity, with the title and
body headings further dimmed to 60% opacity. It can be read, scrolled, selected
and copied from, and nothing in it can be changed. The editor is also read-only
for the moment before the server's first answer, except on a post this tab
has just created, which nobody else can be editing. That wait looks like an open
editor, at full opacity and with usable-looking settings, unless this tab's
last poll, usually from the posts list, saw someone else on the document.

| Part              | While locked                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Body              | Lexical's `setEditable(false)` on the Koenig instance, set again on each instance a reload mounts                                                                     |
| Cards             | No pointer input                                                                                                                                                      |
| Title and excerpt | `readOnly` fields; their keys that move into the body, and the title's paste handling, are off                                                                        |
| Feature image     | `inert`, since its controls have no read-only state                                                                                                                   |
| Writing area      | Dropped files are not inserted, and a click below the body does not add a paragraph                                                                                   |
| Header actions    | Disabled, and their shortcuts do nothing                                                                                                                              |
| Settings panel    | Document fields are disabled and custom controls are inert; a notice explains the lock and offers takeover. History, editor font, shortcuts and help remain available |
| Open flows        | The publish and update flows, the preview and the delete confirmation close; history stays readable, with Restore disabled                                            |

The editing avatar leads the header's avatar row: whoever is editing, including
the writer when this tab holds the lease, or their own avatar when another of
their tabs does. As soon as another person has the document open, the current
user appears too, as a viewer until they start editing. The rest of the row is everyone else with the document open,
and leaves that person out. Avatars always overlap, with the editing
avatar in front. While a lease is held, viewers are shown at half opacity over
individual opaque white backings, so their images cannot blend at overlaps.
While another person is present, writing keeps the editor UI visible. Their
arrival reveals any hidden controls; once they leave, typing hides the UI again.
The row keeps extra space before the header's actions. The avatar for this tab
shows a standard tooltip saying the writer is editing. Hovering or clicking
another tab's editing avatar opens a card that says who is editing and offers
Take over, or Edit here for the writer's own tab. Keyboard activation focuses
the card's actions; hover and automatic notices preserve writing focus. The same explanation and actions appear above the locked
settings fields. The card opens by itself when the writer needs
to know without asking: the lease was just taken from them, what they typed
was put back, or they typed into the read-only document. While a takeover
waits, the avatar carries a spinner.
Once a takeover finishes and this tab is editable, its avatar shows a success
popover with a green checkmark for three seconds, then returns to its normal tooltip.
After the takeover notification is dismissed, reopening the avatar shows the
normal editing status. Any unsaved-content message and Copy content action remain.

Take over and Edit here open a confirmation dialog before changing editing
access. The warning about stopping the previous editor and possibly losing
their unsaved content appears only in that dialog. Cancel leaves the lease
unchanged; if the previous holder leaves or another person becomes the holder
first, the confirmation closes.

The lease is advisory. The server refuses no save because of it, and the
collision check still decides a save built on an older version.

### What the lease reports

`lease/lease-telemetry.ts` reports to Sentry what the lease did in each editor
open. It sends lengths, counts and durations, never content.

- While the editor is mounted, every event carries these tags, with the flag on
  or off:
  - `editor_lease`: the flag as read when the editor opened
  - `presence_polling`: the live polling flag
  - `lease_state`: one of `off`, `none` (flag on but no lease to obey),
    `pending`, `free`, `mine`, `own_tab`, `other`, `taking` or `outdated`
  - `others_present`: `0`, `1` or `2+` other users on the post, while polling
- With the flag on, events also carry a `lease` context: counts of takeovers,
  losses, race reverts, outdated locks and fail-opens, the last poll's status
  (429 when the presence rate limit refused or held it back), how many polls in
  a row failed, the time since the last answer, the others present and the tab
  id.
- Each change of `lease_state` leaves an `editor.lease` breadcrumb.
- A failed save carries the tags of the editor that made it, plus
  `lease_lost_before_save` with the flag on. The tags travel with the save,
  since a save can fail after the editor has closed, when the scope says nothing
  or speaks for another editor. A conflict also carries `behind`: how far the
  server's copy had moved past the one the save was built on, in rounded
  seconds as Core's `post-save-collision` metric gives `behindS`, bucketed with
  the labels of its `sinceLastSave` (`negative`, `under-15s`, `15-60s`,
  `1-10min`, `10-60min`, `1-24h`, `over-24h`).
- Only an editor open with the flag on sends lease messages, and none once the
  editor has closed; a presence poll still out when it closes reports nothing.
  The reload messages below are the exception: they are sent with the flag on
  or off.
- Ages and sizes are buckets. `dirty_age`, how long the document's oldest
  unsaved edit has waited (a save that lands restarts it from the first edit
  made while it was out, unless it was a settings save that left the canvas
  for Update), is `under-2s`, `2-10s`, `10-60s`, `1-10min`,
  `10-60min`, `1-24h` or `over-24h`; from a minute on these are `behind`'s
  labels. `discard_size`, the change in plain-text length a discard makes, is
  `under-20`, `20-200`, `200-2000` or `over-2000`, each up to but not including
  its upper bound, so a rewrite of the same length reads small. `post_status` is the post's status then.
- `Editor opened` is sent for one open in a hundred, with the flag on or off,
  and carries `sample_rate`. It is the denominator for every rate below, in
  each arm.
- Messages are grouped by their fixed text. They carry `counted: true`, so
  Sentry's `Dedupe` keeps a repeat (see the [Sentry README](../sentry/README.md)),
  and the scope's `lease_state` is still the state the tab was in when the
  thing happened:

| Message                                     | Level   | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Editor lease discarded typing`             | warning | A lost race put back what the tab typed (`lease_event: race_revert`, with `dirty_age`; a revert that cannot run falls back to a reload, which sends the reload message instead), or a reload the writer confirmed on the outdated notice landed (`reload_discarded`, with `dirty_age` and `post_status`), with `discard_size` against the copy the document was loaded at                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `Editor lease outdated`                     | warning | Once per outdated lock: the tab's own claim found its copy behind (`lease_event: claim_behind`), catching up did (`catch_up`), the read after its own hold lapsed did (`lapse`), or asking again after a read that told nothing did (`recheck`), with `discard_size`, `dirty_age` and `post_status`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `Editor lease taken over`                   | info    | This tab finished a takeover (`lease_event: took`, with `took_result`: `mine`, or `outdated` when the copy it opened on was behind) or lost the lease (`lost`, with `dirty`, `dirty_age`, `post_status` and `flush_outcome`). A loss is sent once the draft save it sends has settled: `flush_outcome` is the save's result (`saved`, `failed`, `blocked`, `superseded`, `needs-retry`), why it was not sent (`not-draft`, `clean`, `suppressed`, `conflict`, `halted`, `disposed`), or `unsettled` when the page was hidden or closed, or another loss came, first. Unsaved work (`dirty: true`) with `flush_outcome` other than `saved` stayed in the tab, unless a later save carried it (`superseded`)                                                                                                                                                             |
| `Editor reload replaced unsaved work`       | warning | Either arm. A reload replaced unsaved work (a confirmed Reload on the outdated notice also sends `reload_discarded`, so count one of the two): `reload_source`, `reload_outcome`, `unsaved`, `save_in_flight` (`conflict_banner`, `outdated_notice`, `race_fallback`, `catch_up`, `lapse`, `recheck`, `newer_version`), `confirmed` (the writer answered a confirm; `false` includes the lost-race fallback, which discards by design), `dirty_age`, `discard_size`, `post_type`, `post_status`, and a `reload` context of the lengths and the read's duration                                                                                                                                                                                                                                                                                                         |
| `Editor reload left a newer version unread` | warning | Either arm. A reload found a later version and did not take it: refused or `superseded` over unsaved work, or `withdrawn` by the lease (`recheck` is always withdrawn: it only offers the later version), in which case a tab with nothing unsaved is sent too (`reload_outcome`, `unsaved`, and `save_in_flight`, true when a save of the tab's own was out, whose write the later version may be), with the tags above except `confirmed` and `discard_size`                                                                                                                                                                                                                                                                                                                                                                                                         |
| `Editor lease locked unsaved work`          | warning | A holder's lock found unsaved work without a loss being reported (`lease_event: locked_unsaved`, with `lease_state` the state before the lock, `own_tab`, `held_lease`, `dirty_age` and `post_status`): typing while failed open or pending, a lost race that left the typing in place, or work kept through a lease that lapsed while the tab was idle, hidden or offline (`held_lease: true`: the tab held the lease at some point while the work was unsaved). Once per unsaved stretch, however often the same work is locked again. The work stays in the tab, behind the lock. A lost race that puts the typing back sends `race_revert`, and one that cannot falls back to a discarding reload, which reports for itself; when that fallback fails too, the work is reported only if a later lock finds it. Work a loss reported (`lost`) is not reported again |
| `Editor refused typing while locked`        | warning | Once per lock, when it ends or the page hides, if keys were refused during it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `Editor lease failed open`                  | warning | At most once per reason per editor open, with `sample_rate`: every open for `first_answer`, `stale` and `lease_field_422`, one in ten for `unsupported`, which is mostly polling turned off. `last_poll_status` is the last poll's answer (`none` before any, `0` when nothing answered, `2xx`, `403`, `404`, `422`, `429`, `5xx` or `other`), `consecutive_failures` the failed polls since the last answer (`0`, `1`, `2-4`, `5+`), and `page_hidden` whether the page was hidden: an editor opened in a hidden page does not poll until shown, so its `first_answer` with `last_poll_status: none` is mostly a timeout, not an outage                                                                                                                                                                                                                               |
| `Editor opened`                             | info    | One open in a hundred, in both arms (`sample_rate`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

One stranded loss can send several of these: `lost` (or `locked_unsaved`), then an outdated lock,
then a confirmed Reload's `reload_discarded` and `Editor reload replaced unsaved
work`. Count harm by episode, not by event: unique `trace`, which spans one
Admin page load. The two discard messages measure `discard_size` differently:
`reload_discarded` against the copy the editor loaded, the reload message
against the copy that replaced it; the reload message is the one sent in both
arms. An unconfirmed replacement other than the lost-race fallback is
`message:"Editor reload replaced unsaved work" confirmed:false
!reload_source:race_fallback`, and should not happen; a lost race's discards
are `race_revert` plus the replacements with `reload_source:race_fallback`. A
catch-up read that fails, or that a tab with unsaved work gives up on, reports
nothing.

Every event also carries `admin_build`, the Admin build the tab loaded (see the
[Sentry README](../sentry/README.md)). Core's metrics line up with these reports
as follows. `post_type` is `post-save-collision`'s `resource`. `leaseFlag`, on
`post-save-collision`, `presence-poll` and `presence-leave`, is the server's
live flag, while `editor_lease` is the flag as the editor read it when it
opened, so the two can differ for a while after a change. On `presence-poll`,
the `leaseResult` values `took-from-own-tab` and `took-from-other-user` match a
`took` message with `own_tab` true or false, and `held-by-own-tab` and
`held-by-other-user` match `lease_state` `own_tab` and `other`.

## Editor font

The settings panel's Editor font row offers a choice of three fonts to read the
post in while editing (see the [settings
README](settings/README.md#editor-font)): the editor's own serif (Georgia), sans
(Inter) and mono (the system's monospace font: SF Mono on Apple devices,
Consolas on Windows). Only the editor changes; the theme, the preview and the
email never do.

A choice applies at once, so the writer can compare, and is saved as it is
made, as `editor.bodyFont` in the user's preferences, so it follows the writer
between browsers. Saves run one after another, so the last choice is the one
that holds, and the editor closing sends any choice still unsaved. A failed save
keeps the choice for the visit and says so. A writer who never chose reads
serif.

The editor lets Inter choose its optical size wherever
it sets text in Inter: the title, the excerpt and headings always, and the body
in sans. Admin pins Inter to its text design. In the editor, Inter follows the
font size instead, from its text design at 14px to its finer display one at
32px: the body and excerpt sit near the text design, and the title and larger
headings take the display one (`editor-optical-sizing` in `index.css`).

The font is set on the editor as `data-editor-font`. `index.css` maps each value
to Koenig's content font variables (see the koenig-lexical README) and to the
title and excerpt's own `--editor-display-*` ones. Sans sets the body in Inter
and keeps the headings, title and excerpt as they are. Mono sets everything the
writer writes in the monospace font: the title, the excerpt, the body, headings and the
text of callout, toggle, header, product and call-to-action cards. Captions, alt
text, buttons, bookmark previews and every control stay in Inter. Each font
carries its own sizes, line height and tracking, since the three set very
differently at the same size.

## Link suggestions

The link toolbar loads content search indexes on first use and shares them with
global search in the React Query cache. Staff edits update the saved name, slug
and URL in both searches; deletion removes the staff entry. Preference-only
saves reuse the loaded lists without another index request. Resource
invalidations make the next link search wait for fresh data. The shared parser
retains URLs, visibility and published dates for the toolbar's link decorations.

Saving the post being edited never reads the lists again, since each one is
every post, page or tag on the site. Each save writes the post as the server
answered it into the loaded lists instead: its entry moves to the front of the
posts or pages list, and any of its tags the tags list lacks, such as one the
save created, is added to the front of that one. This happens as each save is
answered, including one that lands after the writer has left the editor. A list
whose read is still in flight when a save lands, its first included, gets the
save once that read lands, since the read may predate it; the read itself is
neither cancelled nor repeated.

## Snippets

`use-post-snippets.tsx` gives Koenig's card menu every snippet on the site,
sorted by name. Owners, Administrators, Editors and Super Editors can also save a selection as
a snippet, overwrite one by saving under its name and delete one, each after a
confirmation; Authors and Contributors can only insert them.

Koenig inserts a snippet from its lexical clipboard JSON. Older snippets don't
always store that: some hold it encoded twice, and some only have mobiledoc.
`toSnippetValue()` in `snippet-value.ts` unwraps the first and converts the
second when the list is read, without writing anything back, so a snippet the
editor cannot convert to any content is left out of the menu.

## Email size

Inboxes clip an email of 100kB or more behind a "View entire message" link, so
the editor estimates the size of the newsletter a post would be sent as and
warns once it reaches that size: as an icon beside the word count that gives
the size when clicked or tapped, in the publish flow's options while it will send an email, and
above the email preview.

The estimate starts from the email preview endpoint, read without a newsletter
or audience, and measures its HTML in bytes. Every link between the post content
markers that starts with `http://`, `https://` or `/` is then counted at the
length the send rewrites it to for click tracking, the site URL plus 50
characters; replacement tokens and `#` are left alone. `estimateEmailSize()` is
that calculation.

Only a saved post that could still go out as a newsletter is checked: not a page,
not a published post, not one with an email record or marked email-only, and
not when the site has newsletters turned off in its default recipients. There is
no role gate. The version the editor opens with is estimated at once, and each
later saved version about 500ms after it loads; every version is estimated once,
in a cache entry of its own that the three places share. A failed estimate shows no
warning.

## Adding a settings section

1. Add the section's id to `SETTINGS_SECTION_ORDER` in `settings/sections.ts`,
   in the position it should hold in the panel.
2. Write the section component in `settings/`. It takes the narrow port from
   `settings/editor-settings-port.ts`, not the whole editing handle; a section
   that opens a pane rather than rendering fields in the list uses
   `SettingsSubview`.
3. Add an entry for the id to the `sections` map in
   `settings/post-settings-sidebar.tsx`. The map is also where the section's
   role gate goes: a role that cannot write the section gets no entry.
4. If the section writes a post field the session does not carry yet, add its
   key to `SETTINGS_FIELD_KEYS` in `session/settings-fields.ts`, together with
   the identity it is written as and any rule the save-time validator should
   apply to it.
5. Add the section's selector constants to the shared registry at
   [`packages/testing/test-data/src/selectors/editor.ts`](../../../../packages/testing/test-data/src/selectors/editor.ts),
   so the acceptance specs and the e2e page objects break together.
6. Add the section's locators and gestures to `editor.screen.ts`, consuming
   those constants.
7. Add an acceptance spec beside the others, named
   `editor-settings-<section>.acceptance.test.tsx`.
8. Describe the section in [`settings/README.md`](settings/README.md), in the
   place `SETTINGS_SECTION_ORDER` gives it.

## Writing an editor acceptance test

Editor acceptance specs are `*.acceptance.test.tsx` files in this directory, and
they follow the conventions in
[the acceptance tier README](../../test-utils/acceptance/README.md). What is
specific to the editor lives in `clients/admin/test-utils/acceptance/editor.ts`:

- `fakeEditorChrome()` serves the supporting reads the header, the card
  configuration and the email size check make, so a spec never mentions them.
- `fakeEmailPreview(bytes)` serves every post's email at a given size; a later
  call replaces the earlier one, which is how a spec changes the size between
  saves.
- `fakeEditorPost(overrides, normalize)` serves one post: later reads return what
  earlier saves sent, each save advances the collision token, and the capture it
  returns is what a spec asserts writes against. `normalize` stands in for a
  server that rewrites what it was sent.
- `submittedPost(capture, index)` reads the fields of a captured save, the most
  recent one by default.
- `editorReadLanded(queryClient, version)` resolves once a read of `version` at
  its `updated_at` has landed in the query cache and the editor has handled it,
  which is the only sign of a read the editor refuses. The copy a save writes
  into the cache does not count while the read after that save is in flight.
  `renderAdminApp` resolves with the `queryClient`.
- `fakeUnsplashPhotos()` serves one photo in the shape the picker lays out and
  inserts, and `UNSPLASH_PICKED` is the rendition the picker asks for.

- `fakePintura()` stands in for an already loaded Pintura script and
  stylesheet, records the images the editor is opened on and ends an edit with
  `save(file)`; it removes itself when the test finishes.

Four presets adjust the boot for a spec whose subject needs it. `withoutAutosave()`
boots with a debounce no run reaches, so a debounced autosave cannot be what an
assertion sees; `withFastAutosave()` is its opposite, for specs whose subject is
autosave itself; `withoutUnsplash()` boots a site with the integration off; and
`withPintura()` boots a site with Pintura configured, for use with
`fakePintura()`.

Assert writes with `await expect(saveApi).toHaveSavedFields({slug: "new-slug"})`,
which waits for the write and compares the named fields of the latest payload;
the other matchers the tier provides are listed in its README. Gesture through
`editorScreen` in `editor.screen.ts` rather than reaching for locators directly.

## Editing a draft together

Behind the private `editorCollaboration` flag (which needs `editorCardFields`),
several staff users can edit one draft at the same time. The body is then a
document shared through Ghost, which the server loads and saves; see the
collaboration service's README in `ghost/core/server/services/collaboration/`.

`collaboration/use-collaboration.ts` gets the editor into the post's room and
reports what the room says. While a tab is in a room:

- Koenig is mounted with the room and fills from the server, not from
  `initialLexical`. The hidden baseline instance is not mounted.
- The session never sends `lexical`, never autosaves for a body change and
  never counts the body as unsaved (`sharedBody` on the session and
  `ownsBody` on the change tracker). The title and settings save as always.
- Every save the session sends first asks the room to save, and is made from
  the version that save produced, so publishing and settings saves find the
  stored body current and don't collide with the room's saves.
- The session takes the post's version from the room's `saved` and
  `post-changed` messages; after `post-changed` the post is read again.
- The tab asks for no lease: people in a room don't hold the post against each
  other.
- The status line reads "Saved", "Saving…" or "Reconnecting…" from the room.

When the room ends (the body was written from outside it, the post was
published, Ghost restarted), the tab loads the post again and joins the new
room, or opens as today's editor when the post can no longer be shared. A tab
whose document format differs from the server's is read-only until Admin is
reloaded.

Only a draft that already exists when the editor opens is shared. A new post is
edited alone until it is opened again.
