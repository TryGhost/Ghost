# @tryghost/app-sdk

A TypeScript SDK for building apps that run inside Ghost Admin.
Use it to work with your site's content, respond to theme changes, and keep
navigation in sync with Admin.

> **In development.** Apps are in private beta and the SDK is pre-alpha. They're
> for experimentation and aren't ready for production use. Expect breaking
> changes to the SDK, manifest format, and APIs. npm's `latest` tag points to
> the newest alpha.

## Get started

You'll need a Ghost site with Apps enabled. Follow the
[getting started guide](https://tryghost.github.io/Apps/getting-started/) or
start from an [example app](https://tryghost.github.io/Apps/examples/).

```sh
pnpm add @tryghost/app-sdk
```

Call `connect()` as early as possible when your app loads. Ghost keeps showing
a loading screen until your app connects.

```ts
import { connect } from '@tryghost/app-sdk';

const ghost = await connect();

const response = await ghost.fetch('/posts/?limit=5');
const { posts } = await response.json();
```

Your app's manifest lists the permissions it needs as `scopes`, and an
Administrator approves them when installing it. Ghost refuses any Admin API
call they don't cover. `ghost.scopes` holds the permission keys your app was
approved for on this site:

```ts
if (ghost.scopes.includes('post:edit')) {
  // Offer editing
}
```

A call Ghost refuses isn't an error: `fetch` resolves with Ghost's `403`
response, and the first error in its body has a `code` that says why:

| Code                 | Ghost refused the call because                                          |
| -------------------- | ----------------------------------------------------------------------- |
| `APP_SCOPE_REQUIRED` | your app wasn't approved for a scope the call needs; the error names it |
| `APP_NOT_ALLOWED`    | no app may call that endpoint, or send that input, whatever its scopes  |

```ts
const response = await ghost.fetch('/tags/');
if (response.status === 403) {
  const { errors } = await response.json();
  // errors[0].code is 'APP_SCOPE_REQUIRED' or 'APP_NOT_ALLOWED'
}
```

An `include` is never refused. Ghost returns what your app's scopes cover and
leaves out the rest, so `/posts/?include=count.clicks` without
`post:read_stats` resolves with the posts, without their counts. A request
that names no `include` gets Ghost's default includes, held to your app's
scopes the same way. A read that asks for `fields` gets those fields and no
default includes.

`fetch` rejects with the code `blocked` when Admin won't send a request at
all. Admin makes one such check until Ghost does: a sort of posts or pages
by their stats needs `post:read_stats`, so `/posts/?order=sentiment%20desc`
without it rejects rather than resolving with a `403`.

`post:add` creates a draft post or page and `post:edit` edits one. A write
that does more needs the scope for it as well:

| A write that                                                          | Needs                  |
| --------------------------------------------------------------------- | ---------------------- |
| publishes, schedules, unpublishes or unschedules, or moves a schedule | `post:set_status`      |
| changes whether a scheduled post is email-only                        | `post:set_status`      |
| sets the `newsletter` or `email_segment` parameter of an edit         | `post:send_newsletter` |
| changes whether a post is email-only                                  | `post:send_newsletter` |
| publishes, schedules or reschedules a post that goes out by email     | `post:send_newsletter` |
| changes who can read the post                                         | `post:set_access`      |
| changes the post's authors                                            | `post:set_authors`     |
| names a tag that doesn't exist, which creates it                      | `tag:add`              |
| gives a tag it names another name or slug, even only in case          | `tag:edit`             |

A write that sends a post back as your app read it needs none of them. The one
exception is a post whose visibility Ghost stores as a filter: it reads as
`tiers`, and sending that back replaces the filter, which needs
`post:set_access`. A new post is compared with a draft by the staff user your
app acts for, with the site's default visibility. A bulk edit needs the scope
for what its action does: `post:set_status` to unpublish, `post:set_status`
and `post:send_newsletter` to unschedule, which also turns email-only off,
`post:set_access` to change access, and `tag:add` to add a tag that doesn't
exist.

A write answers with the whole post, page or tag when your app can read it,
with the resource's `read` or `browse`. Otherwise the answer holds a post's
or page's `id`, `updated_at` and `url`, or a tag's `id`, `name` and `slug`,
which is enough to write to it again. The `url` of a post that isn't published
is its preview link. An edit sends the post's current `updated_at`, so editing
a post your app didn't write needs `post:read` to learn it.

Name a post's authors by `id` or `slug`. Ghost answers `422` for an author
named by email. An author that matches no staff user is a change of authors,
so it needs `post:set_authors`, and with it Ghost answers `422`. Name a tag by
`id`, or by its `name` as Ghost stores it. Tiers only count while a post's
visibility is `tiers`, so Ghost leaves out the tiers sent for any other post
unless your app holds `post:set_access`.

No app can change the code injection of a post, page or tag, change the
`mobiledoc` of a post or page, or use the `source`, `force_rerender` and
`convert_to_lexical` parameters: Ghost answers `403 APP_NOT_ALLOWED`. Write
content as `lexical`.

Including a post's tags, authors, tiers or newsletter needs no scope. Each is
returned with its `id`, `name` and `slug`. The rest of its fields are returned
only when your app has the `read` scope for that resource, such as `tag:read`.

## Signing the manifest

Use the Vite plugin (`@tryghost/app-sdk/vite`) to sign your app's manifest
while developing and building, or `pnpm exec ghost-app` to manage keys and
sign from the command line. The [app docs](https://tryghost.github.io/Apps/sdk/#signing-and-your-server)
cover these tools and the backend helper.

## Documentation

- [SDK guide](https://tryghost.github.io/Apps/sdk/): Capabilities and usage
- [API reference](https://tryghost.github.io/Apps/sdk-reference/): Functions and types
- [Deployment](https://tryghost.github.io/Apps/deployment/): Hosting and production setup
- [Security](https://tryghost.github.io/Apps/security/) and [roadmap](https://tryghost.github.io/Apps/roadmap/): Current limitations and planned changes

## Develop the SDK

From this package's directory in the Ghost monorepo:

```sh
pnpm build
pnpm test
pnpm lint
```
