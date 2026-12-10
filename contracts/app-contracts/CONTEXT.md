# App Contracts

App Contracts covers what Ghost and an app must agree on: how an app describes
itself, how two descriptions of the same app differ, and how Admin and an app's
page talk while Admin shows it. How a site installs and approves apps belongs
to [App Installations](../../ghost/core/server/services/app-installations/CONTEXT.md).

## Language

### Apps

**App**:
Software a developer runs on their own servers that shows up inside Ghost.
Distinct from the built-in "internal apps" Ghost loads from its own source.
_Avoid_: plugin, integration, extension

**App ID**:
The name a developer gives an app, in reverse-domain form. A site has at most
one current installation per App ID, and saved cards find their app by it. It
doesn't prove who made the app; the identity key does.
_Avoid_: app key, slug

**Publisher**:
The site's staff member who installs an app and approves changes to it.
_Avoid_: user, owner, admin

**Development app**:
An app whose signed manifest says it is in development, as every app on the
developer's machine must: Ghost refuses a manifest on localhost that doesn't.
Ghost labels the app as one, and a change to the flag needs the publisher's
approval.
_Avoid_: local app, test app

### Identity

**Identity key**:
The key an app's developer keeps offline and signs its manifest with. It says
who made the app: a site keeps the one it installed an app with, and a manifest
signed with any other key is a different app.
_Avoid_: signing key, private key

**Backend key**:
The key an app's backend answers challenges with. The signed manifest names it,
so the identity key vouches for it.
_Avoid_: server key, API key

**Challenge**:
Ghost asking an origin to prove it holds the app's backend key, by signing a
fresh nonce for that origin.
_Avoid_: handshake, ping

**Identity check**:
What a manifest must pass before Ghost uses it: it is signed with the identity
key it names, which for an app the site has is the one it was installed with; it
names no backend key a newer manifest from that developer replaced; and the
app's origin answers the challenge, unless the site trusts that origin.
_Avoid_: verification, validation

### Manifests

**Manifest**:
The JSON document that describes an app to Ghost. An app serves it as a signed
manifest.
_Avoid_: config, app.json, descriptor

**Signed manifest**:
A manifest's exact bytes, signed with the app's identity key: what an app
serves. Ghost only reads a manifest out of a signed manifest it has verified.
_Avoid_: JWS, envelope, signed config

**Manifest URL**:
The address a signed manifest is served from, which the manifest itself names;
one read from anywhere else is refused. It decides where every later version of
the manifest comes from, so it is part of what a publisher approves.
_Avoid_: install URL, app URL

**Parsed manifest**:
A manifest Ghost has accepted from a signed manifest it verified. Its paths are
resolved against its manifest URL, so every URL in it is absolute. Manifests are
compared and kept in this form.
_Avoid_: validated manifest, resolved manifest

**Ghost URLs**:
The addresses of the site and of Admin. A manifest may not be on their hosts, on
any port or scheme, as a host's cookies reach every port on it, and so neither
may anything Ghost loads from it.

### Surfaces

**Surface**:
A place in Ghost where an app asks to appear.
_Avoid_: extension point, slot (a system slot is another thing), placement

**Admin page**:
The surface that shows an app's own page inside Admin.

**Served from**:
The host an app's page loads from: where the app runs. It is always the host
of its manifest URL, since a surface is a path resolved against it.
_Avoid_: app host, origin

**Surface origin**:
The origin of a surface's resolved URL. It is the only origin Admin talks to
for that surface: Admin ignores a hello from any other origin and addresses the
connect only to this one. The manifest lists no other origins.
_Avoid_: allowed origin, app origin

### System slots

