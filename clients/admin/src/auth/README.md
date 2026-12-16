# Auth screens

Sign in, sign-in verification, password reset, staff invite signup, first-run
setup and sign out, served at `/signin`, `/signin/verify`, `/reset/:token`,
`/signup/:token`, `/setup` and `/signout`.

## Signed-out shell

A signed-out visitor gets `SignedOutApp` in place of the admin shell: auth
routes render, any other route is remembered and replaced by `/signin`, and a
site that has not been set up sends every auth screen except sign out to
`/setup`. A signed-in visitor on an auth route goes home (with a
warning on reset and signup), except `/signout`.

## The client contract

Screens call `useAuthClient()` and the read hooks from `client/auth-client.ts`
and nothing else; so does the editor's sign-in dialog
(`editor/session/reauth-dialog.tsx`). The contract follows the BetterAuth
client:

- calls resolve to `{data, error}`; a request that reached the server never
  throws, while a transport failure (and the global upgrade/maintenance states)
  does;
- `error.code` is set only where a screen branches on it
  (`INVALID_PASSWORD`, `PASSWORD_RESET_REQUIRED`, `INVALID_CODE`);
  `error.message` is the text to show;
- sign in reports the next step as data: a code (`{twoFactorRedirect: true,
  twoFactorMethods}`, `otp` for the emailed code with Ghost's reason as an
  extension field, `totp` for an authenticator app), or adding an app where
  the site requires one (`{twoFactorSetupRequired: true}`);
- `invitation`, `setup`, `useSetupStatus`, `useInvitation` and
  `getResetTokenEmail` are Ghost extensions.

`client/ghost-auth-client.ts` implements it over Ghost's session and
authentication endpoints (through the framework hooks, which never retry these
single-use writes). `client/better-auth-client.ts` implements sign in, the
emailed code, authenticator apps and sign out over Better Auth's native routes
under `/auth/`, and hands reset, invitations and setup to the Ghost client. The
app methods (`verifyTotp`, `verifyBackupCode`, `setup`, `verifySetup`) exist
only on it. Better Auth's client
loads on first use, so a site on the Ghost client downloads nothing more.

`useAuthClient` picks one from `auth.client` on the Admin API's `/site/`, which
the server sets to `better-auth` under `auth:engine: better-auth`. Anything
else, including a server too old to send `auth`, keeps the Ghost client. Auth
screens wait for `/site/` before rendering, so no call starts on the wrong
client. Two server behaviours the screens
rely on and a replacement must keep: the first verification code is emailed
during sign in (`sendOtp` is called only from Resend), and a password reset may
or may not sign the user in (the screen reloads either way, landing on the admin
or on sign in).

## Resend

`ResendCodeButton` emails a fresh code from the verification code's input group.
It reads Sending while the request runs, then Sent, and stays disabled for
fifteen seconds after each code that goes out. A failure is handed to the caller
as the text to show, and the button is offered again. It is exported through
`api.ts` for sign-in prompts outside these screens.

The verification screen submits as soon as six digits are entered or pasted,
trimming surrounding whitespace. It sends only one verification request at a
time, keeping the code field disabled while pending. Rejected codes can be
corrected or retried with the submit button.

Auth inputs keep their field surface when autofilled, so inline actions such as
Forgot and Resend blend with the input. Focus and validation use Shade's shared
field borders and rings.

## Two-step verification

`/signin/verify` shows the step sign-in is waiting on: the emailed code, an
authenticator app's code (or a backup code), or adding an app where the site
requires two-step verification. The step is kept in
`sessionStorage['ghost-signin-pending']` for as long as the server holds the
pending sign-in, so a reload shows the same step.

- The app step takes six digits, a backup code instead, and "Trust this
  device". An expired pending sign-in goes back to sign in with a message.
  Too many wrong codes pause it: the server's `retryAfter` drives a countdown
  while the code boxes are disabled.
- Adding an app during sign-in shows the QR code and key, confirms the app's
  first code (which verifies the session), then the backup codes, and reloads
  into Admin once they're saved. If another tab added the app first, this
  session is still held, so it goes back to sign in; if another tab started
  setup again, it shows the new QR code.
- After a sign-in, a user with an app and three or fewer backup codes left is
  warned once (`useAuthNotice`), where `/site/` says apps are on.

## Session changes reload the page

Every successful sign in, verification, reset, signup and setup, and every
sign out, ends in `reloadAdmin()`, so the whole admin boots with the new
session. The reload lands directly on the destination: the route remembered in
`sessionStorage['ghost-signin-redirect']`, `/` for role-based landing,
`/?firstStart=true` after
setup, or `/signin` after signing out. A password reset leaves its confirmation
in `sessionStorage` for the reloaded admin to show.

## Tests

Acceptance specs boot signed out with `renderAdminApp(route, signedOut())`
and fake `/authentication/setup/` with `fakeSetupStatus()`; `reloadAdmin` is
mocked. Signed-in specs live in their own file: once a page load has seen the
session work, a later 403 would trigger the session-expiry redirect.
