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
the `object_type:action` keys its roles grant and the keys its scopes allow,
and `authorize` checks one, then any row rule in `policy/rules/`, throwing
when it is refused. `canThis` refuses a key the scopes lack, then passes the
grant to the model `permissible` hooks as flags until each hook becomes a row
rule. A principal of a kind the policy doesn't know is granted nothing and its
scopes allow nothing.

A principal's scopes are the one limit on which permission keys it may use,
wherever the check runs. They come from two places, and a key must be in both:

| Principal                            | Scopes its method comes with ([`policy/method-scopes.ts`](policy/method-scopes.ts))             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Staff user's own session             | None, so it is unscoped.                                                                        |
| Staff access token                   | Every key but three: transferring ownership, deleting all content and resetting authentication. |
| Integration's Admin API key          | The keys in `INTEGRATION_KEY_SCOPES`.                                                           |
| App                                  | The scopes an app can be approved for, in the app contracts' scope registry.                    |
| Content API key, anonymous, internal | None.                                                                                           |

The principal's own scopes, when it has any, narrow those: an app's are the
scopes its installation was approved for, and a token that carries scopes is
held to them. In development, `?god_mode` on a request made with an
integration's Admin API key lifts the integration scopes, and the principal
says so.

A refusal for scopes is in the words each kind of principal has always been
refused in, chosen in one place (`outOfScope` in `policy/authorize.ts`): an
app gets `403 APP_SCOPE_REQUIRED`, naming the scope it lacks, or
`403 APP_NOT_ALLOWED` for a key no scope names; an integration gets "API
tokens do not have permission to access this endpoint"; a staff access token
gets "Staff tokens are not allowed to access this endpoint"; and anyone else
gets the generic refusal.

Where one permission covers more than one capability, a finer scope splits
the extra one out of it. `policy/scopes.ts` lists them. A finer scope has no
base of its own. Each route that performs the extra capability names its
permission and the finer scope, as `finerScope` beside `method` in its
`permissions`, so reading the route gives both keys:

| Route                                         | Permission                     | Finer scope                  |
| --------------------------------------------- | ------------------------------ | ---------------------------- |
| One post's stats                              | `post:read`, for that post     | `post:read_stats`            |
| Each member's feedback on one post            | `post:read`, for that post     | `post:read_feedback`         |
| The counts for a batch of posts               | `post:read`                    | `post:read_stats`            |
| The posts CSV export                          | `post:browse`                  | `post:export`                |
| Bulk delete of posts or pages                 | `post:destroy`                 | `post:bulk_destroy`          |
| Bulk edit of posts or pages                   | `post:edit`                    | `post:bulk_edit`             |
| Copying a post or page                        | `post:add`                     | `post:copy`                  |
| The comment figures on the stats screens      | `comment:browse`               | `comment:read_stats`         |
| The member figures on the stats screens       | `member:browse`                | `member:read_stats`          |
| The Tinybird token Admin reads analytics with | `member:browse`                | `member:read_tinybird_token` |
| Stripe Checkout's config, preview, branding   | `product:read`, `product:edit` | `product:stripe_checkout`    |
| The site export                               | `db:export_content`            | `db:export_site`             |

Roles hold permissions only, so a staff user needs only the route's
permission. A scoped principal needs the finer scope in its scopes as well: an
app in its approved scopes, and an integration key in the integration scopes.
A finer scope held without the
route's permission allows nothing, and a `type:*` scope covers the type's
finer scopes too. The batch count routes name posts, so they check `post:read`
rather than `post:browse`. The site-wide stats are not a finer scope but a
permission of their own, `stat:browse`, as they are about the site rather than
its posts.

### Which principals reach an Admin API route

Each Admin API route declares what calling it requires
(`web/api/endpoints/admin/routes.js`): the permission its controller method's
standard check asks for, with the finer scope when there is one; a permission
the route writes itself, when the method runs no standard check; or nothing,
for a `public` or `anonymous` route.

A route never names a kind of principal. A principal reaches a route only
when its scopes allow the route's permission key, and its finer scope when
there is one, which `accessRefusal` decides before the route's own middleware
runs (`web/api/endpoints/admin/declared-routes.ts`). It asks the same
`scopeRefusal` the permission checks ask, so the route and the pipeline refuse
alike, and a route whose controller runs no standard check still holds every
scoped principal to its scopes. A `public` route requires nothing, so anyone
may call it, an app included. An `anonymous` route is for someone who hasn't
signed in yet, such as sign-in, setup and password reset: it reads no
credential and refuses an app. Scopes are a limit on top of the permission
check, which still decides by the staff user's role.

To let integrations call a route, add its permission key, and its finer scope
if it has one, to `INTEGRATION_KEY_SCOPES`. An integration also needs any
other key the call checks on its way, as `GET /roles?permissions=assign` checks
`role:assign`. To let apps call a route, give its controller method a standard
permission check whose key, and finer scope if it has one, are scopes in the
app contracts' registry (`contracts/app-contracts/src/scopes.ts`). The generated
[route access list](../web/api/endpoints/admin/route-access.md) shows the
outcome for every route, and a test fails when it is stale. See
[App tokens](better-auth/README.md#app-tokens) for an app's whole flow.

The [previous inventory audit](https://github.com/TryGhost/Ghost/tree/2700a443fe1ff989630efbdb5e8355f066959bbf/ghost/core/server/services/legacy-service-inventory.yaml#L5789)
records its contracts and open coverage gaps. Injecting models into
`canThis` still needs to keep `User.permissible`'s deferred
`require()` of this module, which avoids a model import cycle.
