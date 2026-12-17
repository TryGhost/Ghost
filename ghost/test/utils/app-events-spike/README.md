# App event delivery spike

Run the [API scenarios](../../e2e-api/admin/app-events-spike.test.ts) from the repository root with the usual test MySQL instance available. The test user needs permission to create triggers and stored procedures in the disposable test database. The suite skips by default.

```sh
GHOST_APP_EVENTS_SPIKE=1 pnpm nx run ghost:test:e2e:better-auth test/e2e-api/admin/app-events-spike.test.ts --maxWorkers=1
```

## Follow one publish

1. Ghost verifies a signed fixture manifest and challenges its backend. [The coordinator](platform.ts) calls the real installation service inside a transaction. The optional signed handshake returns the initial event names. The installation and selection become visible together. A backend can read or replace its selection with an expected revision. Unchanged subscriptions keep their IDs.
2. The test publishes a draft through the Admin API. [MySQL triggers](capture.ts) capture a delivery for each eligible subscription in the post transaction. A subscriber to both `post.edited` and `post.published` gets two IDs. Bulk writes use the same path. A rollback removes the deliveries.
3. One scenario uses the post-commit notification to wake a real Ghost job. Others wake it explicitly or call the same sweep with a controlled clock to reproduce failures. A new dispatcher can pick up committed work after a lost wake or expired lease.
4. The dispatcher checks the current installation, scope, recipient and subscription. [The HTTP receiver](wire.ts) verifies a short-lived signature over the destination, installation, purpose and body digest. Each attempt gets a new signature and keeps the logical delivery ID. One receiver reads current state with a scoped app token and mirrors public titles in memory.
5. Ghost records a gap when delivery fails permanently. The archive test walks a quiet site before comparing IDs against the mirror to remove missing posts. Uninstall revokes access and leaves a separate cleanup notice for a backend that accepted the handshake, received a credential or used the subscription API, even with no subscriptions.

## Follow a deletion

For posts and pages, the test models app-owned values with a namespace per installation and a real MySQL `ON DELETE CASCADE` foreign key. Writers lock the parent first. A `BEFORE DELETE` trigger reads the latest committed values under that lock and stores each recipient's non-secret fields with its delivery. Single and bulk deletes run through the same trigger. The snapshot disappears when the delivery is removed. No lookup of a deleted post is required on retry.

The signed body includes a fragment like this for a migrated document.

```json
{
  "deletion": {
    "reason": "deleted",
    "metafields": { "document_uri": "at://did:plc:example/site.standard.document/imported-key" }
  }
}
```

Changing a post to a page emits `post.deleted` with `deletion.reason` set to `converted`, then `page.added`. The ID and values survive. A published conversion also emits `post.unpublished` before the pair and `page.published` after it. Scheduled conversions have the corresponding schedule transitions. All messages for a conversion stay thin. A physical delete can also have no values, so use the reason to distinguish the two cases.

The test limits the encoded metafields object to 16 KiB per delivery and 16 MiB pending per installation. Only cleanup keys can use the final eighth of that budget. On overflow, keep whole cleanup values in ascending encoded size, breaking ties by field key. Set `deletion.incomplete` and record a gap. A receiver must handle a missing key. The archive test demonstrates why missed deletes still need remote inventory.

The namespace binding, field classification and budgets are experimental fixtures. The tests use two apps sharing an origin and backend key. They exercise a namespace transfer, permission loss and reinstall without handing pending values to the next owner. The spike uses a set of remote identifiers in memory. Production would also need to verify the target repository and collection before issuing a remote delete.

## What to watch

- A publish can select no recipients, remain uncommitted during registration and miss a quick archive scan. A shared boundary row orders these commits. Lifecycle writers lock the installation before the boundary. Capture reads only the authorized selection maintained by the installation triggers. It never waits on the uncommitted installation row during a handshake. Triggers count pending rows and bytes as deliveries enter and leave the queue.
- A lease protects settlement in Ghost. An edit waiting for retry does not block a delete. Signing comes before final authorization. Once the final read confirms a live claim, the attempt is in flight. A late receiver can still perform an external write. The duplicate test deduplicates by delivery ID. An actual mirror also needs per-object coordination with backfill.
- The dispatcher allows two live claims per installation and one per object, with a 10-second timeout, eight retries, a 24-hour limit and 10,000 pending rows per installation. A claimed attempt counts even if the worker dies before sending. The app can read gap counts, times and the latest reason. A later success leaves the gap visible.

## Experiment boundaries

Everything lives in the test harness. Core routes, migrations, jobs registered at boot and existing integration webhooks are unchanged.

- The harness holds the installation transaction open during the handshake to get its ID. A production implementation should allocate that ID before network I/O. The fixture fixes the callback at `/ghost` on the verified origin and supplies the handshake choice.
- Manifest and challenge requests use fixture responses. Callback and subscription traffic uses real loopback HTTP, pinned keys and an in-memory replay cache. The subscription endpoint uses signed test requests. App reads use a staff-session-backed app token. Production needs unattended credentials, site discovery, protected HTTPS, key rotation and block handling.
- MySQL triggers approximate domain occurrences from physical writes. For example, [bulk unscheduling](../../../core/server/services/posts/posts-service.js) can update an unsent post twice and produce two `post.edited` occurrences. The scenarios check specific transitions. Consumers cannot assume one event per user action or a particular delivery order. Tests use concurrent connections in one process. They do not measure throughput, restart an OS process or exercise SQLite. Scheduled transitions use direct database updates.
- Suspension cancels pending work, records a gap and preserves the selection under fresh IDs. Resume keeps only authorized topics. The gap count measures incidents, including interruptions in authority. Only the latest reason is stored.
- The fixture assumes Core's immutable manifest history and treats backend key rotation as a recipient change, cancelling the selection. Production should preserve it when the same verified app rotates its key at the same destination.
- The triggers lock recipients per event. Even one post write can emit several events and acquire locks in different orders. Production capture needs to lock the combined recipients once in a consistent order after content locks and test that order across processes. Filters, tag membership changes, recurring recovery scheduling, Admin UI, hosted Workers and writing real AT Protocol records are outside this harness.
