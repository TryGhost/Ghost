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
| `APP_NOT_ALLOWED`    | no app may call that endpoint, whatever its scopes                      |

```ts
const response = await ghost.fetch('/tags/');
if (response.status === 403) {
  const { errors } = await response.json();
  // errors[0].code is 'APP_SCOPE_REQUIRED' or 'APP_NOT_ALLOWED'
}
```

`fetch` rejects with the code `blocked` when Admin won't send a request at
all. Admin checks an `include` or `order` against your app's scopes until
Ghost does, so `/posts/?include=count.clicks` without `post:read_stats`
rejects rather than resolving with a `403`.

Including a post's tags, authors, tiers or newsletter needs no scope. Each is
returned with its `id`, `name` and `slug`. The rest of its fields are returned
only when your app has the `read` scope for that resource, such as `tag:read`.

## How a post performed

With `post:read` and `post:read_stats`, your app can read how a post
performed, whether it was published or sent by email only:

| Request                             | Returns                                     |
| ----------------------------------- | ------------------------------------------- |
| `GET /posts/:id/`                   | the post's `email`, `count` and `sentiment` |
| `GET /stats/posts/:id/stats/`       | the post's visitors, opens and signups      |
| `GET /stats/posts/:id/links/`       | the links in the post's email, with clicks  |
| `POST /stats/posts-visitor-counts/` | the visitors of several posts, by `uuid`    |
| `POST /stats/posts-member-counts/`  | the signups of several posts, by `id`       |

Without `include`, a post comes with its `email` and a `count` that holds
`clicks` only: the two feedback totals are there but read `0` whatever the
feedback was. An `include` replaces those defaults, so name everything your
app wants, such as
`?include=email,count.clicks,count.positive_feedback,count.negative_feedback,sentiment`.
What each number counts:

| Number                                               | Counts                                                                                                                             |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `email.email_count`                                  | the members the post's email is going to, or was sent to                                                                           |
| `email.delivered_count`                              | the members it was delivered to                                                                                                    |
| `email.opened_count`                                 | the members who opened it                                                                                                          |
| `email.failed_count`                                 | the members it couldn't be delivered to                                                                                            |
| `count.clicks` on a post                             | the members who clicked a link in the email, each counted once                                                                     |
| `count.clicks` on a link                             | the members who clicked that link since it was last edited, each counted once                                                      |
| `count.signups`, `count.paid_conversions`            | the signups and the paid subscriptions that started on the post                                                                    |
| `count.conversions`                                  | the members who did either, each counted once                                                                                      |
| `count.positive_feedback`, `count.negative_feedback` | the members whose feedback on the post was positive, or negative                                                                   |
| `sentiment`                                          | the share of that feedback that was positive, as a percentage                                                                      |
| `recipient_count`, `opened_count`, `open_rate`       | the email's `email_count` and `opened_count`, and opens as a percentage of the emails sent                                         |
| `free_members`, `paid_members`, `member_delta`       | the members who signed up on the post and didn't start a paid subscription on it, the members who started one on it, and their sum |
| `visitors`                                           | the visits to the post on the site since it was published                                                                          |

`GET /stats/posts/:id/stats/` answers `null` where `recipient_count` or
`opened_count` would be `0`, and for `open_rate` too when the post has no
email. Its `visitors` is `0` when web analytics is off. A post sent by email
only has visits too, to its page on the site.
`POST /stats/posts-visitor-counts/` counts the same visits for several posts,
and leaves out a post with none.

An email's `track_opens`, `track_clicks` and `feedback_enabled` say whether
each was measured, so your app can tell a `0` from a number nobody counted.

`post:read_stats` never returns who a member is, a row for each member or
each response, an email's recipient filter, content or delivery errors, or
revenue. Of the whole site it returns only how many members each newsletter
has, with the newsletter: Ghost refuses every app the site-wide `/stats/`
routes, the list of all posts' links and any change to a link. A post's top
referrers and growth aren't open to apps yet.

## Signing the manifest

Use the Vite plugin (`@tryghost/app-sdk/vite`) to sign your app's manifest
while developing and building, or `pnpm exec ghost-app` to manage keys and
sign from the command line. The [app docs](https://tryghost.github.io/Apps/sdk/#signing-and-your-server)
cover these tools and the backend helper.

Signing checks the manifest against Ghost's rules, plus checks of its own. It
refuses fields and surface types the SDK doesn't know, catching typos that Ghost
would otherwise ignore, and holds `optional_scopes` to the rules for `scopes`,
though Ghost doesn't read it yet. It also checks scopes and surfaces against
`min_ghost_version`. It refuses scopes added after that version, which earlier
Ghosts refuse. It warns about surfaces added after it, which earlier Ghosts
leave out, and refuses the manifest if earlier Ghosts know none of its
surfaces.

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
