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
each post performed, and its feedback), `post:export` (the posts CSV export)
and `post:bulk_destroy` (deleting every post or page a filter matches). A finer
scope has no base of its own. Each route that performs the extra capability
names its permission and the finer scope, as `finerScope` beside `method` in
its `permissions`, so reading the route gives both keys:

| Route                           | Permission                 | Finer scope         |
| ------------------------------- | -------------------------- | ------------------- |
| One post's stats or feedback    | `post:read`, for that post | `post:read_stats`   |
| The counts for a batch of posts | `post:read`                | `post:read_stats`   |
| The posts CSV export            | `post:browse`              | `post:export`       |
| Bulk delete of posts or pages   | `post:destroy`             | `post:bulk_destroy` |

Roles hold permissions only, so a staff user, or an integration with no
scopes, needs only the route's permission; a scoped principal, such as an app,
needs the permission and the finer scope in its scopes. A finer scope held
without the route's permission allows nothing, and a `type:*` scope covers the
type's finer scopes too. The batch count routes name posts, so they check
`post:read` rather than `post:browse`. The site-wide stats are not a finer
scope but a permission of their own, `stat:browse`, as they are about the site
rather than its posts.

The policy also answers which fields of a resource a caller may read.
`policy/read-rules.ts` holds a read rule for each resource type: the type's
response, written as groups of fields. A group is a zod object holding the
fields that share an audience, each with its type, and a gate saying who reads
it: whether the Content API returns it, and on the Admin API either anyone who
reached the resource or only a caller whose scopes hold a named key. Every
reader, staff included, reads only the fields of the groups it passes, so any
field not in a group reaches no one. A user's `password`, `visibility` and
`locale` are in no group. To return a new field, add it with its type to the
group whose audience should see it. Only users have a rule so far, with a
`profile` group for everyone and an `account` group for the Admin API.
`readSchema` composes the groups a reader passes into one strict schema, which
tests parse real responses against.

The API's output stage applies the rules in `project-response.ts`, which finds
resources by following the maps in `api/endpoints/utils/resource-types.ts` down
from the response's root. The maps name each type from `ResourceType` in
`read-rules.ts`, so a misspelt type fails to compile. The projection filters
only what it finds: a resource type without a rule, or a root key or relation
missing from the maps, is returned as its serialiser left it. On the Admin API
the reader carries the principal's scopes from `capabilities`. Users still reach
responses unfiltered in the member activity feed
(`events[].data.userAttribution`) and the database export. A user's `roles`,
`permissions` and `count` are fields of its groups, typed in place, and kept or
removed whole, so what they hold isn't filtered until those types have rules
and relation entries.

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
