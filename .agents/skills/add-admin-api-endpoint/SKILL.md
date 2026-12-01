---
name: Add Admin API Endpoint
description: Add a new endpoint or endpoints to Ghost's Admin API at `ghost/api/admin/**`.
---

# Create Admin API Endpoint

## Instructions

1. If creating an endpoint for an entirely new resource, create a new endpoint file in `ghost/core/server/api/endpoints/`. Otherwise, locate the existing endpoint file in the same directory.
2. The endpoint file should create a controller object using the JSDoc type from (@tryghost/api-framework).Controller, including at minimum a `docName` and a single endpoint definition, i.e. `browse`.
3. Add a route for each endpoint to `ghost/core/server/web/api/endpoints/admin/routes.js`, declaring what calling it requires. See [Declaring a route](#declaring-a-route).
4. Decide which kinds of caller may reach the route. See [Letting integrations or apps call a route](#letting-integrations-or-apps-call-a-route). Then regenerate the route access list with `pnpm --filter ghost route-access:update` and commit `route-access.md`. Check its diff shows only the access you meant to give. A unit test fails when the file is stale.
5. Add basic `e2e-api` tests for the endpoint in `ghost/test/e2e-api/admin` to ensure the new endpoints function as expected.
6. Run the tests and iterate until they pass: `cd ghost && pnpm test:single test/e2e-api/admin/{test-file-name}`.

## Declaring a route

Each route is one `route('METHOD /path', {handler, ...})` call, and Ghost won't boot with a route that doesn't say what calling it requires. There is no auth middleware to list: `route()` authenticates the request and checks it against the declaration before the route's own `middleware` runs.

```js
route('GET /widgets', { handler: api.widgets.browse });
```

- **Write only the `handler`** when the controller method runs the standard permission check (`permissions: true`, or an object naming the `docName`, `method` or `finerScope`). The route then needs the permission key that check asks for, such as `widget:browse`.
- **`permission: 'type:action'`** when the method checks permissions itself (`permissions` is a function), checks none (`permissions: false`), or is outside the pipeline. Callers that are held to a list of permission keys (staff tokens, integration keys and apps) are checked against it, and the method goes on checking staff users its own way. Name it in the style of the existing permission keys: a singular type and a snake_case action. Prefer a standard permission check, so staff roles are checked too. Ghost won't boot if a route writes a `permission` its method already gives. Nor if the `permission` is a scope an app can be approved for: with no standard check, nothing would hold the app to its staff user's role, so a route an app may call needs the standard permission check.
- **`access: 'public'`** only when anyone may call the route, an app included, such as `GET /site`.
- **`access: 'anonymous'`** only for a route someone who hasn't signed in must reach, such as sign-in, setup and password reset. It reads no credential and refuses an app.
- **`upload: [...]`** when the body is multipart, holding the upload middleware that parses and validates it, such as `upload: [apiMw.upload.single('file'), apiMw.upload.validation({ type: 'images' })]`. The route then takes multipart only, and the upload middleware runs after `middleware`.
- **`urlToken: true`** when the credential is a token in the URL. The route then reads only that token, so a staff session doesn't reach it.

`ghost/core/server/web/api/endpoints/admin/declared-routes.ts` defines the options.

## Letting integrations or apps call a route

A route never says which kinds of caller may call it. `ghost/core/server/auth/policy/caller-kinds.ts` says, once per kind, which permission keys a caller of that kind may hold, and a caller reaches a route only when its kind may hold every permission key the route needs.

- **Staff sessions** reach every route but a `urlToken` one. **Staff tokens** reach every route but the three whose permission keys are kept to a staff session. Add to that list only for an action like deleting all content or transferring ownership.
- **Integration keys** reach a route only when its permission key, and its finer scope if it has one, are in the integration list. Add them there to let integrations call the route.
- **Apps** reach a route only when its permission key, and its finer scope if it has one, are scopes in the registry in `contracts/app-contracts/src/scopes.ts`, and the app was approved for them. A new scope needs review wording there.
- **To let a kind of caller reach one route of a permission and not another**, give the method that should stay closed a finer scope: add it to `FINER_SCOPES` in `ghost/core/server/auth/policy/scopes.ts` and name it as `finerScope` in the method's `permissions`. Staff roles ignore a finer scope. A caller held to a list needs it as well as the permission.

## Reference

For a detailed reference on Ghost's API framework and how to create API controllers, see [reference.md](reference.md).
