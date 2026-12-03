# Response schemas

A response schema is a zod schema of what an API response holds. It is the
API's contract for that response: a caller receives only what the schema
declares. Users are the only resource with a full schema so far, so the schemas
decide which user fields each caller receives, wherever a user sits in a
response.

This folder has two parts:

- `api-contracts/` holds the contracts: what a resource looks like in a
  response. Its files import only `zod` and each other, and follow the layout
  and conventions of the `@tryghost/api-contracts` package, so they are written
  to move into it: `admin/` for the Admin API, `content/` for the Content API,
  and `response.ts` for the shared primitives and envelopes. `response.ts` is
  a stand-in for the package's file of the same name.
- The files beside it are Core's: `userSchema` picks a user record for a
  reader, `responseSchema` is the schema applied to every response, and
  `postSchema` declares where a post holds users.

## Contracts

Each resource module exports a strict `record`, the response envelopes built
from it as `responses`, and `z.output` types such as `UserRecord`. The Content
API returns staff users as `authors`, and the Admin API as `users`; they are
two resources, and the Admin API's `users.record` extends the Content API's
`authors.record`, so a field both APIs return is written once.

An include adds fields to a record. `recordFor(include)` returns the record for
a request's includes, and `responsesFor(parsedOptions)` the envelopes for it,
so a test can check a response against the exact shape it asked for:

```ts
users.responsesFor({ include: ['roles'] }).read.parse(body);
```

## How a response is stripped

A reader is who a response is for: a Content API caller or an Admin API caller.
`userSchema(reader)` returns the reader's user record with every include, as
`recordFor(INCLUDES)`, because a response may hold any of them.
`responseSchema(reader)` declares the root keys that hold users or posts, such
as `users`, `authors` and `posts`, and keeps every other key as the endpoint's
serialiser left it.

`stripToSchema` returns the response without every key missing from that
schema, at every depth. It reads only the schema's structure and never checks
a value, so a value of an unexpected type is returned as it is, never as an
error. It never changes the response it is given: it copies only the objects
and arrays that lose a key, and keeps key order.

The API pipeline caches what the output serializers return, under a key with
no caller in it, so the strip runs after the cache, in `forReader` in
`../all.js`. The cached response is the same for every reader, and each
reader's copy is stripped from it. Webhooks call the output serializers
directly, so they call `forReader` themselves.

A relation is a field whose schema is another resource's schema, so a user
under a post is stripped by the user schema. `postSchema` is a loose object
that declares only the post fields that hold users, as a stand-in until posts
get a full schema.

## Adding a field

To return a new user field, add it with its type to `authors.record` if the
Content API returns it, or to `users.record` if only the Admin API does. A
field an include adds goes in `recordFor`. Any user field missing from both
records is removed from every response. A user's `password`, `visibility` and
`locale` are in neither.

Users in the member activity feed (`events[].data.userAttribution`) and the
database export sit under root keys missing from the response schema, so they
are returned as their serialisers left them.
