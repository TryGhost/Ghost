# Authentication subsystem

This directory keeps authentication and authorization middleware, staff sessions,
API-key and member-token authentication, staff permission checks, setup, password
reset and authentication reset together. It is an interim subsystem home while the longer-term ownership
of identity policy, HTTP middleware and session resources is settled.

Moving the subsystem out of `services/` does not change its runtime contract.
The root keeps its lazy CommonJS getters. Loading `session/` still constructs
the session service, store, mailer and request middleware; Express session and
member JWT middleware still initialize on first use. SSO middleware still
borrows the shared adapter. There is no new boot initializer or shutdown hook.

See the [authentication guide](../../../../docs/codebase/authentication.md) for
request flows and the [unit tests](../../../test/unit/server/auth/) for the
subsystem's existing tests. Booted API tests remain under `test/e2e-api/`.

## Lifecycle follow-up

The [previous inventory audit](https://github.com/TryGhost/Ghost/tree/1b10a390b8a23a60509e1a118da6186c3d584846/ghost/core/server/services/service-inventory.yaml#L847)
records the existing contracts, evidence and gaps. Its contract audit was checked
at `bf6a3ea2e32b7b551980c02c745e3c9b74e3ea0e`; its migration assessment was checked
at `f276513ba32b7114fd5cc4f7b02d3f82c0c31e3e`. Relocation does not refresh those audits.

Before changing initialization, settle the owners and readiness of the retained
session service, store, mailer, Express middleware and member JWT middleware.
Cover concurrent first use, construction failure and retry, captured configuration,
same-process restart, request persistence and resource cleanup. Setup and reset
orchestration also need ordering and transaction-failure coverage before their
behaviour changes. These are follow-up changes, separate from relocation.

## Permissions

[`permissions/`](permissions/) holds `canThis`, `parseContext` and the role
grants in `permissions-data.ts`. Grants are code, built into a frozen action map
at import; there is no boot initializer. Authentication loads the user's roles,
or an admin key's role, onto the principal, and `canThis` reads them from there
without reloading. A context naming a user or key must carry the principal for
it: `canThis` refuses one without it, so an in-process caller acting as a user
builds a principal, as setup does with its `setup` method.

[`policy/`](policy/) decides access from the principal. `capabilities` gives
the `object_type:action` keys its roles grant and the keys its token or app
scopes allow, and `authorize` checks one, then any row rule in
`policy/rules/`, throwing when it is refused. `canThis` refuses a key the
scopes lack, then passes the grant to the model `permissible` hooks as flags
until each hook becomes a row rule. When either refuses an app for its
scopes, the refusal is `403 APP_SCOPE_REQUIRED`, naming the scope the app
lacks, or `403 APP_NOT_ALLOWED` for a key no scope names. Every other refusal
is the generic one. A principal of a kind the policy doesn't know is granted
nothing and its scopes allow nothing.

Where one permission covers more than one capability, a finer scope splits
the extra one out of it. `policy/scopes.ts` lists them: `post:read_stats` (how
each post performed, and its feedback), `post:export` (the posts CSV export),
`post:bulk_destroy` (deleting every post or page a filter matches) and
`user:read_private` (a staff user's private details). A finer scope has no
base of its own. Each route that performs the extra capability names its
permission and the finer scope, as `finerScope` beside `method` in its
`permissions`, so reading the route gives both keys. The response schemas
check `user:read_private` instead, wherever a user appears, and
`post:read_stats` for a post's own counts, its email's counts and a
newsletter's member counts:

| Route                            | Permission                                                   | Finer scope         |
| -------------------------------- | ------------------------------------------------------------ | ------------------- |
| One post's stats or feedback     | `post:read`, for that post                                   | `post:read_stats`   |
| The counts for a batch of posts  | `post:read`                                                  | `post:read_stats`   |
| A post's own counts and feedback | The route's own, and on a write `post:read` or `post:browse` | `post:read_stats`   |
| The counts of a post's email     | The route's own, and on a write `post:read` or `post:browse` | `post:read_stats`   |
| A newsletter's member counts     | The route's own                                              | `post:read_stats`   |
| The posts CSV export             | `post:browse`                                                | `post:export`       |
| Bulk delete of posts or pages    | `post:destroy`                                               | `post:bulk_destroy` |
| A user on the users endpoints    | The route's own                                              | `user:read_private` |
| A user on a post                 | `user:read`                                                  | `user:read_private` |

Roles hold permissions only, so a staff user, or an integration with no
scopes, needs only the route's permission; a scoped principal, such as an app,
needs the permission and the finer scope in its scopes. A finer scope held
without the route's permission allows nothing, and a `type:*` scope covers the
type's finer scopes too. The batch count routes name posts, so they check
`post:read` rather than `post:browse`. The site-wide stats are not a finer
scope but a permission of their own, `stat:browse`, as they are about the site
rather than its posts.

A staff user's email, status, last seen, roles and notification settings are
private details. The response schemas return them only to a reader with
`user:read_private`. For a user on a post, the reader needs `user:read` as
well. Any other reader receives the Content API's public author record. For a
user on a post, a reader without `user:read` receives only the user's `id`,
`name` and `slug`. Staff sessions, staff tokens and integration keys have
unlimited scopes, so they have `user:read_private`. It is not in the app scope
registry, so no app can have it.

The count of a tag's or a staff user's posts, `count.posts`, covers drafts,
scheduled posts and pages. A scoped principal without `post:browse` receives
the count of published posts instead, as the Content API returns it.

Five more finer scopes split a post or page write: `post:set_status`,
`post:send_newsletter`, `post:set_access`, `post:set_authors` and
`post:set_code_injection`. Which of them a write needs depends on what it
would change, so no route names them.
Saving a post also creates and renames the tags it names, which needs the tag
scopes; attaching a tag that exists needs neither. A tag named with a `name`
in another case than the tag stores is renamed to it where the database
matches the two.
The post `permissible` hook hands the request's fields and the stored post to
`policy/post-writes.ts`, which returns the refusal of the first one the
principal's scopes lack. A write that sends a post back as it is stored needs
none of them:

| What the write would change                                                        | Scope                     |
| ---------------------------------------------------------------------------------- | ------------------------- |
| The status: publishing, scheduling, unpublishing                                   | `post:set_status`         |
| The date of a scheduled post                                                       | `post:set_status`         |
| Whether a scheduled post goes out by email only                                    | `post:set_status`         |
| A newsletter or audience it names, as a query option, whatever else the write does | `post:send_newsletter`    |
| Publishing, scheduling or rescheduling a post with a newsletter                    | `post:send_newsletter`    |
| Whether the post goes out by email only                                            | `post:send_newsletter`    |
| The visibility, or the tiers while the visibility is `tiers`                       | `post:set_access`         |
| The authors, or their order                                                        | `post:set_authors`        |
| The code injection                                                                 | `post:set_code_injection` |
| A tag it names that doesn't exist, which the save creates                          | `tag:add`                 |
| The name or slug of a tag it names, even only in case                              | `tag:edit`                |

A new post is compared with what Ghost creates when the request says nothing
more: a draft by the acting staff user, with the site's default visibility. So
a new post needs `post:set_status` to be anything but a draft, and
`post:set_authors` to name anyone else.

A post that has a newsletter is emailed when it is published, so the write
that publishes or schedules it needs `post:send_newsletter` even when the
request says nothing about email. It doesn't once the post's email has been
sent. An email that is still waiting, or that failed, counts as not sent:
publishing lets the first go out and sends the second again.

An email-only post is sent and never put on the site, so changing that on a
scheduled post needs `post:set_status` as well as `post:send_newsletter`.

Ghost outputs code injection as written on the post's, page's or tag's own
page, so changing it is a finer scope of its own: `post:set_code_injection` on
a post or page write, and `tag:set_code_injection` on a tag write, which the
tag `permissible` hook checks against the stored tag. Neither is in the app
scope registry, so no app can hold them, and an app that sends code injection
back as it read it changes nothing and is not refused.

Some inputs have no scope, and are refused for every scoped principal: the
`source` and `convert_to_lexical` query options, which rebuild a post's
content from HTML or mobiledoc, `force_rerender`, which renders the stored
content again, and a `mobiledoc` body that differs from the one stored, unless
it is `null`. For these and for a change of code injection, an app receives
`403 APP_NOT_ALLOWED` naming the input, when nothing else refuses the write
first.

A bulk edit of posts or pages changes no one post, so its check reads the
action: `unpublish` needs `post:set_status`, `unschedule` needs it with
`post:send_newsletter`, as it also turns email-only off, `access` needs
`post:set_access`, and `addTag` needs `tag:add` when it names a tag that
doesn't exist, and `tag:set_code_injection` when it gives code injection for
a tag it names without an `id`. `feature`, `unfeature` and adding a tag that exists need only
`post:edit`. Ghost refuses a scoped principal any action the check doesn't
know. A scoped principal's answer holds how many posts the edit applied to and
how many it failed on, without their rows or errors.

A post's tiers only count while its visibility is `tiers`, so tiers sent for
any other post are no change of access. They are left out of the write unless
the principal holds `post:set_access`. A post whose stored visibility is a
filter, such as `product:gold`, is read as `tiers` with the tiers the filter
names, so sending that back replaces the filter and needs `post:set_access`.

A scoped principal names authors by `id` or `slug`. Ghost answers `422` for an
author named by email, whoever the address belongs to, unless the principal
holds `user:read_private`. An author that matches no staff user is a change
of authors, so the write needs `post:set_authors`; with it, Ghost answers `422`
where an unscoped write falls back to the Owner.

A write answers a scoped principal with the whole record only where the
principal could read it anyway, with the resource's `read` or `browse`.
Otherwise the answer holds enough to write to the record again: a post's or
page's `id` and `updated_at`, or a tag's `id`, `name` and `slug`. A post or
page also comes with its `url`: its page on the site once it is published, the
web version of its email when it was sent by email only, and until then the
page that previews it. The site's routes decide a published `url`, which can
hold the post's date, primary tag or primary author, and is `/404/` while no
route gives the post. A post's counts are part of the whole record, so a write
answers with them only where the principal holds `post:read` or `post:browse`
beside `post:read_stats`.

The API's [response schemas](../api/endpoints/utils/serializers/output/schemas/README.md)
declare which fields of a resource a caller receives.

An app can call only the Admin API routes in `APP_ROUTES`, in the app
contracts, and only with the scope each route is listed under. `gateAppRequests`
refuses every other route (`web/api/endpoints/admin/gate-app-requests.ts`). To
let apps call a new route, add the route under the scope that its controller
checks. A test fails if a listed route checks a different permission or finer
scope. See [App tokens](better-auth/README.md#app-tokens) for the whole flow.

The [previous inventory audit](https://github.com/TryGhost/Ghost/tree/2700a443fe1ff989630efbdb5e8355f066959bbf/ghost/core/server/services/legacy-service-inventory.yaml#L5789)
records its contracts and open coverage gaps. Injecting models into
`canThis` still needs to keep `User.permissible`'s deferred
`require()` of this module, which avoids a model import cycle.