**System slot**:
A part of Admin that an app provides in Ghost's place, such as the marketplace
`/apps/browse` shows. The site's config names the app that fills each slot, so
it's installed when Ghost starts and kept up to date without a publisher's
review, and it can't be uninstalled. The slots are listed in `APP_SLOTS`. A slot is not a surface:
the app asks for no slot in its manifest.
_Avoid_: system app (that's the app filling one), built-in app, core app

**System app**:
The app filling a system slot. Admin shows it as part of Admin: in the slot's
place, without the footer naming its developer, and not among the site's apps.
_Avoid_: built-in app, core app

**Marketplace**:
The system app in the `marketplace` slot, which `/apps/browse` shows: the apps a
site can install, and each one's listing. It's the only app that can ask Admin
to open an install, and Admin, not the marketplace, shows the review and
installs the app.
_Avoid_: app store, directory

**Slot route**:
An Admin API route only the app filling a slot can call, whatever its scopes,
listed in `SLOT_APP_ROUTES`. No manifest can ask for one.
_Avoid_: slot scope, privileged route

### Access

**Scope**:
A named permission an app asks for, such as `post:edit`: the resource, then the
action, as Platform names the permission in Core. Every scope is defined once,
in the scope registry, and a manifest that names any other, or a wildcard, is
refused. There are no member scopes, and pages come under the `post:*` scopes.
_Avoid_: permission, grant, capability

**Permission key**:
A permission written `object_type:action`, such as `post:edit`, as Platform
names it in Core. Each scope in the registry is one, and a manifest's `scopes`
lists them.
_Avoid_: scope name, key, permission name, permission string

**Resource**:
The kind of object a scope acts on: Platform's object type, exactly, such as
`post` or `slug`. The review screen shows one line per resource.
_Avoid_: object, entity

**Scope registry**:
The one list of scopes, with each scope's resource and the words the review
screen uses for it. Manifest validation, Admin's review screen, the bridge's
checks and Ghost's server all read it. The words are Ghost's own, never the
developer's.
_Avoid_: permission list, scope list

**Scopes field**:
The `scopes` a manifest asks for: a list of permission keys, each once, such as
`["post:browse", "post:edit"]`. `[]` asks for nothing. Every scope is required,
so approving a manifest approves exactly its scopes. A parsed and a stored
manifest hold them in the registry's order, so the same scopes always store
the same way. `optional_scopes` is refused until optional scopes exist.
_Avoid_: access field, permissions

**Scope change**:
A scope added or removed between two versions of a manifest. Scopes are
compared by meaning, not position, so reordering changes nothing. An added
scope needs approval; a removed one is silent.
_Avoid_: permission change, scope diff

### Changes

**Change**:
One thing that differs between two versions of an app's manifest: a field, by
its path, the manifest URL included, or a scope change, by its scope. Each
kind decides whether it needs approval. Ghost compares, stores and serves a
change in the one shape App Contracts defines, which names its kind.
_Avoid_: diff, update

**Silent change**:
A change that applies without the publisher approving it again. Only the
description, the accent colour, the name of an icon Admin ships, the backend
key and a removed scope qualify; anything else that says
who the app is, adds a scope, or is a URL Ghost loads or links to, does
not.
_Avoid_: minor change, safe change

**Move**:
A change in where an app is served from or, failing that, in the host of its
manifest URL. A new path on the same host is not a move.
_Avoid_: migration, relocation

### Bridge

**Bridge**:
The channel between Admin and an app's page while Admin shows it, and the calls
each side exposes over it. Admin does not trust the page, so it checks
everything the page sends; the page trusts Admin.
_Avoid_: postMessage API, iframe protocol, RPC

**Hello**:
The window message the SDK in an app's page posts to Admin once it has loaded,
repeating it until Admin answers. It contains the SDK's version, for
diagnostics only, and an ID for the page's document (random, made when the SDK
loads). Admin uses the ID to tell whether a hello
comes from a document it already connected or from a new document.
_Avoid_: handshake, ready, init

