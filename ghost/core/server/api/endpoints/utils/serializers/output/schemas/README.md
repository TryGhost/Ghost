# Response schemas

A response schema is a zod schema of what an API response holds. It is the
API's contract for that response, and Ghost strips each response to the
schema for its reader. Posts, pages, users, tags, tiers, newsletters and
emails have full schemas so far, wherever one sits in a response. The user
records are enforced for every reader, so a caller receives only the user
fields they declare. The other records are enforced for any reader with a
scope list, such as an app, so it receives only the fields they declare. For a reader with unlimited scopes, such as a staff
session, a staff token, an integration key or the Content API, those records
are report-only: the strip keeps any field missing from them and reports it,
as [Report-only records](#report-only-records) explains.

This folder has two parts:

- `api-contracts/` holds the contracts: what a resource looks like in a
  response. Its files import only `zod` and each other, and follow the layout
  and conventions of the `@tryghost/api-contracts` package, so they are written
  to move into it: `admin/` for the Admin API, `content/` for the Content API,
  and `response.ts` for the shared primitives and envelopes. `response.ts` is
  a stand-in for the package's file of the same name.
- The files beside it are Core's: `reader.ts` says who a response is for,
  a schema function per resource, such as `userSchema` and `tagSchema`, picks
  its record for a reader, and `responseSchema` is the schema applied to every
  response.

## Contracts

Each resource module exports a strict `record`, the response envelopes built
from it as `responses`, and `z.output` types such as `UserRecord`. The Content
API returns staff users as `authors`, and the Admin API as `users`; they are
two resources, and the Admin API's `users.record` extends the Content API's
`authors.record`, so a field both APIs return is written once. Tags follow the
same pattern: the Admin API's `tags.record` extends the Content API's with
the tag's timestamps, and `newsletters.record` with the newsletter's sender
details, status and design. Both APIs return the same tier, so the Admin API's
`tiers.record` is the Content API's. Emails are returned only by the Admin
API.

A post's `record` holds only its own fields. The resources it holds, its
authors, tags, tiers and, in the Admin API, its newsletter, email and
revisions, come from `relationsOf`, which takes the record each of them is
read as. Its member counts and feedback score are `stats`. Keeping the three
apart lets `postSchema` read each relation as the reader may receive it.
The Admin API's post is not a superset of the Content API's: it has the source
formats, status and email settings, and lacks a member's `access` and
`comments`. So `admin/posts.record` omits those two from the Content API's
record and extends it with the rest. A page is a post that is never sent as an
email, so each API's page record omits the email fields from that API's post
record and adds `show_title_and_feature_image`. Previews and the web version
of an email are pages of the site, so they take the Content API's records: a
preview has its own, built from the post's, and an email's web version is the
post. A post's `email_segment`, the filter of members its email went to, is
its own record, `emailSegment`, and `recordWithoutEmailSegment` is the post
record without it, so the full record is their merge.

A resource returned in two shapes has a record for each. A post's tiers are
the tier's stored row, so they have `tiers.postTierRecord`, with every price
field and no benefits. A reader with a scope list, such as an app, reads them
without their Stripe price IDs, which the tiers endpoint never returns. Fields
that describe one aspect of a resource can be their own records, with the full
record as their merge, so the full record can't drift from them. An email is
`emailStatus` (whether it went out), `emailDelivery` (its counts and
timestamps) and `emailContent` (what it said and who it went to).

A record is written from the serialisers, not from sample output: the model's
columns and `toJSON`, the mapper, `clean.js` and every include, so it holds
every field a response can carry in any state.

An include adds fields to a record. `recordFor(include)` returns the record for
a request's includes, and `responsesFor(parsedOptions)` the envelopes for it,
so a test can check a response against the exact shape it asked for. The
Admin API's posts and pages include their `DEFAULT_INCLUDES` when a request
names none:

```ts
users.responsesFor({ include: ['roles'] }).read.parse(body);
```

## Readers

A reader is who a response is for: the API whose shape the response takes,
and the scopes the policy core gives the caller's principal. A reader has
either a scope list, as an app has, or unlimited scopes, as staff sessions,
staff tokens, integration keys and the Content API have today. What a reader
receives follows from its scopes, never from the kind of caller, so a staff
user or another OAuth client holding scopes reads what those scopes cover. A
call from Ghost's own code carries no principal, so the output stage gives it
an `internal` one, or an `anonymous` one when the call isn't marked internal;
both have unlimited scopes.

A staff user's private details, such as their email, status, roles and
notification settings, need the finer scope `user:read_private`. On the users
endpoints a reader holding it receives the Admin API's user record, and any
other reader the Content API's author record. A post holds a user as
[Scope groups](#scope-groups) describes. Staff sessions, staff tokens and
integration keys have unlimited scopes, so they hold it; no app can, as it is
not in the app scope registry.

## Scope groups

A record a reader receives is built from groups. Each resource's schema
function gives its `Groups`: `own`, which comes with whatever gives the reader
the record, such as the route's scope or the post holding it, and a table from
scope key to the group that key adds. Contract records stay plain zod, and
the groups are built from them:

```ts
export function emailGroups(reader: Reader): Groups {
  return {
    own: enforcedForScoped(reader, emails.emailStatus),
    scopes: {
      'post:read_stats': emails.emailDelivery.shape,
      'email:read': emails.emailContent.shape,
    },
  };
}
```

`withScopes(reader, groups)` gives the reader the own group, extended with
the group of each scope it holds. Where two groups add the same object, such
as a newsletter's `count`, its fields are merged, never replaced. A field or
relation in no group reaches no reader.

A post names each resource it holds. `heldByPost(groups, read)` gives a tag,
user, tier or newsletter as a post holds it: its `id`, `name` and `slug` come
with the post, the rest of its own group with `read` on its resource, and its
other groups with their own keys. Loading a related record is a read of it, so
`browse` isn't enough, and a relation never needs it. A relation the reader's
scopes don't open, whether Ghost includes it by default or the caller asks for
it with `include`, comes back with only its named fields. A relation's shape,
such as an array or a nullable, is written once, in the contract's
`relationsOf`, which takes the record each relation is read as. A revision's
author is a user the revision holds, so its groups sit under `author` in the
revision's groups.

A finer scope sits on top of its resource's read. Where a table holds both,
as a post's user does with `user:read` and `user:read_private`, the finer
scope's group needs both keys. Where the table holds only the finer scope, as
on the users endpoints, whatever gives the reader the record is its base. A
key of another resource is not a finer scope of this one, so it adds its group
alone: `post:read_stats` adds a newsletter's member counts without
`newsletter:read`.

Each key is asked with `holds(reader, scope)`, never the kind of caller. A
reader with unlimited scopes holds every scope, so the groups restrict only
readers with a scope list, and the responses of staff, integrations and the
Content API are as before. What the groups give so far:

| Resource       | With the post or route                                                                | Scope groups                                                                      |
| -------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Post           | its fields and the resources it holds                                                 | `count` and `sentiment` with `post:read_stats`, `email_segment` with `email:read` |
| Tag on a post  | `id`, `name`, `slug`                                                                  | the rest with `tag:read`                                                          |
| Staff user     | the public author record (on a post: `id`, `name`, `slug`, the rest with `user:read`) | private details with `user:read_private`, and on a post `user:read` too           |
| Tier on a post | `id`, `name`, `slug`                                                                  | the rest with `product:read`                                                      |
| Newsletter     | its fields (on a post: `id`, `name`, `slug`, the rest with `newsletter:read`)         | member counts with `post:read_stats`                                              |
| Email          | `id`, `post_id`, `status`                                                             | counts and timestamps with `post:read_stats`, content with `email:read`           |

An email's counts come with `track_opens`, `track_clicks` and
`feedback_enabled`, which say whether a count of zero was measured at all.

An email's status comes with the post because it says whether the post went
out as an email; `failed` means sending stopped before every batch went out. A
post's `email_subject` needs no more than the post, as its author wrote it.

No scope opens a tier's Stripe price IDs under a post, so a reader with a
scope list never receives them; readers with unlimited scopes keep them.
Neither `user:read_private` nor `email:read` is in the app scope registry, so
no app can hold them.

`keysOpeningPost(path)` answers which sets of scope keys open a path on a
post, such as `tags.description`, from the same groups the response is
stripped by. `POST_RELATIONS` names the record each relation of a post is read
as, so a path into a relation, such as `tags.description`, is answered from
that resource's groups, and any other path from the post's. `[[]]` means the
post's own scope opens it, and `[]` that no key does.

## How a response is stripped

`responseSchema(reader)` declares the root keys that hold resources, such as
`users`, `tags` and `posts`. It is one schema for every response and can't
tell which endpoint it serves, so it stands in until each controller method
names its own response contract. For a reader with a scope list, such as an
app, the root is strict, so the reader receives no root key missing from it.
For a reader with unlimited scopes it is loose and keeps every other key as the
endpoint's serialiser left it. The root keys of the other routes apps can
call have no record yet, so they are declared as `unknown` and returned whole:
`site`, `slugs`, and `stats`, which holds counts keyed by post. None of them
holds a user.

A scoped reader's `meta` is a browse response's `meta`, which holds only
pagination. Staff endpoints each add their own keys to `meta`, such as a
newsletter write's `sent_email_verification`, so the `meta` of a reader with
unlimited scopes has no record yet and is returned whole.

`stripToSchema` returns the response without every key missing from that
schema, at every depth. It reads only the schema's structure and never checks
a value, so a value of an unexpected type is returned as it is, never as an
error. It never changes the response it is given: it copies only the objects
and arrays that lose a key, and keeps key order. It follows objects, arrays,
optional and nullable; any other kind keeps its value whole. A unit test walks
an app's response schema and fails if an object sits under a kind the strip
keeps whole, so a record can't stop removing keys unnoticed.

The API pipeline caches what the output serializers return, under a key with
no caller in it, so the strip runs after the cache, in `forReader` in
`../all.js`. The cached response is the same for every reader, and each
reader's copy is stripped from it. Every Content API reader receives the same
records, so `after` in `../all.js` strips a Content API response before the
cache as well, and the cache stores no more than the API returns. Webhooks
call the output serializers directly, so they call `forReader` themselves.

A relation is a field whose schema is another resource's schema, so a user
under a post is stripped by the user schema.

## Report-only records

A strip only ever removes keys, so the one way a record can be wrong is a
field it forgot. For a reader with a scope list, such as an app, removing that
field is the intended fail-closed behaviour: the reader receives only what its
scopes were granted for. Staff sessions, staff tokens, integration keys and the
Content API have unlimited scopes, and for them it would silently break Admin,
an integration or themes on every site. So a record added now is enforced for
any reader with a scope list and report-only for a reader with unlimited
scopes until production shows it is complete. `enforcedForScoped(reader,
record)` in `reader.ts` picks between the two, and `isScoped(reader)` says
whether a reader has a scope list:

```ts
return enforcedForScoped(reader, record);
```

`reportOnly(record)` makes every object in the record report-only: the strip
keeps each key missing from one of them and reports its path, such as
`tags[].count.members`. A record extended onto it afterwards, such as a
relation, keeps its own behaviour. In development and tests a report throws,
so a developer or a test that receives an undeclared field sees it fail and
fixes the record before the field ships. Any other environment, production
included, keeps the field and logs a warning once per field per process:

```text
The admin API response field tags[].a_new_column is missing from its record
```

When the warning appears, decide whether the field belongs in the response.
If it does, add it with its type to the record. If it doesn't, stop the
serialiser returning it. Either way, the warning stops.

Once production logs show no warnings for a record, enforce it for every reader
by returning the record without `enforcedForScoped`. Users were enforced from
the start; every other record is report-only for readers with unlimited scopes.

## Adding a field

To return a new field, add it with its type to the Content API's record if the
Content API returns it, or to the Admin API's record if only the Admin API
does. A field an include adds goes in `recordFor`. Any field missing
from an enforced record is removed from the response, and any field missing
from a report-only record is reported. A user's `password`, `visibility` and
`locale` are in neither user record, and a tag's `parent` in neither tag
record.

Users in the member activity feed (`events[].data.userAttribution`) and the
database export sit under root keys missing from the response schema, so they
are returned as their serialisers left them to every reader with unlimited
scopes.
