# Ghost Apps agent guidance

While `apps` is in `PRIVATE_FEATURES` (`ghost/core/shared/labs.js`), this code
and `admin-x-framework`'s app API hooks build against a matching Core only,
with no older-Core fallbacks or tests. Origin, framing and identity checks
still apply.

Ghost's server decides what an app may call. It refuses a call to a route no
app may call, such as signing in or resetting a password
(`403 APP_NOT_ALLOWED`), and a call the app's approved scopes don't cover
(`403 APP_SCOPE_REQUIRED`). So the bridge sends any Admin API path, and the app
gets the server's answer, refusals included. Neither code ends the app's
session. Don't add a route check to the bridge.

An app can call a route when every permission key the route needs is a scope
the app was approved for. To let apps call a route, give its controller method
a standard permission check whose permission key is a scope in the scope
registry (`contracts/app-contracts/src/scopes.ts`); a new scope goes there with
its review wording. To keep one route of a permission from apps, give its
method a finer scope that isn't in the registry. Then regenerate
`ghost/core/server/web/api/endpoints/admin/route-access.md`, whose Apps column
shows the scopes each route needs.

The bridge makes the checks the server doesn't make yet, as plain functions in
`contracts/app-contracts/src/bridge/server-gaps.ts`, each naming the issue that
moves it to the server. Add a check only for something that would let an app
do lasting harm until the server checks it. Delete it, with its tests, once the
server checks for itself.

The checks parse the query as a URL parser does, so an unusual spelling such as
`include[]` gets past them. They mark what the server must check, and the issue
each names makes it safe.