**Connect**:
Admin's answer to a hello that comes from the frame Admin mounted and from the
surface origin. It hands the page the port that carries the rest of the app
session, and lists the calls and feature names this Admin supports, so the
page knows what an older Admin lacks. Only the first connect counts.
_Avoid_: ack, handshake

**Start**:
Admin's first call over the bridge. It sends the page the site, the staff
user's ID and role, the theme, the app session's revision, the installation's
approved scopes and the app path. Admin shows the page once the page has
responded.
_Avoid_: init, boot, launch

**App session**:
One run of an installed app in Admin, as App Installations defines it: it
starts when Admin opens the app's page, and is pinned to the installation's
revision at that point. Each document in the frame joins it over a channel of
its own when Admin answers the document's hello. Admin ends the app session
when the installation's revision changes, so an app never runs against an
unapproved revision, and every call fails once it has ended. Not the staff
user's sign-in session.
_Avoid_: session, connection, login, token

**App path**:
A route within an app's own page, such as `/episodes/12`: the path, query and
fragment of the page's URL on the app's origin. Admin mirrors it in its own URL
so a reload or a shared link opens the same page, and loads the app's page at
it. Admin owns the history: the SDK turns each `pushState`, link and
`replaceState` into a push or a replace in Admin's history, and the frame keeps
a single entry. It starts with a single `/` and can never point outside the
app. Admin and the page both store it in the URL parser's normalised form, so
the same route is identical on both sides.
_Avoid_: URL, location, deep link

**Place**:
A named destination in Admin an app can send the publisher to, such as a post,
a page, a member, the apps list, or an install review, which Admin opens only
for its marketplace. Places are named rather than given as paths
or URLs, so an app can only open what Admin chooses to offer.
_Avoid_: route, link, URL

**Fetch escape hatch**:
The bridge's `fetch`, which calls the Admin API on the app's behalf with the
app user token from its session, acting for the signed-in staff user. It takes
an Admin API path, never a URL, and sends any path within the API. Ghost's
server decides what the app may call, and the app gets the server's answer,
refusals included.
Ghost refuses an app with a 403 and a code of its own: `APP_SCOPE_REQUIRED`
when the app wasn't approved for a scope the call needs, and `APP_NOT_ALLOWED`
when no app may call the endpoint whatever its scopes.
_Avoid_: proxy, API access, app token

**Server gap**:
Something Ghost's server doesn't check yet in an app's request, which the
bridge refuses or rewrites until it does, with a plain check in
`server-gaps.ts`. Each check names the issue that moves it to the server, and
is deleted when that lands. The checks cover the parameters that email a post
or take HTML as its content, those that re-render a post or convert it to
Lexical, code injection and mobiledoc in a post, page or tag write, and the
scopes a post's includes and sorts need. A related object needs its own scope,
and how a post performed needs `post:read_stats`. When an app names no
`include` on a post or page request, the bridge names the includes it may
have, as Ghost's defaults include how a post performed. It does so whatever
`fields` says, as Ghost honours `fields` only on a read, and only when it
parses it as a list, so a write that sends it gets Ghost's defaults. Each check
finds the route a request is for with `isRoute`, and parses the query as a URL
parser does. The checks are no list of what apps may call.
_Avoid_: allowlist, blocklist, permissions

**App routes**:
The Admin API routes an app can call: by scope in `APP_ROUTES`, for any app in
`UNSCOPED_APP_ROUTES`, and for the app filling a slot in `SLOT_APP_ROUTES`.
Ghost's server refuses an app's request to any other route.
_Avoid_: route allowlist, open routes

**Feature name**:
A name in the connect message's list for something an Admin supports beyond
its exports: a newer argument field, or a newer place an app may send. Every
such addition gets one, and the SDK refuses to send it as `unsupported` unless
Admin lists it, so a newer SDK never relies on an older Admin ignoring
something; Admin's schemas stay strict. In the other direction, a field Admin
sends never changes how an existing field is read: a new meaning gets a new
field.
_Avoid_: version, capability flag
