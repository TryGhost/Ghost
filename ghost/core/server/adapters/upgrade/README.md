# Upgrade adapters

Ghost's built-in implementations of the
[`@tryghost/adapter-base-upgrade`](../../../../../packages/adapters/upgrade-base/README.md)
contract.

- `NoopUpgradeAdapter` is the default. It reports updates as not configured.
- `HttpUpgradeAdapter` talks to a host's upgrade API over a Unix socket, such
  as ghost-docker's upgrade supervisor, or at a URL.

## HttpUpgradeAdapter

Implements protocol `1` of ghost-docker's
[upgrade supervisor protocol](https://github.com/TryGhost/ghost-docker/blob/next-docker/docs/upgrade-supervisor.md),
which is the source of truth for the API. ghost-docker sets:

```
adapters__upgrade__active=HttpUpgradeAdapter
adapters__upgrade__HttpUpgradeAdapter__socketPath=/run/ghost-upgrade/supervisor.sock
```

The socket's directory permissions are the authentication.

Another host can instead be reached at a `url`, such as a fake host in tests. Requests go to its origin, so any path is ignored. A `token` is sent as
`Authorization: Bearer <token>`:

```
adapters__upgrade__HttpUpgradeAdapter__url=https://upgrades.example
adapters__upgrade__HttpUpgradeAdapter__token=<secret>
```

Ghost refuses to boot when the adapter is active unless its options are
exactly one of an absolute `socketPath` or an `http`/`https` `url`. A `token`
needs an `https` `url`. An `http` `url` is allowed only when `NODE_ENV`
is `development` (or unset) or starts with `test`, since anything that reaches
the port could trigger an update.
Construction makes no requests, so Ghost boots whether or not the host is up.

| Request             | Answer                                                                      |
| ------------------- | --------------------------------------------------------------------------- |
| `GET /v1`           | `{protocol: 1}`; a 5xx is `unavailable`, any other answer is `incompatible` |
| `GET /v1/status`    | The base status body                                                        |
| `POST /v1/requests` | `202` with the new job, `200` with the original job for a replay            |
| `GET /v1/jobs/:id`  | The job, or `{id, state: 'unknown' \| 'expired'}`                           |
| `POST /v1/checks`   | `202` with the status once a check has started; a `404` is `unsupported`    |

Rejections are `{error: {code, diagnostics?}}` with the base error codes. A
missing socket, an unresolvable or unreachable host, a refused connection, a
5xx or no complete answer within five seconds is reported as `unavailable`.
Responses over 1 MiB are refused. Job IDs come from the host; a replay with
the same idempotency key (already a per-user sha256) returns the original job.
ghost-docker uses the key itself as the job ID.

To try the adapter without a host, `pnpm dev:fake-upgrades` runs Ghost against
the E2E fake upgrade host; see
[Testing Ghost updates](../../../../../docs/contributing/testing-ghost-updates.md).
