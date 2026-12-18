# Ghost config reference

<!-- Generated from core/shared/config/schema.ts by `pnpm --filter ghost config:reference`. Do not edit by hand. -->

Ghost reads config from `config.production.json` in the install directory, then from environment variables. Nest keys in JSON as they're written below; in an environment variable, join them with `__`.

Defaults are what a production install gets with nothing set. Keys Ghost sets itself, which config can't change, are left out. This page lists only keys that have a schema so far; Ghost reads others too.

## `url`

The site's public URL, including protocol. A path is a subdirectory install.

- Type: string
- Default: `"http://localhost:2368"`
- Examples: `"https://example.com"`, `"https://example.com/blog"`, `"http://localhost:2368"`
- Environment variable: `url`

## `paths`

### `paths.contentPath`

The site's content directory: themes, images, adapters, settings. The one path a self-hoster normally sets.

- Type: string
- Default: `"content/"`
- Examples: `"/var/www/ghost/content"`
- Environment variable: `paths__contentPath`

### `paths.assetSrc`

Frontend asset sources.

- Type: string
- Default: `"core/frontend/src"`
- Environment variable: `paths__assetSrc`

### `paths.installedAdaptersPath`

Extra adapter lookup path, for images that install adapters outside content/.

- Type: string
- Environment variable: `paths__installedAdaptersPath`

### `paths.fixtures`

Fixture data loaded on a fresh install.

- Type: string
- Default: `"core/server/data/schema/fixtures/fixtures"`
- Environment variable: `paths__fixtures`

### `paths.defaultSettings`

Default settings loaded on a fresh install.

- Type: string
- Default: `"core/server/data/schema/default-settings/default-settings"`
- Environment variable: `paths__defaultSettings`

## `database`

Database connection. `mysql` and `sqlite3` are accepted as aliases for their driver names.

One of these shapes, chosen by `database.client`: `"mysql"`, `"mysql2"`, `"sqlite3"`, `"better-sqlite3"`.

### `database.client`

- Type: `"mysql"` \| `"mysql2"` \| `"sqlite3"` \| `"better-sqlite3"`
- Default: `"mysql"`
- Environment variable: `database__client`

### `database.pool`

knex's connection pool.

Keys not listed here are passed through unchanged.

Example: `{"min":0,"max":5}`

#### `database.pool.min`

- Type: number
- Environment variable: `database__pool__min`

#### `database.pool.max`

- Type: number
- Environment variable: `database__pool__max`

### `database.debug`

Log every query knex runs.

- Type: boolean
- Environment variable: `database__debug`

### `database.useNullAsDefault`

Insert NULL for a column a row omits. SQLite only.

- Type: boolean
- Environment variable: `database__useNullAsDefault`

### When `client` is `"mysql"` or `"mysql2"`

#### `database.connection`

Passed to the mysql2 driver. See https://sidorares.github.io/node-mysql2/docs/api-and-configurations

Keys not listed here are passed through unchanged.

##### `database.connection.host`

- Type: string
- Default: `"127.0.0.1"`
- Examples: `"127.0.0.1"`
- Environment variable: `database__connection__host`

##### `database.connection.port`

- Type: number \| string
- Environment variable: `database__connection__port`

##### `database.connection.user`

- Type: string
- Default: `"root"`
- Environment variable: `database__connection__user`

##### `database.connection.password`

- Type: string
- Default: `""`
- Environment variable: `database__connection__password`

##### `database.connection.database`

- Type: string
- Default: `"ghost"`
- Environment variable: `database__connection__database`

##### `database.connection.charset`

- Type: string
- Environment variable: `database__connection__charset`

##### `database.connection.ssl`

- Type: `false` \| string \| object
- Environment variable: `database__connection__ssl`

### When `client` is `"sqlite3"` or `"better-sqlite3"`

#### `database.connection`

##### `database.connection.filename`

The SQLite database file.

- Type: string
- Examples: `"/var/www/ghost/content/data/ghost.db"`
- Environment variable: `database__connection__filename`

## `auth`

Staff authentication. Every other key depends on `engine`.

One of these shapes, chosen by `auth.engine`: `"legacy"`, `"better-auth"`.

### `auth.engine`

Staff authentication engine. `better-auth` is in development and needs MySQL; on SQLite Ghost uses `legacy` and logs a warning.

- Type: `"legacy"` \| `"better-auth"`
- Default: `"legacy"`
- Environment variable: `auth__engine`

## `explore`

Ghost Explore, the directory of Ghost sites.

### `explore.update_url`

Where the site sends its Explore ping. Pinging is skipped when unset.

