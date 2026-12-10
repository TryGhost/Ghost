# Response schemas

A response schema is a zod schema of the fields an API response can have. It
is the API's contract for that response. Before Ghost sends a response, it
strips the response to the schema for its reader.

This guide uses two names for who reads a response:

- A **scoped reader** has a list of scopes, as an app has.
- An **unlimited reader** has unlimited scopes: a staff session, a staff
  token, an integration key or the Content API.

A schema for one resource is called a record. Posts, pages, users, tags,
tiers, newsletters, emails, generated slugs and the site have records so far.
A record applies wherever its resource appears under a root key that the
response schema declares. What happens to a field that its record doesn't
declare depends on the reader:

| Record             | Scoped reader | Unlimited reader                                                   |
| ------------------ | ------------- | ------------------------------------------------------------------ |
| Users              | Removed       | Removed                                                            |
| Every other record | Removed       | Kept and reported, as a [report-only record](#report-only-records) |

## Layout

- `api-contracts/` has the contracts: the fields of each resource in a
  response. Its files import only `zod` and each other, and follow the layout
  and conventions of the `@tryghost/api-contracts` package, so they can move
  into it: `admin/` for the Admin API, `content/` for the Content API, and
  `response.ts` for the shared primitives and envelopes. `response.ts` stands
  in for the package's file of the same name.
- The files beside it belong to Core. `reader.ts` defines who a response is
  for. Each resource has a schema function, such as `userSchema` and
  `tagSchema`, that returns the record for a reader. `responseSchema` is the
  schema applied to every response.

## Contracts

Each resource module exports a strict `record`, the response envelopes built
from it as `responses`, and `z.output` types such as `UserRecord`.

A record is written from the serialisers, not from sample output: the model's
columns and `toJSON`, the mapper, `clean.js` and every include. That way it
declares every field a response can have in any state.

### One resource in two APIs

Where both APIs return a resource, the Admin API's record is built from the
Content API's, so a field both return is written once:

| Resource    | Admin API record, from the Content API's                                                         |
| ----------- | ------------------------------------------------------------------------------------------------ |
| Staff users | `users.record` extends `authors.record`: the Content API returns staff users as `authors`        |
| Tags        | Adds the tag's timestamps                                                                        |
| Newsletters | Adds the sender details, status and design                                                       |
| Tiers       | The same record                                                                                  |
| Posts       | Omits a member's `access` and `comments`, and adds the source formats, status and email settings |

Emails and generated slugs are returned only by the Admin API. The Admin API
and the Members API return the same site record.

### Posts and pages

A post's `record` has only the post's own fields. Two parts are separate, so
`postSchema` can decide each of them per reader:

- `relationFields` returns the post's relation fields: its authors, tags,
  tiers and, in the Admin API, its newsletter, email and revisions. It takes
  the record to use for each kind of related resource, so a relation's shape,
  such as an array or a nullable, is written once.
- `stats` has the post's member counts and feedback score.

A post's `email_segment`, the member filter that selected who received its
email, is a separate record, `emailSegment`. `recordWithoutEmailSegment` is
the post record without it, and the full record combines the two.

A page is never sent as an email, so each API's page record is that API's
post record without the email fields, plus `show_title_and_feature_image`.

A preview and the web version of an email are shown on the site, so they use
the Content API's records. A preview has its own record, built from the
post's. The web version of an email uses the post record.

### Records in parts

A resource that is returned in two shapes has a record for each. The tiers on
a post are the tiers' database rows, so they use `tiers.postTierRecord`, which
has every price field and no benefits.

A record can be split into smaller records by topic, with the full record
built from them, so the two can't drift apart. An email is `emailStatus`
(whether it was sent), `emailDelivery` (its counts and timestamps) and
`emailContent` (its content and recipients).

### Includes

An include adds fields to a record. `recordFor(include)` returns the record
for a request's includes, and `responsesFor(parsedOptions)` returns the
envelopes for it, so a test can check a response against the exact shape it
asked for:

```ts
users.responsesFor({ include: ['roles'] }).read.parse(body);
```

The Admin API's posts and pages apply their `DEFAULT_INCLUDES` when a request
has no `include`.

## Readers

A reader is who a response is for: which API's records apply, and the scopes
the policy core derives from the caller's principal. Every response outside
the Content API, such as a Members API response or a webhook payload, uses
the Admin API's records.

The fields a reader receives depend only on its scopes, never on the kind of
caller. A staff user or another OAuth client with a scope list receives what
those scopes allow. `holds(reader, scope)` checks one scope, and is true for
every scope when the reader is unlimited.

A call from Ghost's own code has no principal. The output stage treats it as
`internal`, or as `anonymous` when the call isn't marked internal. Both have
unlimited scopes.

## Scope groups

The record for a reader is built from scope groups. A resource whose fields
depend on scopes has a function that returns its `ScopeGroups`. The site and
generated slugs have none, and their schema functions return the record:

- `always` has the fields every reader of the record receives.
- `scopes` maps a scope to the fields that scope adds.

Contract records stay plain zod, and the groups are built from them:

```ts
export function emailGroups(reader: Reader): ScopeGroups {
  return {
    always: enforcedForScoped(reader, emails.emailStatus),
    scopes: {
      'post:read_stats': emails.emailDelivery.shape,
      'email:read': emails.emailContent.shape,
    },
  };
}
```

`schemaFor(reader, groups)` returns `always`, extended with the fields of
each scope the reader has. Where two groups add the same object, such as a
newsletter's `count`, the object's fields are merged, not replaced. A scoped
reader never receives a field or relation that is in no group.

An unlimited reader has every scope, so the groups limit only scoped readers.

### What each scope adds so far

| Resource             | Always                       | With a scope                                                                                        |
| -------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------- |
| Post                 | its fields and its relations | `count` and `sentiment` with `post:read_stats`, `email_segment` with `email:read`                   |
| Tag on a post        | `id`, `name`, `slug`         | the rest with `tag:read`                                                                            |
| Staff user           | the public author record     | private details with `user:read_private`                                                            |
| Staff user on a post | `id`, `name`, `slug`         | the rest of the public author record with `user:read`, private details with `user:read_private` too |
| Tier on a post       | `id`, `name`, `slug`         | the rest with `product:read`                                                                        |
| Newsletter           | its fields                   | member counts with `post:read_stats`                                                                |
| Newsletter on a post | `id`, `name`, `slug`         | the rest with `newsletter:read`, member counts with `post:read_stats`                               |
| Email                | `id`, `post_id`, `status`    | counts and timestamps with `post:read_stats`, content with `email:read`                             |

Notes on the table:

- **Staff users.** A staff user's private details are their email, status,
  roles, notification settings and similar fields. On the users endpoints a
  reader with `user:read_private` receives the Admin API's user record, and
  any other reader receives the Content API's author record.
- **Emails.** Every reader of a post receives the email's `status`, because
  it shows whether the post was sent as an email. `failed` means sending
  stopped before every batch was sent. The counts are returned together with
  `track_opens`, `track_clicks` and `feedback_enabled`, which show whether a
  count of zero was measured at all. A post's `email_subject` requires no
  extra scope, because the post's author wrote it.
- **Tiers on a post.** No scope unlocks a tier's Stripe price IDs on a post,
  and the tiers endpoint never returns them, so a scoped reader never
  receives them. An unlimited reader still does.
- **Scopes no app can have.** Neither `user:read_private` nor `email:read` is
  in the app scope registry.

### Relations on a post

`asPostRelation(groups, readScope)` returns the groups of a tag, user, tier
or newsletter when it is a relation on a post:

- its `id`, `name` and `slug` require no extra scope;
- the rest of its `always` fields require `read` on its resource;
- its other groups still require their own scopes.

A relation requires `read` on its resource, never `browse`, because loading a
related record is a read. Without the `read` scope a relation is returned
with those three fields and the fields of any other group the reader's scopes
add, such as a newsletter's member counts with `post:read_stats`. This is the
same whether Ghost includes the relation by default or the caller asks for it
with `include`.

A revision's author follows the same scope rules as a post's author. It never
has `url`, which only the users serialiser adds.

### Finer scopes

A finer scope, such as `user:read_private`, unlocks extra fields of a
resource:

- When a record's groups have both the resource's read scope and the finer
  scope, the finer scope's fields require both. A user on a post is the
  example: private details require `user:read` and `user:read_private`.
- When the groups have only the finer scope, as on the users endpoints, the
  finer scope is enough alone. The route's own scope already allows reading
  the record.
- A scope of another resource is not a finer scope of this one, so it is
  enough alone: `post:read_stats` unlocks a newsletter's member counts
  without `newsletter:read`.

### The answer to a write

A scoped reader receives a whole post, page or tag at the top of a response
only with the resource's `read` or `browse` scope. Without either, it can
still receive one as the answer to a write. It then receives a post's or
page's `id`, `updated_at` and `url`, or a tag's `id`, `name` and `slug`. The
`url` of a post that is neither published nor sent is its preview link, and
the `url` of a post sent by email only is the web version of its email.

## How a response is stripped

### The response schema

`responseSchema(reader)` declares the root keys that contain resources, such
as `users`, `tags` and `posts`. It is one schema for every response and
doesn't know which endpoint the response came from. It is used until each
controller method declares its own response contract.

- For a scoped reader the root is strict: a root key the schema doesn't
  declare is removed.
- For an unlimited reader the root is loose: every other root key is returned
  unchanged. Users in the member activity feed
  (`events[].data.userAttribution`) and the database export are under such
  keys.

Three root keys are declared without a record and returned unchanged:

- `stats`, the root key of the post stats routes that apps can call. It has
  counts keyed by post, and no user.
- `meta`, for an unlimited reader, because staff endpoints each add their own
  keys to it, such as a newsletter write's `sent_email_verification`. A
  scoped reader's `meta` is a browse response's, which has only pagination.
- `bulk`, the root key of a bulk edit of posts or pages, for an unlimited
  reader. A scoped reader receives its counts of the posts the edit applied
  to and failed on, without the rows and errors of the ones that failed.

### The strip

`stripToSchema` returns the response without the keys that a strict object
in the schema doesn't declare, at every depth. A
[report-only](#report-only-records) object keeps such a key and reports it,
and the loose root of an unlimited reader keeps it.

- It uses only the schema's structure and never validates a value, so a value
  of an unexpected type is returned as it is, never as an error.
- It never changes the response it is given. It copies only the objects and
  arrays that lose a key, and keeps key order.
- It descends into objects, arrays, optional and nullable. A value under any
  other kind of schema is returned whole. A unit test walks an app's response
  schema and fails if an object is under a kind the strip returns whole, so a
  record can't stop removing keys unnoticed.
- A relation is a field whose schema is another resource's schema, so a user
  on a post is stripped by the user schema.

### Where it runs

The API pipeline caches the output serialisers' result under a key that
doesn't include the caller. So the strip runs after the cache, in `forReader`
in `../all.js`: one cached response serves every reader, and each reader's
copy is stripped from it.

Two cases differ:

- Every Content API reader receives the same fields, so `after` in
  `../all.js` also strips a Content API response before the cache stores it.
- Webhooks call the output serialisers directly, so they call `forReader`
  themselves.

## Report-only records

The strip only removes keys, so a record can be wrong in one way: it doesn't
declare a field that the response should have.

- For a scoped reader, removing that field is the intended behaviour: the
  reader receives only the fields its scopes were granted for.
- For an unlimited reader, removing it would silently break Admin, an
  integration or themes on every site.

So a new record is enforced for scoped readers and report-only for unlimited
readers until production shows that it is complete. `enforcedForScoped(reader,
record)` in `reader.ts` chooses between the two, and `isScoped(reader)` is
true when the reader has a scope list:

```ts
return enforcedForScoped(reader, record);
```

`reportOnly(record)` makes every object in the record report-only: the strip
keeps each key the object doesn't declare and reports its path, such as
`tags[].count.members`. A record that is added to it afterwards, such as a
relation, keeps its own behaviour.

A report has a different effect in each environment:

- In development and tests it throws, so the record is fixed before the field
  ships.
- Anywhere else, production included, the field is kept and a warning is
  logged once per API and field per process:

```text
The admin API response field tags[].a_new_column is missing from its record
```

When the warning appears, decide whether the field belongs in the response.
If it does, add it with its type to the record. If it doesn't, stop the
serialiser returning it. Either way, the warning stops.

Once production logs show no warnings for a record, enforce it for every
reader by returning the record without `enforcedForScoped`. Only the user
records are enforced for every reader so far.

## Adding a field

To return a new field, add it with its type to the Content API's record if
the Content API returns it, or to the Admin API's record if only the Admin
API does. A field that an include adds goes in `recordFor`.

A field that its record doesn't declare is removed or reported, as the table
at the top shows. Some are left out on purpose: a user's `password`,
`visibility` and `locale` are in neither user record, and a tag's `parent` is
in neither tag record.
