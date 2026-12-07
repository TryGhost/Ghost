# Editor presence

Records which staff users currently have a post or page open in the editor and
answers "who else is on these documents" for the Admin editor and content lists.
It also keeps a lease per document: of the editor tabs that ask for one, the
first to ask is told it may edit and the others are told who holds it.
Both are advisory. Nothing here refuses a save, and saves are still checked for
`UPDATE_COLLISION` on `updated_at`.

## Data model

Two sorted sets per site:

```
key     <keyPrefix>active        e.g. 2368:presence:active
member  <type>:<resourceId>:<userId>[:<tab>]
score   last heartbeat, server milliseconds

key     <keyPrefix>leases        e.g. 2368:presence:leases
member  <type>:<resourceId>:<userId>:<tab>:<number>     a claim
score   when that tab last asked for the lease, server milliseconds
member  <type>:<resourceId>                             a lock
score   the number of the claim that holds the document
```

A heartbeat is one pipeline: `ZADD` the member with the current time, `PEXPIRE`
the key for the retention window, `ZREMRANGEBYSCORE` everything older than the
retention window. It is not a `MULTI` transaction: the commands commute, the
next heartbeat repairs a partial write, and the Redis user then needs only
`ZADD`, `PEXPIRE`, `ZREMRANGEBYSCORE`, `ZRANGEBYSCORE` and `ZREM`. A read is one
`ZRANGEBYSCORE` for the active window;
the service filters to the requested resource ids and drops the caller in
process. Idle sites hold no key. A client that names its editor tab gets one
member per tab, so closing one tab leaves the others in place; the response
still lists each user once per resource, with their latest heartbeat.

The lease is a lock per document, and Redis decides who gets it. A tab that
asks for a free document writes a claim, an element naming the tab and a random
number, scored by the time, and then tries to add the document's lock with
`ZADD NX`, scored by that number. Of the tabs that try at once Redis adds one
lock, so one tab holds the document, whatever each of them read beforehand and
whether or not its answer arrives. The holder is the tab whose claim carries
the lock's number, read in one `ZRANGEBYSCORE`.

Only a lease poll from the holder renews its claim, with `ZADD XX` on that
element, so a heartbeat alone never keeps a document, and a claim that was
dropped is not brought back. A claim not renewed within the lease window has
lapsed: it is left out of every read and removed with `ZREMRANGEBYSCORE` on its
time. Its lock is then removed by its own number, by the next tab that asks for
any document, before that tab tries for the lock. A lock's number is far above
any time and is not used twice, so neither removal can touch a claim or lock
made since, however late it lands. Giving a document up removes the lock the
same way, only while it still carries that tab's number. Taking over is a plain
`ZADD` of the lock with the taker's number.

There is no queue. A tab that asks while another holds the document is told
who holds it and writes nothing. Once the document is free, because its holder
left or stopped asking, the first tab to ask holds it, which can be the tab
that held it before. The lease needs no Redis command that presence did not
already use.

An answer is true when it is read. A tab that a takeover passed, or whose
claim lapsed, goes on believing it holds the document until its next poll. The collision check on save covers that interval.

Only ids are stored. Admin resolves names and avatars from the staff users list.

## Storage selection

The root asks the adapter manager for `cache:presence`. When that adapter is
Redis-backed, the service borrows its client and key prefix and uses the sorted
set above. Any other adapter, including the default memory cache, selects an
in-process map with the same contract. The memory store is correct for a single
process only; a site served by several processes configures Redis:

```json
{
  "adapters": {
    "cache": {
      "Redis": {
        "host": "127.0.0.1",
        "port": 6379
      },
      "presence": {
        "adapter": "Redis",
        "keyPrefix": "2368:presence:",
        "featureName": "presence",
        "ttl": 150
      }
    }
  }
}
```

- Redis cache adapters share one connection per process, the first one
  created, so presence uses the connection settings under `Redis` like every
  other feature. To put presence on a different Redis, set `host` and `port` on
  the `presence` object together with `"reuseConnection": false`; without that
  they are ignored once another Redis adapter exists.
- The keys are `<keyPrefix>active` and `<keyPrefix>leases`, or `presence:active`
  and `presence:leases` without a prefix. Sites that share a Redis database
  must each use their own prefix, or they read each other's presence and
  hold each other's leases.
- `ttl` is the retention in seconds, described under Windows. A feature
  inherits any `ttl` set under `Redis`, which is usually far longer than
  presence wants, so set it here.

## Endpoint

`POST /ghost/api/admin/presence/` with a staff user session or staff token;
integration keys are rejected. The route exists only while the
`editorPresencePolling` Labs flag is on, otherwise it responds 404 so clients can
stop polling.

```json
{ "presence": [{ "resources": [{ "id": "…", "type": "post" }], "editing": { "id": "…", "type": "post" }, "tab": "…", "lease": "hold" }] }
```

`editing` records a heartbeat; `resources` (up to 50) selects what to report.
`tab` is optional: an id the client chooses for one editor tab, 8 to 36
letters, digits or hyphens.
The response lists other users active on those ids with their last heartbeat and
the server time:

```json
{ "presence": [{ "active": [{ "userId": "…", "resourceId": "…", "resourceType": "post", "ts": 1761580337890 }], "lease": { "userId": "…", "mine": true }, "serverTime": 1761580350123 }] }
```