- Type: string
- Default: `"https://explore.ghost.org/api/update"`
- Examples: `"https://explore.ghost.org/api/update"`
- Environment variable: `explore__update_url`

### `explore.testimonials_url`

Explore testimonials endpoint, passed to Admin through the public config.

- Type: string
- Default: `"https://explore.ghost.org/api/testimonials"`
- Examples: `"https://explore.ghost.org/api/testimonials"`
- Environment variable: `explore__testimonials_url`

## `services`

Settings for individual services.

### `services.jobs`

Background jobs.

Keys not listed here are passed through unchanged.

#### `services.jobs.outbox`

The transactional outbox for background jobs.

##### `services.jobs.outbox.enabled`

Dispatch jobs through the outbox table. Needs MySQL; other databases keep direct dispatch.

- Type: boolean
- Default: `false`
- Examples: `true`, `false`
- Environment variable: `services__jobs__outbox__enabled`

##### `services.jobs.outbox.keepUntilSettled`

Keep each row until its job settles, so a job cut short by a restart is handed over again once its lease runs out. Off, the row goes at hand-off.

- Type: boolean
- Default: `false`
- Examples: `true`, `false`
- Environment variable: `services__jobs__outbox__keepUntilSettled`

##### `services.jobs.outbox.pollIntervalMs`

How often the relay polls for rows, in milliseconds. A fallback: dispatches, releases and retries in this process wake the relay, so the poll only picks up rows another process left. An idle process also checks for stale rows this often.

- Type: integer
- Default: `30000`
- Examples: `30000`
- Environment variable: `services__jobs__outbox__pollIntervalMs`

##### `services.jobs.outbox.submissionTimeoutMs`

How long a hand-off to the jobs backend may take, in milliseconds.

- Type: integer
- Default: `10000`
- Examples: `10000`
- Environment variable: `services__jobs__outbox__submissionTimeoutMs`

##### `services.jobs.outbox.retryDelayMs`

Wait before retrying a failed hand-off, in milliseconds.

- Type: integer
- Default: `30000`
- Examples: `30000`
- Environment variable: `services__jobs__outbox__retryDelayMs`

##### `services.jobs.outbox.leaseMs`

How long a handed-over row can go unrenewed before another process hands it over again, in milliseconds. At least 2000.

- Type: integer
- Default: `120000`
- Examples: `120000`
- Environment variable: `services__jobs__outbox__leaseMs`

## `spam`

Rate limits for sign-in, signup and other abusable endpoints.

### `spam.user_login`

Staff sign-in attempts per IP, and member sign-in requests per email and IP.

#### `spam.user_login.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__user_login__freeRetries`

#### `spam.user_login.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__user_login__minWait`

#### `spam.user_login.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `604800000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__user_login__maxWait`

#### `spam.user_login.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Examples: `3600`, `43200`
- Environment variable: `spam__user_login__lifetime`

### `spam.user_reset`

Staff password reset requests per email and IP.

#### `spam.user_reset.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__user_reset__freeRetries`

#### `spam.user_reset.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__user_reset__minWait`

#### `spam.user_reset.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__user_reset__maxWait`

#### `spam.user_reset.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__user_reset__lifetime`

### `spam.send_verification_code_user`

Staff verification emails per user, across IPs and sessions.

#### `spam.send_verification_code_user.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__send_verification_code_user__freeRetries`

#### `spam.send_verification_code_user.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__send_verification_code_user__minWait`

#### `spam.send_verification_code_user.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__send_verification_code_user__maxWait`

#### `spam.send_verification_code_user.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__send_verification_code_user__lifetime`

### `spam.user_verification`

Staff email verification code attempts per IP.

#### `spam.user_verification.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__user_verification__freeRetries`

#### `spam.user_verification.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__user_verification__minWait`

#### `spam.user_verification.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__user_verification__maxWait`

#### `spam.user_verification.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__user_verification__lifetime`

### `spam.user_verification_challenge`

Staff email verification code attempts per challenge, across IPs.

#### `spam.user_verification_challenge.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__user_verification_challenge__freeRetries`

#### `spam.user_verification_challenge.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `300000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__user_verification_challenge__minWait`

#### `spam.user_verification_challenge.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `300000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__user_verification_challenge__maxWait`

#### `spam.user_verification_challenge.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `300`
- Examples: `3600`, `43200`
- Environment variable: `spam__user_verification_challenge__lifetime`

### `spam.send_verification_code`

Staff email verification code resends per IP.

#### `spam.send_verification_code.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__send_verification_code__freeRetries`

#### `spam.send_verification_code.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__send_verification_code__minWait`

