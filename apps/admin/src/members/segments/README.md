# Segments in Admin (prototype)

A prototype of how segments are shown and managed in Admin. It lives on the
`poc/segments-ui` branch and is not meant to merge. It shows slice 1 of the
release, agreed in a design review, by way of something that works.

Tracked in [DYA-306](https://linear.app/ghost/issue/DYA-306).

## Why this exists

Saved member views became segments with no visible change. Segments are about
to be used to email posts and start automations, so renaming, changing or
deleting one now has consequences a saved view never had.

On `main` a segment can only be renamed or deleted, from a small popover on the
members filter bar. Nothing on screen says who made it or what uses it.

The outcome we want is a clear long-term vision for segments in Admin, and the
smallest set of UI changes that meets the needs of the first release while
already pointing where we want to go.

## The idea

A segment is a filtered list of members. The members screen already is where
that list is viewed, filtered, saved and edited, so segments get no screen of
their own. **Members is the only entry point.**

Other screens, such as the publish flow or an automation's trigger, choose or
create a segment through shared components, without sending anyone to the
members screen.

## Slice 1

- Segments are opened from the sidebar, under Members, in an order the site
  sets by dragging. The title is a heading, not a way between segments.
- A segment's page says it is one: a breadcrumb back to Members, who created
  and last edited it, and no New member or Import members.
- The filter bar holds only a segment's conditions. Nothing sits beside an
  unchanged segment's filters. Changed, they offer Reset and Save changes,
  and saving shows who is affected before it updates the segment.
- Rename and delete are on Edit segment, in the header.
- Save segment, and Save changes, appear once there is something to save.
- Filtering is unchanged from main.
- Other screens choose a segment with the picker, and make one in place with
  the builder, which offers suggestions to start from.

## Primitives

The building blocks, and why each one exists.

| Primitive                                                                                                    | What it is                                                                                                             | Why                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Segment                                                                                                      | A name and a member filter, with an id.                                                                                | The record emails and automations point at.                                                                                                                                                  |
| Segment URL ([segment-route.ts](segment-route.ts))                                                           | `members?filter=…&segment=<id>`                                                                                        | The id says which segment is showing. The screen still knows after its filters change, and two segments with the same filter are told apart. On `main` a view is matched by its filter text. |
| Sidebar                                                                                                      | Every segment, as a shortcut under Members, in the site's order.                                                       | Segments are made on purpose, so each one earns its place. Showing all of them keeps them few.                                                                                               |
| Save popover ([save-segment-popover.tsx](save-segment-popover.tsx))                                          | Name, under the filter bar's Save segment.                                                                             | Saving the filters already on screen. The member list behind it is the preview.                                                                                                              |
| Edit segment ([edit-segment-button.tsx](edit-segment-button.tsx))                                            | A secondary button in the members page header while a segment is open. It opens the name with Delete, Cancel and Save. | Renaming and deleting act on the segment, so they sit with it, not on the filter bar.                                                                                                        |
| Confirmations ([segment-dialogs.tsx](segment-dialogs.tsx))                                                   | The update and delete dialogs.                                                                                         | Where "this is serious" is said, and nowhere else.                                                                                                                                           |
| Segment list ([segment-list.tsx](segment-list.tsx))                                                          | Search, each segment with its member count and a tick on the one chosen, and a last "New segment" row.                 | One list for every place a segment is chosen.                                                                                                                                                |
| Segment picker ([segment-picker.tsx](segment-picker.tsx))                                                    | A form field that opens the list.                                                                                      | For any screen that needs a segment chosen.                                                                                                                                                  |
| Segment builder ([segment-builder.tsx](segment-builder.tsx))                                                 | One form, shown as a dialog or as a popover: suggestions, filters, a live list of matching members, and the name.      | Creating a segment where there is no member list in view.                                                                                                                                    |
| Suggestions ([segment-suggestions.ts](segment-suggestions.ts), [suggestion-chips.tsx](suggestion-chips.tsx)) | A row of segments to start from, above the builder's empty filter bar. Picking one fills in its filters, and the name. | A blank filter is a hard start. Each place chooses which to offer.                                                                                                                           |
| Usage                                                                                                        | Which scheduled posts and automations use a segment.                                                                   | It is what makes changing or deleting one serious.                                                                                                                                           |
| Facts ([use-segment-facts.ts](use-segment-facts.ts))                                                         | Who created a segment and who last edited it, and when.                                                                | Read from History, where Ghost keeps authorship.                                                                                                                                             |

### Picker options

The picker takes what a place needs:

- `showCounts`: whether each segment shows its member count.
- `create`: how a new segment is made from it. `'popover'`, `'dialog'`, or
  `false` to leave the "New segment" row out.
- `suggestions`: segments the builder offers to start from. `useSegmentSuggestions`
  gives the defaults this site can use. Left out, none are offered.

## Core flows

### Create from the members screen

Filter the list as always, then **Save segment**, which appears once there is
something to save: a filter with a value, which is when the list is filtered
at all. A popover asks for the name, and saving opens the segment.

Why: you see exactly who matches before you name it. The filters and the list
are the builder, so a second one on this screen would be a smaller copy of the
page. Before there is a filter with a value there is nothing to save, so there
is no button that would only send you to the missing step.

### Create from another screen

Open the segment picker, choose **New segment**, and the builder opens as a
popover hanging from the picker, or as a dialog. The segment saved becomes the
one chosen.

Why: nobody is sent away from what they were doing. The builder lists the
members a filter matches as it is built, because the members screen isn't there
to show them.

The builder asks for the filters first, with any suggestions a place offers
above them. Once they match someone it widens, lists the members, and asks for
the name under them. A suggestion fills in the name too.

Why: it is the members page's order, filter, see who is in, then name it at
the save, so the builder works the same way. What to call a segment often
follows from who it turns out to hold. The **Filter first** prototype switch,
turned off, asks for the name first instead.

### Open a segment

From the sidebar, under Members. Every segment has a shortcut there. The
sidebar shows the first five and folds the rest behind "Show N more".

With a segment open, a breadcrumb leads back to every member, as on a member's
own page: **Members › its name**. Under the small title it is the title itself,
Shade's breadcrumb as a member's page has it. Under Admin 7's large title it
sits small above the large name, as in Admin7Vision. Who created and last
edited the segment sit underneath.

The page is the segment's, not the members list: New member and Import
members aren't offered, because a member added or imported there joins the
segment only if they happen to match its filters. Export and the bulk actions
stay, as they act on the segment's members.

### Edit a segment's conditions

Change the filters while a segment is open. Nothing is saved by the change.
An unchanged segment has nothing beside its filters: to stop seeing them,
leave the segment. Once they change, **Reset** and **Save changes** appear
beside them. Save changes offers two things:

- **Update** the segment, after a confirmation showing the member count before
  and after, and naming what uses the segment.
- **Save as new segment**, which leaves the original alone.

Removing every filter doesn't leave the segment. It stays open, changed, with
the bar empty and its Filter button showing, and Reset beside it. Save changes
comes back once there is a filter to save. You leave only on purpose: with
Reset, or by opening something else. "Show all members", on an empty list,
also leaves it.

Why: whatever uses a segment follows it, so changing who is in it should never
happen by accident. And replacing a segment's only condition used to mean
adding the new one before removing the old, because removing it first threw
you out to All members.

### Rename, delete

From **Edit segment**, in the header while a segment is open. It opens the
label picker's edit row: the name, **Delete** on the left, **Cancel** and
**Save** on the right. Enter saves, Escape cancels.

- Rename has no confirmation: everything refers to a segment by id.
- Delete asks first, in a dialog rather than in the row as a label's does,
  because a segment can be in use. The dialog says the two things that
  matter: "Deleting this segment removes it for all staff. Your members won't
  be changed or removed." When something uses the segment, it is blocked, and
  the dialog names what to change first.

### Use a segment

Both are mocks, to see how it looks:

- **Publish flow.** Segments are listed under "Specific people", between tiers
  and labels. The count says how many would get it ("13 specific
  subscribers"), as the server counts a segment named in a members filter
  (`segment:'<id>'`, with the `segmentEmails` flag on). A post's email
  recipients can't name a segment yet, so it still can't be sent to one.
- **Automations.** "Member entered segment" is a trigger in the chooser for a new
  automation. Its card asks for the segment with the picker, and a new one can
  be made in place.

## Decisions and why

- **Members is the only entry point.** We tried a Segments item in the sidebar
  with its own page, then segments under it. A segments page kept
  shrinking to a list of links back to the members screen.
- **One concept, not views and segments.** Every saved view is a segment, and
  shows in the sidebar as saved views do on main.
- **No switching from the members page.** Admin 7 is reworking navigation, so
  moving between segments from the title, or anywhere on the members page,
  waits for that. The sidebar is the way between them.
- **A segment's page isn't the members list.** It doesn't offer New member or
  Import members, which would add members who join the segment only if they
  match it.
- **Filters are left as they are.** What changes filtering changes it for every
  filter in Admin, so it waits for the members page and filtering overhaul.
  Suggestions stay in the segment builder, where they help most: an automation
  or the publish flow has no member list to filter.
- **The filter bar is for conditions; the segment is acted on elsewhere.**
  Beside a segment's filters there is nothing until they change, then
  **Reset** and **Save changes**. There is no Clear on an unchanged segment:
  its filters are the segment, and leaving it is how to stop seeing them.
  Clear stays for filters that aren't a segment's. Rename and delete moved off
  the bar ("Edit view" sat there on main), because they act on the segment,
  not on what it filters. Tried and dropped on the way: a ••• by the title,
  which competed with the header's own ••• (and that menu deletes members, so
  "Delete segment" there sits beside "Delete members"); a pencil on sidebar
  rows, which was noise on something passed through constantly; and "Edit" at
  the end of the line under the title, which made a line of facts look
  clickable.
- **Seriousness follows consequence.** Nothing for a rename, clarity for a save,
  a real confirmation for a change of conditions or a delete.
- **Delete copy says who loses it, and that members are safe.** Staff is
  Ghost's word for the people who use Admin, as in Settings → Staff; "users"
  would mean staff or members. "Can't be restored" was dropped: the dialog
  is there to show a delete is harmless to members, and the button already
  says Delete segment.
- **Usage is only mentioned when it matters.** Nothing says "not used". What
  uses a segment is shown when it is about to be changed or deleted.
- **Suggestions, not templates.** The builder can offer a few segments to start
  from, on one row above its filter bar while it is empty, scrolling sideways
  with faded edges (`suggestions`, off unless a place passes them). Picking
  one fills in its filters, and the name if none is typed. A name a suggestion
  filled in is the suggestion's until it is edited: another suggestion
  replaces it, and clearing the filters clears it. Templates in front of every
  new segment would be a step more for anyone who knows what they want. Only
  suggestions the site can use are offered: open rates need open tracking,
  paid members need Stripe.
- **Each place chooses its suggestions.** A place passes the defaults
  (`useSegmentSuggestions`), its own, or both. Whatever it passes, the builder
  leaves out any the site already has: one whose filter a segment has would be
  a copy, and one whose name a segment has couldn't be saved.
- **Every segment is in the sidebar, with no pinning.** Segments should be
  made on purpose. A segment that shows to the whole team is one someone
  thought about, and the list stays short. It is what main does with saved
  views, so nothing changes on upgrade. Pinning was tried, from the segment
  menu and the save form, and it made every save ask a question few needed
  answered. Unpinning on hover in the sidebar, as apps do, made rows vanish
  under the pointer.
- **The order is the site's, set by dragging in the sidebar.** Every list of
  segments reads it: the sidebar and the picker. It is part of how a team
  organises its segments, so it is shared, as the order of newsletters and
  custom fields is. Staff who can change segments drag a row onto another to
  take its place. While the list is folded, only the rows in view can be
  dragged. A new segment goes last.
- **The sidebar folds a long list.** It shows five, then "Show N more", which
  opens the rest in place and becomes "Show less". The segment on screen
  always shows. Under the Admin 7 design the list opens whenever Members does
  and can't be closed, so without the fold a site with many segments loses
  the rest of its sidebar.
- **Save buttons stay enabled.** Saving says what is missing and the button
  offers to retry, as Ghost's other forms do.
- **Built from Shade.** The forms use Shade's field components and the lists its
  list rows.
- **Counts sit beside names**, in the quieter grey, the way the page title shows
  its own count.

## Open questions

To explore, and to take to design.

- **Is Edit segment in the header too loud for a rare action?** It is a
  labelled secondary, with the segment's pie icon. On a phone the label is
  hidden and the pie alone doesn't say "edit"; the tooltip does.
- **Is editing a segment's conditions in the first release?** It needs an API
  change.
- **The builder's order: name first, or filters first?** Leaning filters
  first, now the default. Three ways were considered:
  - **Filters first, the name once they match someone** (the default).
    Suggestions and filters, then the members they match, then the name under
    them, as on the members page.
  - **Name first.** The name is asked for, and focused, before anything is
    chosen, though what to call a segment often follows from who it turns out
    to hold. Try it by turning the **Filter first** prototype switch off. It
    changes every builder: the dialog, the popover and the automation
    trigger's.
  - **Two steps, with Next,** as adding a recommendation is: filters and
    members first, then Next for the name. Clearest about the
    order, but a step more for a small form, and the popover would change
    size between the steps. Not prototyped.
- **Where else usage shows.** A tooltip or a link, beyond the confirmations.
- **Emailing a segment regardless of newsletter subscription.** Today a post
  reaches only the segment's members who subscribe to the newsletter. This is a
  product question on the ticket for emailing a post to a segment.

## Explored and deferred

Tried on this branch, and left out of slice 1. Each is in the branch's
history.

- **Switching from the title.** The members title opened the list of every
  segment, with All members first and a pencil on each row to rename or
  delete it, as the label picker edits labels. Deferred with the Admin 7
  navigation work.
- **Manage segments.** A modal with a table of every segment, opened from an
  icon in the members page header. With every segment in the sidebar, the
  sidebar is the overview, and each segment is managed by opening it.
- **A new-segment state on the members page.** "New segment", and later
  Filter, opened the filter bar before there was a filter, with the
  suggestions above it and Cancel beside it. Put back with the rest of the
  filter experiments.
- **Suggestions in the Filter menu.** Filter as on main, with the suggestions
  as the menu's first items: first a group of rows, each with its conditions
  and member count, which pushed the fields down and couldn't be dismissed;
  then pills on one line under the search. For the filtering overhaul.
  Another option for then is to show them only while a site has no segments,
  so they go on their own with no dismissing to remember.
- **Segment pills, for Admin 7.** Admin7Vision's row of segment pills under the
  members list's header, in place of the sidebar's list, shown only on the
  members list. It is on the local `poc/segments-admin7-tabs` branch, behind a
  Tabs prototype switch, for the Admin 7 navigation work.

## Real and faked

| Real                                           | Faked                                                                                           |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Editing a segment's conditions                 | "In use", from a switch in the prototype controls                                               |
| The site's order of segments, `PUT /segments/` |                                                                                                 |
| Created and last edited, from History          | Whether the sidebar shows every segment, kept in the browser's local storage                    |
| Member counts                                  | Segments in the publish flow: listed and counted, but the post can't be sent                    |
|                                                | The automation trigger: saved as a free signup automation, with the segment kept in the browser |

Nothing here needs a migration.

## Notes for Shade

Found while building this, for design:

- **A row's highlight reaches 16px past it on each side**, even with hover
  off. A list or table in a scrolling box needs a 16px gutter, or the box
  scrolls sideways. The builder's member list hits it.
- **The inset row variant doesn't pull in a clickable row's click area.** Its
  rule is less specific than the one it overrides.
- **In dark mode, outline buttons all but disappear on a dialog.** Their border
  is a dark grey at 70% opacity on the lighter dialog surface. Cancel looks
  like this in every dark dialog.
- **In dark mode, the filter bar has no shape inside a Dialog.** Its background
  is the Dialog's surface colour. `SettingsModal` uses the page background, so
  the bar would show there. Moving the builder to `SettingsModal size="sm"`
  would also match the custom field dialog's width, padding and title.
- **`PageHeader.Title` takes a `Breadcrumb` child**, drawn above the heading.
  Under a large title the breadcrumb in `PageHeader.Left` stays in the header
  row, which is pulled up beside the large heading, so it lay over the line
  under it. The prototype changes Shade for this.

## What a real version needs

- **Segments API.** Accept a change of filter. Return created and last edited,
  and member counts, with each segment. The prototype makes one count request
  per segment and reads History in the browser.
- **Reordering.** `PUT /segments/` takes every segment's id in the order
  wanted and refuses an order that leaves one out. It needs a keyboard way to
  move a row: Enter and Space on a sidebar row open the segment, so the
  prototype has none.
- **Sidebar fold.** Whether the sidebar shows every segment belongs with the
  staff user's other navigation preferences.
- **Comparing filters.** A segment shows as changed when the filter in the URL
  isn't its own, compared as text. A filter saved by another client with its
  conditions in another order opens as changed. They should be compared by
  meaning.
- **Filters Admin can't show.** The members screen drops any condition its
  filter controls can't express, such as an open rate "at least" 50, and
  rewrites the URL without it. A segment saved with one opens as changed and
  lists the wrong members. A segment made through the API, or by another
  feature, can hold such a filter, so the segments API should refuse one, or
  Admin should show it read-only.
- **Usage.** A lookup of the scheduled posts and automations that use a segment.
- **Members filter bar.** Its actions now sit beside the filters instead of over
  a fixed strip. That fix belongs in the shared component.
- **Tests.** The saved views tests aren't updated, and two segment API tests
  fail on purpose because a filter can now change.

## Trying it

```bash
pnpm dev:up dev:fake-mailgun
```

Open Members. At the bottom of the screen are the prototype controls:

- **No segments** shows the site as if it had none.
- **Clear** deletes every segment, for real, and resets the prototype's own
  state: the sidebar fold, pretend usage, the automation mock. **Seed** puts
  back the segments the prototype is shown with. Seeded
  segments are created now, by whoever seeds them.
- **In use**, while a segment is open, pretends a scheduled post and an
  automation use it, so the dialogs that say so can be seen.
- **Filter first**, on by default, has the segment builder ask for its filters
  first and the name once they match someone. Off, it asks for the name first.
- **Builder dialog** and **Builder popover** open the segment builder.

## Snapshots

Three earlier directions are tagged locally, each one checkout away:

- `poc-segments/a-segments-sidebar-item`: a Segments item in the sidebar with
  its own page, pinned segments under Members.
- `poc-segments/b-pinned-under-segments`: pinned segments under Segments.
- `poc-segments/c-members-only`: Members as the only entry point, the direction
  slice 1 grew from.
