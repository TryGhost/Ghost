# Ghost Apps agent guidance

While `apps` is in `PRIVATE_FEATURES` (`ghost/core/shared/labs.js`), this code
and `admin-x-framework`'s app API hooks build against a matching Core only,
with no older-Core fallbacks or tests. Origin, framing and identity checks
still apply.

Ghost's server decides what an app may call. It refuses a call to a route not
listed for apps, such as signing in or resetting a password
(`403 APP_NOT_ALLOWED`), and a call the app's approved scopes don't cover
(`403 APP_SCOPE_REQUIRED`). So the bridge sends any Admin API path, and the app
gets the server's answer, refusals included. Neither code ends the app's
session. Don't add a route check to the bridge.

To let apps call a route, add the route to `APP_ROUTES`
(`contracts/app-contracts/src/app-routes.ts`) under the scope that its
controller checks. A test in Ghost fails if the scope and the controller's
permission differ. A new scope goes in the scope registry
(`contracts/app-contracts/src/scopes.ts`) with its review wording.

The bridge makes the checks the server doesn't make yet, as plain functions in
`contracts/app-contracts/src/bridge/server-gaps.ts`, each naming the issue that
moves it to the server. Add a check only for something that would let an app
do lasting harm until the server checks it. Delete it, with its tests, once the
server checks for itself.

The checks parse the query as a URL parser does, so an unusual spelling such as
`include[]` gets past them. They mark what the server must check, and the issue
each names makes it safe.

Apps need Ghost's new auth engine. `useAppsAvailability` reads whether the site
runs it from its config, as `supported`, `unsupported`, `loading` until the
config has loaded, or `unknown` if it failed to. Screens inside `AppsGate` see
neither of the last two, as the gate waits for the config and fails the screen
if it doesn't load; only the sidebar and search, outside it, need to handle
them. What can be done with an installation is one answer,
`installationActions` (`lib/installation-actions.ts`): ask it, wherever an
installation is listed or shown, rather than combining status, availability
and pins again. Where apps aren't supported, offer nothing that installs,
approves or opens an app, and keep listing and uninstalling working.