#### `spam.send_verification_code.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__send_verification_code__maxWait`

#### `spam.send_verification_code.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__send_verification_code__lifetime`

### `spam.global_reset`

Staff password reset requests per IP, across all emails.

#### `spam.global_reset.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__global_reset__freeRetries`

#### `spam.global_reset.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__global_reset__minWait`

#### `spam.global_reset.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__global_reset__maxWait`

#### `spam.global_reset.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__global_reset__lifetime`

### `spam.global_block`

Staff sign-in and session requests per IP, across all users.

#### `spam.global_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `99`
- Examples: `4`, `99`
- Environment variable: `spam__global_block__freeRetries`

#### `spam.global_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__global_block__minWait`

#### `spam.global_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__global_block__maxWait`

#### `spam.global_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__global_block__lifetime`

### `spam.private_block`

Password attempts on a private site, per IP.

#### `spam.private_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `99`
- Examples: `4`, `99`
- Environment variable: `spam__private_block__freeRetries`

#### `spam.private_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__private_block__minWait`

#### `spam.private_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__private_block__maxWait`

#### `spam.private_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__private_block__lifetime`

### `spam.content_api_key`

Content API requests with an unknown key, per IP. Kept in memory, not the database.

#### `spam.content_api_key.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `99`
- Examples: `4`, `99`
- Environment variable: `spam__content_api_key__freeRetries`

#### `spam.content_api_key.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__content_api_key__minWait`

#### `spam.content_api_key.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `86400000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__content_api_key__maxWait`

#### `spam.content_api_key.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__content_api_key__lifetime`

### `spam.member_login`

Member sign-in and signup requests per IP, across all emails.

#### `spam.member_login.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `8`
- Examples: `4`, `99`
- Environment variable: `spam__member_login__freeRetries`

#### `spam.member_login.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__member_login__minWait`

#### `spam.member_login.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `43200000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__member_login__maxWait`

#### `spam.member_login.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `43200`
- Examples: `3600`, `43200`
- Environment variable: `spam__member_login__lifetime`

### `spam.checkout_session_global`

Stripe checkout sessions per IP.

#### `spam.checkout_session_global.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `99`
- Examples: `4`, `99`
- Environment variable: `spam__checkout_session_global__freeRetries`

#### `spam.checkout_session_global.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__checkout_session_global__minWait`

#### `spam.checkout_session_global.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__checkout_session_global__maxWait`

#### `spam.checkout_session_global.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__checkout_session_global__lifetime`

### `spam.checkout_session_email`

Stripe checkout sessions per email.

#### `spam.checkout_session_email.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `8`
- Examples: `4`, `99`
- Environment variable: `spam__checkout_session_email__freeRetries`

#### `spam.checkout_session_email.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__checkout_session_email__minWait`

#### `spam.checkout_session_email.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `43200000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__checkout_session_email__maxWait`

#### `spam.checkout_session_email.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `43200`
- Examples: `3600`, `43200`
- Environment variable: `spam__checkout_session_email__lifetime`

### `spam.webmentions_block`

Incoming webmentions per IP.

#### `spam.webmentions_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `100`
- Examples: `4`, `99`
- Environment variable: `spam__webmentions_block__freeRetries`

#### `spam.webmentions_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `10`
- Examples: `600000`, `3600000`
- Environment variable: `spam__webmentions_block__minWait`

#### `spam.webmentions_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `100`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__webmentions_block__maxWait`

#### `spam.webmentions_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `1000`
- Examples: `3600`, `43200`
- Environment variable: `spam__webmentions_block__lifetime`

### `spam.upgrade_api_block`

Requests to the upgrade routes per IP.

#### `spam.upgrade_api_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `599`
- Examples: `4`, `99`
- Environment variable: `spam__upgrade_api_block__freeRetries`

#### `spam.upgrade_api_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `60000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__upgrade_api_block__minWait`

#### `spam.upgrade_api_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `60000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__upgrade_api_block__maxWait`

#### `spam.upgrade_api_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `60`
- Examples: `3600`, `43200`
- Environment variable: `spam__upgrade_api_block__lifetime`

### `spam.upgrade_block`

Upgrade requests per staff user.

#### `spam.upgrade_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `2`
- Examples: `4`, `99`
- Environment variable: `spam__upgrade_block__freeRetries`

#### `spam.upgrade_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `60000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__upgrade_block__minWait`

#### `spam.upgrade_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `60000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__upgrade_block__maxWait`

#### `spam.upgrade_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `60`
- Examples: `3600`, `43200`
- Environment variable: `spam__upgrade_block__lifetime`

### `spam.presence_block`

