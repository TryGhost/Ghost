# OAuth consent prototype

> [!WARNING]
> A prototype for design (P-PLA-407, plan Phase 4b), behind the private
> `oauthExternalClients` Labs flag. It is not production code. See
> [What production needs](#what-production-needs).

External tools such as the `ghst` CLI or a ChatGPT or Claude connector connect
to a Ghost site as a staff user. The user approves what each tool can do on a
"Connect to Ghost" screen, and can see and revoke connected tools later.

It runs on Ghost Apps' Better Auth OAuth provider, with the standard
authorization code flow opened for external clients. Ghost Apps' own clients and
tokens work as before.

There is no dynamic client registration. A client is either shipped with Ghost,
like the demo "Ghost CLI", or identifies itself with a
[Client ID Metadata Document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/)
(CIMD): its `client_id` is an HTTPS URL serving its name and redirect URIs, which
Ghost fetches through `@better-auth/cimd`. Nobody can create client rows on a
site, and a client's name is vouched for by the domain serving it.

## Switch it on

Better Auth needs MySQL, and the flag is read at boot like `apps`:

```bash
auth__engine=better-auth labs__oauthExternalClients=true pnpm dev:up
```

It works with or without `labs__apps=true`. Turning the flag on in Labs
settings takes effect after a restart.

## Demo script for design

1. Start Ghost as above and sign in to Admin.
2. Run the demo CLI from the repository root, using the URL `pnpm dev:up`
   printed:

   ```bash
   node ghost/test/utils/oauth-demo-cli.mjs --url http://localhost:2368
   ```

   It opens the browser at the site's authorize URL.

3. Ghost redirects to **Connect to Ghost** (`#/oauth/consent`). A signed-out
   visitor signs in first and comes back to it.
4. Switch layouts with the panel in the bottom-right corner, or add
   `&variant=card|split|granular` to the URL. The choice is remembered.
   - **A · Card**: one narrow card, the shape most providers use.
   - **B · Split**: who's asking on the left, what they can do on the right.
   - **C · Choose scopes**: checkboxes, so the user can grant less than was
     asked.
5. Click **Allow access**. The browser lands on the CLI's loopback page. The
   terminal shows `GET /site/` and `GET /posts/` succeeding, and
   `GET /members/` refused.
6. Open your staff profile (**Settings → Staff → you**) and scroll to
   **Connected apps**. Administrators also get **All staff**
   (`#/oauth/connections`). Revoke the CLI and its token stops working at once.

Other cases to try:

- **Cancel**: the CLI receives `access_denied`.
- **An AI connector**: `--connector --name "Claude"` acts as a client Ghost
  doesn't ship. The CLI serves its own metadata document and exposes it through
  a `cloudflared` quick tunnel, because Ghost fetches metadata only from public
  HTTPS hosts (a local HTTPS proxy isn't enough: the hostname must resolve to a
  public address). It needs `cloudflared` and internet access. The screen names
  the tunnel's domain and warns that Ghost hasn't verified the app.
- **A role that can't grant a scope**: sign in as a Contributor and run
  `--scope "post:browse tag:add"`. "Create tags" is struck through and
  isn't granted.
- **Once consented**: `--skip-prompt` leaves out `prompt=consent`, so a second
  run skips the screen.
- **Revoke from the CLI**: `--revoke` calls `/oauth2/revoke`, then shows the
  token refused.

## What's here

| Piece                                                               | Where                                                           |
| ------------------------------------------------------------------- | --------------------------------------------------------------- |
| Flag                                                                | `ghost/core/shared/labs.js`, Labs → Private features            |
| Provider options, routes                                            | `ghost/shared/better-auth/plugins/apps.ts`                      |
| Client ID Metadata Documents                                        | `ghost/shared/better-auth/plugins/external-client-discovery.ts` |
| Consent details, connections, revoke, demo client, token validation | `ghost/shared/better-auth/plugins/external-clients.ts`          |
| Scopes and their wording                                            | `ghost/shared/better-auth/external-client-scopes.ts`            |
| Admin API authentication                                            | `ghost/core/server/auth/app-token.ts`                           |
| Metadata                                                            | `GET /ghost/.well-known/oauth-authorization-server`             |
| Consent screen                                                      | `consent-screen.tsx`                                            |
| Connected apps                                                      | `connected-apps.tsx`, and in the staff profile tab              |
| Demo CLI                                                            | `ghost/test/utils/oauth-demo-cli.mjs`                           |
| Tests                                                               | `ghost/test/e2e-server/oauth-external-clients.isolated.test.ts` |

### How a token is checked

- The CLI gets a code from `/oauth2/authorize` with PKCE (S256 only) and a
  loopback redirect. Any port is accepted for a native client's registered
  `http://127.0.0.1/callback`, as RFC 8252 allows.
- Consent records the scopes the user approved. Admin sends only those the
  user's role can grant.
- The token carries `ghost_app_` and is bound to the staff session the user
  approved in. On every Admin API call Ghost checks:
  - the token is valid;
  - the client is an external one and enabled;
  - the staff session exists, is verified and hasn't expired;
  - the consent still exists;
  - the user is active.
- The request runs as an `app` principal (`oauth_authorization_code`) acting
  for the user. Its scopes are the token's scopes that the consent still covers.
  The policy core caps every call by those scopes and the user's role, as it
  does for Ghost Apps. This is how "approved scopes ∩ user's permissions"
  holds.
- Signing out, a password change, suspension or any other event that ends the
  staff session ends the token.

## Open design questions

- **Session binding.** The token dies with the browser session it was approved
  in, and lasts an hour. Signing out of Admin, or an hour passing, disconnects
  the CLI. Should a connection outlive the browser session, with refresh tokens
  and its own lifetime? See [What production needs](#what-production-needs).
- **Re-consent.** The screen appears every time because the CLI sends
  `prompt=consent`. Without it, a client the user already approved is let
  straight through. Should Ghost always ask, ask once, or ask again after a
  while?
- **Choosing scopes.** Layout C lets the user grant less. Clients may then
  fail on calls they expected to work. Should apps declare required and
  optional scopes?
- **Role limits.** The "your role can't" check is coarse. A Contributor
  "can" edit posts, but only their own drafts, which the screen doesn't say.
- **Unverified clients.** A metadata-document client can call itself anything,
  but the screen shows the domain serving its document. Is the domain enough?
  How loud should the warning be? Should Ghost publish a list of verified
  clients (the plugin's `isMetadataDocumentUrlAllowed` hook could check one)?
  Should only Administrators be able to approve unverified clients?
- **Logos.** Only a logo on the client's own domain is shown, so a document
  can't make Admin load an image from elsewhere.
- **Site-wide view.** Should Administrators be able to revoke anyone's
  connection? The prototype lets them. Should they be able to turn external
  clients off for the site, or for some roles?
- **Wording.** "Connect", "Allow access" or "Authorize"? "Connected apps" or
  "Connected tools"? How should Ghost Apps and external clients be named
  apart?
- **Last used.** It is updated at most once a minute. Is "last used" useful,
  or would an activity log be better?
- **Logos.** Clients have no logo yet; the screen shows a letter tile.

## Open questions for Apps (Kevin)

- External tokens share the `ghost_app_` prefix and the `app` principal, with
  the client id as `app.id`. Readers of `principal.app.id` treat it as an
  installation id: the action log's `app_installation_id` and metafields'
  callers. Should external clients be a separate principal kind, or a field on
  `app`?
- External clients have no "who am I". Apps' route gate (#33345) lists no
  `GET /users/me/`, and apps read staff as public profiles, so a CLI can't find
  out which user it acts for. Should external clients get an identity route
  or scope, or an OpenID Connect userinfo endpoint?
- `/members/` answers `APP_NOT_ALLOWED` whatever the scopes. Is that the right
  refusal for external clients too?
- The provider's `scopes`, `grantTypes`, `loginPage` and `consentPage` are
  provider-wide. The prototype keeps app user clients shut by their grant list
  (`APP_SESSION_GRANT`) and refuses their ids at `/oauth2/revoke`. Is a
  second provider instance cleaner than sharing one?
- `deleteAppTokens` deletes only `ghost-app-` clients' tokens. External tokens
  rely on the cascade with their staff session and the per-call checks.

## What production needs

- **Lifetime.** Refresh tokens (`offline_access`) bound to a grant rather than
  the browser session, and revoked by the same security events.
- **Separate gates.** A flag read per request, not at boot. Remote flags
  reaching it.
- **Client management.** First-party clients (the official CLI) shipped by
  Ghost, or published as metadata documents on a Ghost domain. A trust list of
  verified metadata-document clients, and a denylist. Cleanup of
  metadata-document clients nobody consented to. CIMD is still a draft, so
  track it.
- **Metadata.** Serve RFC 8414 metadata where clients look for it: the root
  `/.well-known/oauth-authorization-server/<issuer path>`. Advertise only
  mounted endpoints (it lists `jwks`, `introspection` and `client_credentials`,
  which aren't). MCP connectors also need protected resource metadata
  (RFC 9728) on the API.
- **Scopes.** Agree external scope vocabulary with the registry, including
  identity and finer scopes (#33337, #33441), and decide which routes external
  clients may call (#33345).
- **A data model for "last used"** rather than reusing the consent's
  `updated_at`, and an audit trail of what a client did.
- **Admin.** Consent screen built from Shade patterns with acceptance tests,
  translated strings, feature detection for older backends, and dark mode
  checked.
- **Tests.** Unit tests for the plugin and middleware, and the e2e suite run
  under `test:e2e:better-auth` with the flag set.

## Security review of the exposed surface

With the flag on, these routes are mounted under `/ghost/api/admin/auth/`.
With it off, every one of them is disabled, and so are all provider routes, as
before.

| Route                                               | Who                 | Notes                                                                                                                                                                                                                                                                                                      |
| --------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /oauth2/authorize`                             | Anyone              | Authorization code only, PKCE S256 required for public clients, redirect URI must match a registered one (port free on loopback for native clients). Without a verified staff session it redirects to Admin, which asks for sign-in. An HTTPS `client_id` makes Ghost fetch its metadata document (below). |
| `POST /oauth2/consent`                              | Staff session       | Takes the provider-signed query, so the client, redirect and scopes can't be changed. A narrower `scope` is allowed. Better Auth's origin check applies.                                                                                                                                                   |
| `POST /oauth2/token`                                | Anyone with a code  | `authorization_code` only. Codes are single-use, last 10 minutes and are bound to the PKCE verifier and redirect URI. App user clients list no grant it serves.                                                                                                                                            |
| `POST /oauth2/revoke`                               | Anyone with a token | Public clients revoke by client id and token. Ghost app client ids are refused.                                                                                                                                                                                                                            |
| `GET /external-clients/consent-details`             | Staff session       | Reads a client and the user's grants. External clients only.                                                                                                                                                                                                                                               |
| `GET /external-clients/connections`                 | Staff session       | Your own, or with `all=true` everyone's for Owners and Administrators.                                                                                                                                                                                                                                     |
| `POST /external-clients/revoke`                     | Staff session       | Your own, or anyone's for Owners and Administrators. External clients only.                                                                                                                                                                                                                                |
| `GET /ghost/.well-known/oauth-authorization-server` | Anyone              | Provider metadata.                                                                                                                                                                                                                                                                                         |

Risks to resolve before this goes anywhere near production:

- **Phishing through a metadata document.** Anyone can host a document named
  "Claude" on their own domain, with their own redirect URI, and send a staff
  user the authorize link. The screen shows the serving domain and a warning;
  production needs a trust list and a louder unverified state.
- **Outbound fetches.** An authorize request with an HTTPS `client_id` makes the
  site fetch that URL. `@better-auth/cimd` accepts only public HTTPS hosts,
  resolves DNS once and pins the address, refuses redirects, caps the body at
  5 KB and budgets fetches (120 a minute, 30 per origin). Each new URL still
  creates a client row, with no cleanup yet.
- **Consent CSRF.** `/oauth2/consent` relies on Better Auth's origin check and
  the signed query. The signature lasts 10 minutes.
- **Token reach.** A token can do whatever its scopes and the user's role
  allow, as the user. Scopes such as `post:edit` include publishing and
  emailing. An Owner approving `post:edit` gives a CLI the power to send a
  newsletter.
- **Session binding.** Bound to a browser session, so a token leaks no longer
  than that session lasts and dies with sign-out. Refresh tokens would change
  this.
- **Provider hooks.** Opening the provider adds its hooks to every request: a
  body carrying `oauth_query` must be signed, and any response that sets a
  session cookie resumes a pending authorization. Sign-in through Admin's
  `POST /session` has no `oauth_query`, so it never resumes one; the consent
  screen does instead.
- **Metadata** advertises endpoints that aren't mounted.
