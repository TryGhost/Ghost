# Segments

Segments covers named filters over members, which Admin's members list shows as saved member views.

## Language

**Segment**:
A named NQL filter that selects members, listed in the site's order of segments.
_Avoid_: Saved member view, when talking about the server

**Saved member view**:
What Admin's members list calls a segment. Segments were first stored as entries of the `shared_views` setting, which the posts list's saved views still use. A migration moved them to the `segments` table, and the service no longer reads or writes the setting: a member view written to it through the settings API is not a segment.

**Segment id**:
An ObjectID the segment is given when it is added, as the rows of Ghost's other tables have. Callers treat it as opaque. A saved member view in the setting had no stored id, so the API made one from the view's filter; the migration gave each moved view a new id.

**Segment slug**:
A readable name, such as `all-paid` for "All paid", which names the segment in a members filter without quotes. The caller that adds a segment can give its slug, which is used when a filter can name a segment by it and no other segment has it, and rejected otherwise. Without one, the server mints it from the segment's name. A rename keeps it, and nothing changes it: an edit can give back only the segment's own slug. No two segments have the same slug, and a deleted segment's slug can be given to a segment added later.

**Segment in a filter**:
A members filter names a segment by its slug with the `segment` key: `segment:all-paid` selects the segment's members, `segment:[all-paid,engaged]` the members of any of them, and `segment:[all-paid+engaged]` the members of all of them. `segment:-all-paid` and `segment:-[all-paid,engaged]` leave them out, which keeps every member the segment doesn't select, including a member with no value in a field the segment tests. It combines with every other condition, as in `segment:all-paid,status:paid`, and can sit inside a negated group. A slug needs no quotes but can have them, and its case doesn't matter. A segment's id doesn't name it. A text value that is no segment's slug, such as a quoted id, is rejected with a 422 as a segment that doesn't exist, and a value that isn't text is a 400 invalid segment filter: the filter parser reads an unquoted value made only of digits as a number, and `null`, `true` and `false` as themselves. The members model's first filter step reads the segments a filter names, so whoever runs a members query, resolving its filter reads them from the segments table, in the query's transaction when there is one, and replaces each `segment` statement with the segment's own filter. The Admin API's restricted-field check sees only the request's filter, so a segment's filter is held to the same check itself, when it is saved and when it is used. A segment that doesn't exist is rejected rather than ignored, and a segment's own filter can't name another segment. A post's visibility can't name a segment: access is checked in memory against one member, without reading segments. A post's email recipients can, as [In an email](#in-an-email) describes. The memberSegments flag decides what a caller may ask for at the Admin API: while it is off, the members list, export and bulk actions reject a filter that names a segment with "Segments cannot be used in this filter.", in the filter stage they declare. The members model doesn't read the flag, so Ghost's own reads of a stored filter, such as a post's recipients when its email is sent, always resolve the segments it names. A server without segments in filters rejects the `segment` key as an unknown column, so a filter that names one never selects more members there.

## Storage

Segments are rows of the `segments` table, in the order of the table's sortable collection. The service reads and writes the table itself, with Knex. It rejects a name another segment has. Two segments can have the same filter under different names.

The service takes a segment's name, filter and slug as plain text and holds each to its rules itself, so every caller gets the same checks. A value that breaks a rule is rejected with a validation error that gives the rule's message and the field, which the API answers with a 422. A segment's filter passes the same check when the segment is saved with it and when the segment is used: it has to be valid NQL, which the parser that reads every members filter can read, it can't name another segment, and it can't name a field the Admin API withholds. Its keys aren't otherwise checked against the members' fields. An import leaves out a segment whose filter fails and reports it. A stored segment isn't checked when it is read, so one whose filter fails keeps loading and listing: a segment saved before the check can have one, and so can a saved member view the migration moved to the table. It fails when a members query uses it and when an edit keeps its filter, a rename or a save of the filter it has included, with the error a save of that filter fails with, which names the segment. An edit that gives it a valid filter is accepted, and it can still be reordered and deleted.

## Order

Every list of segments is in the site's order. A segment is added after the others, and a reorder puts them all in a new order, given as every segment's id in the order wanted. A reorder that leaves a segment out, names one twice or names one that doesn't exist was made from an out-of-date list, and is rejected without changing anything. A reorder changes only the order, so no segment's `updated_at` moves, and anyone who can edit a segment can reorder them.

## Slugs

A segment's slug is minted from its name as a custom field's key is (`server/lib/slug.ts`), with a hyphen between words where a key has an underscore: the name is transliterated to ASCII and lowercased, invisible characters and apostrophes are dropped, and each run of other characters becomes one hyphen, with none at either end. The result is cut to leave room for a number within the column. A minted slug is one the filter parser reads back as itself when a members filter holds it without quotes, as `segment:<slug>`, and the parser decides that: a name that mints something the parser reads as something else, such as `2024` (a number), `null`, `true` or `now-1d` (a date), gets `segment-` in front, and a name that mints nothing, such as a name of emoji, gets `segment`. When another segment has the slug, the new segment gets `-2`, `-3` and so on. A stored slug, a slug a request gives and a slug a filter names are checked for their format only, so a change to the filter parser can't make a stored segment unreadable.

A slug a caller gives is held to the same rules: its format, and the filter parser reading it back. An import gives each segment the slug it had on the site it was exported from, when that is in a slug's format, and adds the segment again without one, for the service to mint, when the service rejects it. A segment the import added earlier can be minted the slug a later segment of the file had, and that later segment then gets a minted slug too. The migration that mints a slug for each segment stored before segments had slugs carries its own copy of the minting, so that a later change to the service's minting doesn't change what the migration does.

## Times

A segment has the time it was added, `created_at`, and the time it was last edited, `updated_at`. An add writes one time to both, so a segment has been edited when `updated_at` is later than `created_at`. Both are stored to the second in UTC, and a command returns them as a read of the segment would. An edit that leaves a segment's name and filter as they are writes nothing, so its times stay as they were. A segment the migration moved from the saved views setting has the time the migration ran, as the setting held no time for a view, and a 6.80 migration gave each segment that had never been renamed its `created_at` as its `updated_at`. An import adds each segment through the same command as any other, so an imported segment is created at the time of the import and hasn't been edited, whatever times the file holds.

## Names

A name is taken when the table's unique index rejects it, so the database's collation decides which names are the same. A name a request gives is trimmed first. MySQL's default collation, `utf8mb4_0900_ai_ci`, ignores case and accents, so "vip" is rejected when "VIP" exists and "Café" when "Cafe" does, and it counts spaces, so names that differ in their spaces are different names. A site whose tables have the older `utf8mb4_general_ci` also ignores trailing spaces. SQLite compares bytes, so there names that differ only in case or accents are different names, until SQLite support is removed. An import numbers the names it adds ignoring case and surrounding whitespace, and takes the next number when the index rejects one.

## Concurrent writes

No lock keeps writers apart. The table's unique indexes reject a name or a slug another segment has, including one another request takes at the same time, and the database's error names the index. A taken name rejects the segment, and so does a taken slug the caller gave. A minted slug another request takes at the same time is skipped, and the segment is added under the next one, so segments added at the same time whose names mint the same slug are all added. Segments added at the same moment can get the same position, and are then listed in the order of the table's tie-break.

## Changes

Each command reports one change: `SegmentAdded`, `SegmentEdited` or `SegmentDeleted`, with the whole segment before and after. An edit can change the name, the filter or both, and leaves out what it doesn't give, so a change of filter can't undo a rename made since the caller read the segment. The service root records each change in History as an action on the segment (added, edited or deleted), with the segment's name. An edit records one action for each thing it changed: a rename is an edit with the previous name, and a change of filter is an edit with the action name `conditions_changed`. A reorder reports nothing, so History doesn't record it: the order is a visual preference, and dragging segments around would fill History with entries. Changes made while segments were stored in the `shared_views` setting were recorded as edits of that setting, and those entries stay as they are. An edit that leaves the name and the filter as they are changes nothing and reports nothing.

A read of a segment with `include=history` returns the segment's history, as a read of an app installation does: the `added` and `edited` actions History holds for it, newest first, each with the staff user who made it as their id and name. A user who has since been deleted keeps their id, with no name. Who added a segment is the actor of its `added` entry and who last edited it the actor of its newest `edited` entry, so nothing about who changed a segment is stored on it. A segment added by an import, which has nobody acting, or before History recorded segments, which includes every segment moved from the saved views setting, has no `added` entry. Every staff user who can read segments can read this, while only Owners and Administrators can read History itself.

## Reading a segment's members

Code inside Ghost reads a segment's members through the service, by the segment's id, which a later segment never reuses as it can a slug. There are two reads. `members` returns the segment as it read it and the ids of the members its filter selects. `membersAmong` returns which of a list of member ids the segment selects, and `hasMember` is `membersAmong` for one id, so it reads and fails as `membersAmong` does. There is no API route for either: the members list answers the one-member question with `filter=id:'<member>'+segment:<slug>&limit=1`.

Both compile the segment's own filter through the members model, as the members list does, so they select the members `segment:<slug>` selects there. Each selects only `members.id` in one statement, without the members list's pages, count or relations, which is what makes reading a large segment cheap, and joins a caller's transaction. `members` reads every id of the segment into one array, in whatever order the database returns them, so it holds the whole segment's ids in memory, and either returns every id or throws. `membersAmong` checks its whole list in one statement, so the caller chooses its size; 1,000 ids per statement has been measured.

An id no segment has fails either read with `SegmentNotFoundError`, and a stored filter that isn't valid NQL or names a segment fails it with the error a save of that filter fails with, which names the segment, as it fails on the members list. Neither read checks the memberSegments flag, as browse and read don't: they run the segment's own filter, which can't name a segment, so the flag changes nothing in them.

## In an email

A post's email recipients, which the Admin API takes as `email_segment` with `newsletter` when a post is published or scheduled and stores in `posts.email_recipient_filter`, are a members filter, so they can name segments to send to and to leave out, combined with any other condition. The email goes to the members the filter selects who subscribe to the newsletter and can be emailed. Recipients nobody is in can still be sent: the email is created and goes to nobody. Recipients that name a segment that doesn't exist are rejected when the post is scheduled or published.

The email keeps the post's recipients as written, slugs included, in `emails.recipient_filter`. Segments are read when the email's audience is prepared, by the members model as for any members query, so a segment edited between scheduling a post and sending it is sent as edited. Preparing the audience is the only time the filter runs: once preparation completes the recipients are stored, and every later attempt to send the email, a retry included, reuses them. A preparation that didn't complete is started again and reads the segments again.

The memberSegments flag decides whether a caller may give a post recipients that name a segment. The posts service checks it at the API's edge, before it saves a post, by comparing the recipients the save asks for with the ones the post has: while the flag is off, a save that asks for other recipients that name a segment is rejected with "Emails cannot be sent to a segment yet.". The Post model's save doesn't check it.

A pending send keeps its segments when the flag goes off. A post scheduled to a segment is published at its time and its email goes to the segment's members, an edit that keeps its recipients is saved, and so is unscheduling it. The checks before its email is created and the preparation of its audience read the post's stored recipients through the members model, which resolves segments whatever the flag says, so an email published while the flag was on whose audience isn't prepared yet, or whose preparation is retried, is still sent to the segment.

## In use

**Pending send**:
A post's email whose audience isn't prepared yet. A post has one while it has a newsletter and it is scheduled, or is being published by the save in hand, or has an email the send job hasn't finished preparing the recipients of. Preparing the audience is the last time the post's recipients are run, so it is when the send stops being pending. An email that fails before then is still pending until a retry prepares it. A draft with no email has no pending send, and neither has a post that was published or sent without an email, as an imported one is.
_Avoid_: Scheduled email, queued send

**Binding**:
A row of `posts_segments` that says a post's pending send names a segment, to send to or to leave out. Posts own the bindings: the posts' bindings service is what writes and removes them, and a binding goes with its post. A row is the post and the segment's slug, which together are its key, and `segment_slug` is a foreign key to `segments.slug` that doesn't cascade.
_Avoid_: Hold, reference, lock

**Segment in use**:
A segment a binding names. It can't be deleted until the email's audience is prepared or the post no longer names it.
_Avoid_: Referenced segment, locked segment

A binding does two things through its foreign key, and the segments table is read for neither. Writing one for a slug no segment has fails, so a post can't be scheduled to a segment that doesn't exist, and the save is rejected with a 422. Deleting a segment a binding names fails, so the segments service deletes and turns the database's refusal into a 422 with the code `SEGMENT_IN_USE`. A filter's slugs are lowercased before they are bound and a stored slug is lowercase, so the two compare equal on every database. A segment in use can still be renamed and edited, and the email is sent to the segment as it is when the audience is prepared.

The Post model's save hook sets a post's bindings through the bindings service, in the transaction of the save and after the post's row is written: every save that changes a post's status, newsletter or recipients makes the bindings those the recipients name while the send is pending, and none otherwise. So scheduling a post to segments binds them, publishing it keeps them, and returning it to a draft before it has an email, which resets its newsletter and recipients, unbinds them. Binding doesn't read the memberSegments flag.

The bindings of a published post are released when its email's audience is prepared. The send job stores the email's `prepared_at` and tells posts the audience is prepared in one transaction, and the bindings service deletes the post's bindings in it, so an email is never prepared and still bound, or unbound and not yet prepared: if the process stops in between, neither is stored and the next attempt prepares the audience again. The email service doesn't know the bindings exist: boot gives it the function to call. From then on the email reuses its stored recipients, so the segment can be deleted. The bindings also go with the post when it is deleted, alone, in bulk or with all content.

Unscheduling posts in bulk doesn't save them through the model, so the posts service applies the same rules in the bulk action's transaction: a post unscheduled in bulk with no email is a draft with no newsletter and its recipients reset, as one unscheduled alone is, and the bindings service deletes its bindings. Unpublishing posts in bulk changes only their status, which changes no binding, as a published post's pending send is its email's. A copy of a post is a draft with no newsletter, so it has none, whatever recipients it was copied with.

A site import changes no post's recipients or newsletter. A published post in the file is imported as it is and binds nothing, as it has no pending send. A scheduled post binds the segments it names when the site has them. When the site has no segment with a slug it names, the post is imported as a draft, which as any draft with no email keeps neither its newsletter nor its recipients, and the import reports a warning that names the post and the slug. The import can't tell a segment of this site from the one a file meant when they share a slug, so a scheduled post can be bound to a segment of the same slug and a different filter. `posts_segments` is not in a site export: it is a backup table, as `emails` is.

A read of a segment, or of the list, with `include=usage` returns each segment's usage as `usage.posts`: the id, title, status and `published_at` of every post bound to it, soonest first. A post is listed for as long as it is bound, so a scheduled post is, and so is a published or sent one whose email's audience isn't prepared yet, as when the email failed before then. The segments service doesn't own this: it is a view of the bindings posts own, read only when asked for, in the same query as the segments, from `posts_segments` joined to `posts` and matched to the segment by its slug. The list takes no other include.

## Not this

`email_batches.member_segment`, `email_segment` and the `data-gh-segment` attribute are an older, unrelated use of the word: they choose which members see parts of an email.