Editor presence polls per staff user, counted in process memory.

#### `spam.presence_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `29`
- Examples: `4`, `99`
- Environment variable: `spam__presence_block__freeRetries`

#### `spam.presence_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__presence_block__minWait`

#### `spam.presence_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__presence_block__maxWait`

#### `spam.presence_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `10`
- Examples: `3600`, `43200`
- Environment variable: `spam__presence_block__lifetime`

### `spam.presence_leave_block`

Editor presence leave requests per staff user, counted in process memory.

#### `spam.presence_leave_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `59`
- Examples: `4`, `99`
- Environment variable: `spam__presence_leave_block__freeRetries`

#### `spam.presence_leave_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__presence_leave_block__minWait`

#### `spam.presence_leave_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__presence_leave_block__maxWait`

#### `spam.presence_leave_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `10`
- Examples: `3600`, `43200`
- Environment variable: `spam__presence_leave_block__lifetime`

### `spam.staff_invite_block`

Staff invitations sent, across the whole site.

#### `spam.staff_invite_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `2`
- Examples: `4`, `99`
- Environment variable: `spam__staff_invite_block__freeRetries`

#### `spam.staff_invite_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `60000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__staff_invite_block__minWait`

#### `spam.staff_invite_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `60000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__staff_invite_block__maxWait`

#### `spam.staff_invite_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `60`
- Examples: `3600`, `43200`
- Environment variable: `spam__staff_invite_block__lifetime`

### `spam.member_email_update`

Member email change requests per member, across IP addresses.

#### `spam.member_email_update.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__member_email_update__freeRetries`

#### `spam.member_email_update.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__member_email_update__minWait`

#### `spam.member_email_update.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__member_email_update__maxWait`

#### `spam.member_email_update.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__member_email_update__lifetime`

### `spam.email_preview_block`

Test newsletter sends, across the whole site.

#### `spam.email_preview_block.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `10`
- Examples: `4`, `99`
- Environment variable: `spam__email_preview_block__freeRetries`

#### `spam.email_preview_block.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `360000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__email_preview_block__minWait`

#### `spam.email_preview_block.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `360000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__email_preview_block__maxWait`

#### `spam.email_preview_block.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__email_preview_block__lifetime`

### `spam.otc_verification_enumeration`

Member sign-in code attempts per IP, across all codes.

#### `spam.otc_verification_enumeration.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `8`
- Examples: `4`, `99`
- Environment variable: `spam__otc_verification_enumeration__freeRetries`

#### `spam.otc_verification_enumeration.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__otc_verification_enumeration__minWait`

#### `spam.otc_verification_enumeration.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `43200000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__otc_verification_enumeration__maxWait`

#### `spam.otc_verification_enumeration.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `43200`
- Examples: `3600`, `43200`
- Environment variable: `spam__otc_verification_enumeration__lifetime`

### `spam.otc_verification`

Member sign-in code attempts per code.

#### `spam.otc_verification.freeRetries`

Requests allowed before the limiter starts blocking.

- Type: integer
- Default: `4`
- Examples: `4`, `99`
- Environment variable: `spam__otc_verification__freeRetries`

#### `spam.otc_verification.minWait`

First wait in milliseconds. Later waits follow a Fibonacci run from it, up to maxWait.

- Type: integer
- Default: `3600000`
- Examples: `600000`, `3600000`
- Environment variable: `spam__otc_verification__minWait`

#### `spam.otc_verification.maxWait`

Longest block in milliseconds.

- Type: integer
- Default: `3600000`
- Examples: `3600000`, `604800000`
- Environment variable: `spam__otc_verification__maxWait`

#### `spam.otc_verification.lifetime`

Seconds a key's count lasts from its first request. Defaults to the sum of every wait from minWait up to maxWait.

- Type: integer
- Default: `3600`
- Examples: `3600`, `43200`
- Environment variable: `spam__otc_verification__lifetime`

### `spam.blocked_email_domains`

Email domains members cannot sign up with, added to the ones set in Admin.

- Type: array of string
- Default: `[]`
- Examples: `["spam.xyz","junk.com"]`
- Environment variable: `spam__blocked_email_domains`

## `updateCheck`

The daily check for new releases and security notices, shown in Admin.

### `updateCheck.enabled`

Whether Ghost checks for release and security notices.

- Type: boolean
- Default: `true`
- Environment variable: `updateCheck__enabled`

### `updateCheck.url`

Where Ghost checks for release and security notices.

- Type: string
- Default: `"https://updates.ghost.org"`
- Examples: `"https://updates.ghost.org"`
- Environment variable: `updateCheck__url`
