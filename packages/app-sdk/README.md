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

## Opening another app

```ts
await ghost.open({ app: { id: 'org.ghost.logbook' } });
```

You can link to an app by its manifest ID without asking for permissions.
Admin opens it or tells the publisher it isn't installed. The call doesn't
tell you which happened.

To decide whether to offer a link, check a specific app ID without navigating:

```ts
const logbook = { app: { id: 'org.ghost.logbook' } };
const showOpen = await ghost.canOpen(logbook);
```

Without `app:read`, `canOpen` returns `true` for an available sibling with
the same pinned identity key and `null` otherwise. With `app:read`, missing
or unavailable destinations return `false`. A suspended app can open for review.

Use `ghost.apps.read({ id: 'org.ghost.logbook' })` for a single record.
Reading your own record is implicit. Other IDs require `app:read`.
`ghost.apps.browse()` separately requires `app:browse` and lists visible
installations, including private apps. Both return only `app_id`, `name`,
`icon` and `status` for each app. A permitted read of a missing app returns `null`.

With `app:request_install`, you can open Admin's install review in the same tab.
Only the publisher can approve an installation.

```ts
await ghost.open({ install: { manifest_url: 'https://logbook.ghostapps.io/ghost-app.json' } });
```

These calls reject with `unsupported` on older versions of Admin.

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