`lease` is optional and needs `editing` and `tab`: without a tab, a user's
tabs would be one member and each would be told the lease is its own.
`"hold"` holds that document for the caller's tab if nobody holds it, or keeps
holding it, and `"take"` holds it whoever does. `"watch"` asks who holds the
document without asking for it, and first gives up the caller's own hold, so a
tab that only reads never keeps the lease. The
response then carries `lease`: the user whose tab holds the document, and
whether that tab is the caller's, or `null` when a watching tab finds that
nobody holds it. `mine` is false for the caller's other tabs, so a client can
tell "open in another of your tabs" from "held by someone else" by comparing
`userId` with its own. A request without `lease` neither holds nor receives
one, so clients that do not ask are unaffected and are never treated as
holders.

`POST /ghost/api/admin/presence/leave/` with `{ "presence": [{ "resource": { "id": "…", "type": "post" }, "tab": "…" }] }`
removes the caller's member for that tab immediately, together with its hold
on the document; closing a tab without it is covered by the active window and
the lease window.

Each route has its own budget in Ghost's shared rate limiter, per staff user
and counted in process memory: polls under `spam.presence_block` (30 per 10
seconds) and leaves under `spam.presence_leave_block` (60 per 10 seconds).
Past it, one request gets through every 3 seconds until the window resets and
the last wait ends, and the others get a 429 with a `Retry-After` of at most 3
seconds. Leave has
its own budget so a user throttled by polls from many open tabs can still
release a closing tab's member and lease; a refused leave keeps the lease held
until the lease window ends. On a site served by several processes the
effective limits are that many times higher. Ids must be 24-character hex and
`type` must be `post` or `page`, and a body without the `presence` envelope is
a 422 rather than a silent no-op.

Presence is advisory and visible site-wide: any staff user, Contributors
included, can ask about any id and learn which user ids have it open, and can
record themselves on any id. The same holds for the lease: any staff user can
hold or take it on any id, whether or not they may edit that document, and
holding it grants nothing. Only ids travel; names come from the staff list
every role can already browse. The member removed by `leave` is always the
caller's own.

## Windows

- Active window (60s): heartbeats newer than this are reported.
- Lease window (150s): a tab keeps a document while it last asked for the lease
  within this long; after that the document is free for the first tab that
  asks. It is longer than the active window because browsers slow a
  hidden tab's timers to about one a minute, and a tab the writer has only
  switched away from should not lose the document.
- Retention (150s by default): older members are trimmed on write and the keys
  expire. The `ttl` (seconds) on the `cache:presence` adapter sets it when
  present, floored at the lease window: a shorter retention would expire the
  lease key under holds that had not lapsed, so the lease would move between
  tabs on its own. A
  config change therefore changes how long a site's keys may live.

Every write sets its key's expiry in the same pipeline as the `ZADD`, so
nothing presence stores outlives the retention. That matters on a
`volatile-lru` instance, where keys without an expiry are never evicted.

## Failure

A store failure (Redis down, `NOPERM`, or no answer within 2s) answers 503
`ServiceUnavailableError` with a generic message and the fixed code
`PRESENCE_UNAVAILABLE`; the original error stays in the wrapped stack for
logs. The 2s deadline matters on a connection that is
open but stalled, where ioredis would otherwise wait indefinitely. Editing and
saving never depend on presence, and clients treat 503 as a signal to back off.

## Metrics

`presence-poll` and `presence-leave` carry `feature: presence`, the store kind,
duration and outcome, and `leaseFlag`: whether the `editorLeaseV2` Labs flag is
on, so sites with the lease can be told from sites without it. A tab with an
older config can still ask for the lease after the flag goes off, or not ask
after it comes on. A poll also carries:

- `lease`: the mode the poll asked for (`hold`, `take`, `watch`), or `none`
  when it asked about no lease.
- `leaseResult`, when it asked about one and the store answered: what the
  request did.
  - `acquired`: a `hold` got a document that was free, or whose holder had
    lapsed or let go.
  - `renewed`: the tab already held the document and still does.
  - `held-by-other-user` or `held-by-own-tab`: someone else holds it. A `take`
    gets this only when another tab's take landed after it.
  - `took`, `took-from-other-user` or `took-from-own-tab`: a `take` got the
    document from nobody, from another user, or from another of the same
    user's tabs. Only the last two are takeovers.
  - `unheld`: nobody holds the document after the request, as when the tab's
    claim was dropped twice while it asked.
  - `released` or `watched`: a `watch` gave up a hold it still had, or held
    nothing.
- `others`, on a poll that names the document being edited: how many other
  users have it open in the active window, whether or not they are typing.
  The caller's other tabs are not counted.

A leave carries `released`: whether the tab still held its document.

These count polls, not events: a tab that holds a document reports `renewed`
on every poll, and a tab kept out reports `held-by-other-user` on every poll,
so counts measure time spent in each state. Numbers such as `others` may be
stored unindexed: aggregate them rather than filter on them. Where metrics are
sampled, each document carries `sampleRate` and counts must be scaled by it.

`presence-degraded` records each store failure with the operation (`touch`,
`read`, `remove`, `hold`, `holders`, `release`) and a reason: `noperm`, `offline` (disconnected with the
offline queue off), `timeout`, a socket error code, the first word of a Redis
reply error such as `readonly` or `loading`, or the error name. With the
offline queue on, which is the adapter's default, an unreachable Redis shows
as `timeout` because the command waits in the queue. No ids are recorded.
