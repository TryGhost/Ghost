# Response schemas

A response schema is a zod schema of what an API response holds for one reader.
It is the API's contract for that response: a caller receives only what the
schema declares. Users are the only resource with a full schema so far, so the
schemas decide which user fields each caller receives, wherever a user sits in a
response.

## Readers

A reader is who a response is for: a Content API caller or an Admin API caller.
Each resource has a function that takes the reader and returns the schema of
that resource as the reader receives it. `userSchema` returns `PublicUser` for
the Content API and `AdminUser` for the Admin API. `AdminUser` extends
`PublicUser`, so a public field is written once.

## How a response is stripped

`responseSchema(reader)` declares the root keys that hold users or posts, such
as `users`, `authors` and `posts`, and keeps every other key as the endpoint's
serialiser left it. After every endpoint, the output stage in `../all.js`
removes from the response every key missing from that schema, at every depth,
with `stripToSchema`. It reads only the schema's structure and never checks a
value, so a value of an unexpected type is returned as it is, never as an error.
Key order is kept.

A relation is a field whose schema is another resource's schema, so a user
under a post is stripped by the user schema. `postSchema` is a loose object
that declares only the post fields that hold users, as a stand-in until posts
get a full schema.

## Adding a field

To return a new user field, add it with its type to `PublicUser` if the
Content API returns it, or to `AdminUser` if only the Admin API does. Any user
field missing from both is removed from every response. A user's `password`,
`visibility` and `locale` are in neither.

Users in the member activity feed (`events[].data.userAttribution`) and the
database export sit under root keys missing from the response schema, so they
are returned as their serialisers left them.
