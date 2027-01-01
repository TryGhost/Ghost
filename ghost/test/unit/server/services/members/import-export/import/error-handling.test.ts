import assert from 'node:assert/strict';
import type { Knex } from 'knex';
import MembersCSVImporter from '../../../../../../../core/server/services/members/import-export/import/importer';
import MembersImportJob from '../../../../../../../core/server/services/members/jobs/members-import-job';
import type { MemberImportRow } from '../../../../../../../core/server/services/members/import-export/import/row';
import { createTracer } from '../../../../../../../core/server/lib/tracing/create-tracer';
import { importExportTracking } from '../../../../../../../core/server/services/members/import-export/tracking';

const errors = require('@tryghost/errors');

// Asserted exactly rather than by pattern: the failure subject contains the word
// "completed", so a /complete/ match would pass for all three.
const COMPLETED = 'Your member import is complete';
const UNSUCCESSFUL = 'Your member import was unsuccessful';
const COULD_NOT_COMPLETE = 'Your member import could not be completed';

const expectedFailure = () => new errors.DataImportError({ message: 'Member already exists' });

const row = (email: string): MemberImportRow => ({
  email,
  name: 'Test Member',
  note: undefined,
  subscribed: true,
  labels: [],
  id: undefined,
  complimentary_plan: undefined,
  stripe_customer_id: undefined,
  created_at: undefined,
  import_tier: undefined,
  gift_id: undefined,
});

const member = (values: { name?: string; note?: string }) => ({
  id: 'member_1',
  name: values.name ?? '',
  note: values.note ?? '',
  get: () => 'free',
  related: () => ({ toJSON: () => [], length: 0 }),
});

interface SentEmail {
  to: string;
  subject: string;
  html: string;
  attachments: Array<{ filename: string; content: string }>;
}

// Collaborators are handed back as `deps` so a test can repoint the seam it is breaking.
function harness(
  rows: MemberImportRow[] = [row('first@example.com'), row('second@example.com')],
  // Zero sends every non-empty file down the deferred path.
  inlineThreshold = 0,
) {
  const sent: SentEmail[] = [];
  const reported: unknown[] = [];
  const created: string[] = [];
  const createFailures = new Map<string, unknown>();
  const stripeCustomers = new Map<string, string>();
  const customerSearches: string[] = [];
  const linkedCustomers: string[] = [];
  const archivedPrices: string[] = [];
  const dispatched: MembersImportJob[] = [];
  const spooled = new Map<string, MemberImportRow[]>();
  const removedKeys: string[] = [];
  const spans: Array<{ name: string; outcome: string }> = [];
  let spoolWrites = 0;
  let spoolRemoved = false;
  // The importer reads knex once, at construction, so a test cannot swap it afterwards.
  let rollback: () => Promise<void> = async () => {};
  let removalFailure: Error | undefined;
  let dispatchFailure: Error | undefined;

  const deps = {
    knex: {
      transaction: async () => ({ commit: async () => {}, rollback: () => rollback() }),
    } as unknown as Knex,
    readRows: async () => rows,
    spool: {
      write: async (spooledRows: MemberImportRow[]) => {
        spoolWrites += 1;
        const key = `members-import-${spoolWrites}.json`;
        spooled.set(key, spooledRows);
        return key;
      },
      read: async (key: string): Promise<MemberImportRow[] | null> => spooled.get(key) ?? null,
      remove: async (key: string) => {
        spoolRemoved = true;
        removedKeys.push(key);
        if (removalFailure) {
          throw removalFailure;
        }
        spooled.delete(key);
      },
    },
    members: {
      get: async () => null,
      create: async (values: { email?: string; name?: string; note?: string }) => {
        const failure = createFailures.get(values.email ?? '');
        if (failure) {
          throw failure;
        }
        created.push(values.email ?? '');
        return member(values);
      },
      update: async (values: { name?: string; note?: string }) => member(values),
      getCustomerIdByEmail: async (email: string) => {
        customerSearches.push(email);
        return stripeCustomers.get(email);
      },
      linkStripeCustomer: async (link: { customer_id: string }) => {
        linkedCustomers.push(link.customer_id);
      },
      findOrCreateLabel: async (name: string) => ({ name, slug: 'import-2026-01-01' }),
    },
    tiers: {
      getDefault: async () => ({ id: 'tier_default' }),
      getByName: async () => ({ id: 'tier_named' }),
    },
    stripe: {
      forceStripeSubscriptionToProduct: async () => ({
        isNewStripePrice: true,
        stripePriceId: 'price_1',
      }),
      archivePrice: async (id: string) => {
        archivedPrices.push(id);
      },
    },
    gifts: {
      reassignRedeemer: async () => {},
    },
    metafields: {
      activeFields: async () => [],
      planWrite: async () => [],
      applyWrite: async () => {},
    },
    email: {
      send: async (payload: SentEmail) => {
        sent.push(payload);
      },
      getDefaultRecipient: async () => 'owner@example.com',
      links: {
        siteUrl: () => new URL('http://localhost/'),
        membersUrl: (labelSlug?: string) => {
          const url = new URL('http://localhost/ghost/members');
          if (labelSlug) {
            url.searchParams.set('label', labelSlug);
          }
          return url;
        },
      },
    },
    report: (error: unknown) => {
      reported.push(error);
    },
    dispatchJob: async (job: MembersImportJob) => {
      if (dispatchFailure) {
        throw dispatchFailure;
      }
      dispatched.push(job);
    },
    getTimezone: () => 'Etc/UTC',
    getInlineThreshold: () => inlineThreshold,
    tracking: importExportTracking(
      createTracer({
        transport: {
          metric: async (_name: string, span: { event: { name: string; outcome: string } }) => {
            spans.push(span.event);
            return null;
          },
        },
        logging: { error() {} },
      }),
    ),
  };

  const importer = new MembersCSVImporter(deps);
  const noopVerification = { testImportThreshold: async () => {} };

  const defer = () =>
    importer.importCSV(
      {
        filePath: 'members.csv',
        extraLabels: [{ name: 'VIP' }],
        requestUserEmail: 'importer@example.com',
      },
      noopVerification,
    );

  // What the jobs service hands the handler: a new job built from the dispatched one's JSON.
  const revive = (job: MembersImportJob) => new MembersImportJob(JSON.parse(JSON.stringify(job)));

  // The job is handled directly rather than through the jobs service.
  const run = async (verification = noopVerification) => {
    await importer.importCSV(
      { filePath: 'members.csv', requestUserEmail: 'importer@example.com' },
      verification,
    );
    assert.equal(dispatched.length, 1, 'expected the import to be deferred to a background job');
    await importer.handle(revive(dispatched[0]), verification);
  };

  return {
    deps,
    importer,
    defer,
    revive,
    run,
    dispatched,
    removedKeys,
    spans,
    noopVerification,
    sent,
    reported,
    created,
    customerSearches,
    linkedCustomers,
    archivedPrices,
    onlyEmail: () => {
      assert.equal(sent.length, 1, 'expected the publisher to be told exactly once');
      return sent[0];
    },
    // Exactly one, and the error itself: what is reported matters as much as that
    // something was.
    onlyReport: () => {
      assert.equal(reported.length, 1, `expected exactly one report, got ${reported.length}`);
      return reported[0] as Error;
    },
    spoolRemoved: () => spoolRemoved,
    failRollbackWith: (error: Error) => {
      rollback = async () => {
        throw error;
      };
    },
    failDispatchWith: (error: Error) => {
      dispatchFailure = error;
    },
    failSpoolRemovalWith: (error: Error) => {
      removalFailure = error;
    },
    failCreateFor: (email: string, error: unknown) => {
      createFailures.set(email, error);
    },
    addStripeCustomer: (email: string, customerId: string) => {
      stripeCustomers.set(email, customerId);
    },
  };
}

// Carries enough Stripe and tier data to make the import create a price it must archive.
const rowNeedingPriceCleanup = (email: string): MemberImportRow => ({
  ...row(email),
  stripe_customer_id: 'cus_1',
  import_tier: 'Gold',
});

describe('members import error handling', function () {
  describe('a row that fails', function () {
    it('collects a row the publisher can fix and imports the rest', async function () {
      const h = harness();
      h.failCreateFor('first@example.com', expectedFailure());

      await h.run();

      assert.deepEqual(h.created, ['second@example.com']);
      const email = h.onlyEmail();
      assert.equal(email.subject, COMPLETED);
      assert.ok(email.html.includes(email.subject));
      assert.match(email.attachments[0].content, /first@example.com/);
      assert.match(email.attachments[0].content, /Member already exists/);
    });

    it('never reports a failed row to anyone but the publisher', async function () {
      const h = harness();
      h.failCreateFor(
        'first@example.com',
        new TypeError("Cannot read properties of undefined (reading 'id')"),
      );
      h.failCreateFor(
        'second@example.com',
        new errors.DataImportError({ message: 'Member already exists' }),
      );

      await h.run();

      // A row that failed is a row that failed. Whose fault it was decides nothing, so
      // nothing inspects the error -- which is also why a row's values, which a driver
      // inlines into its message, cannot reach a log or an error tracker from here.
      assert.deepEqual(h.reported, []);
      const attached = h.onlyEmail().attachments[0].content;
      assert.match(attached, /first@example.com/);
      assert.match(attached, /second@example.com/);
    });

    it('rewrites a raw Stripe rejection into something readable', async function () {
      const h = harness();
      h.deps.members.create = async () => {
        throw new errors.DataImportError({ message: 'No such customer: cus_missing' });
      };

      await h.run();

      const email = h.onlyEmail();
      assert.equal(email.subject, UNSUCCESSFUL);
      assert.match(email.attachments[0].content, /Could not find Stripe customer/);
      assert.deepEqual(h.reported, []);
    });

    // The one row failure whose fault is known: the values were validated before the
    // transaction opened, so nothing left in them can be what threw here.
    it('keeps a fault of its own out of the error file and sends it to operators', async function () {
      const h = harness([row('first@example.com')]);
      const fault = new Error('ER_LOCK_WAIT_TIMEOUT: update `members_metafield_values` set ...');
      h.deps.metafields.applyWrite = async () => {
        throw fault;
      };

      await h.run();

      assert.equal(h.onlyReport(), fault);
      const attached = h.onlyEmail().attachments[0].content;
      assert.match(attached, /Failed to save the custom field values for this member/);
      assert.doesNotMatch(attached, /ER_LOCK_WAIT_TIMEOUT|members_metafield_values/);
    });

    it('reports an import where every row failed as unsuccessful', async function () {
      const h = harness();
      h.deps.members.create = async () => {
        throw expectedFailure();
      };

      await h.run();

      const email = h.onlyEmail();
      assert.equal(email.subject, UNSUCCESSFUL);
      assert.match(email.attachments[0].content, /Member already exists/);
    });
  });

  describe('a run that fails before writing anything', function () {
    it('writes nothing and tells the publisher the import did not run', async function () {
      const h = harness();
      h.deps.tiers.getDefault = async () => {
        throw new Error('Database is gone');
      };

      await h.run();

      assert.deepEqual(h.created, []);
      assert.equal(h.onlyEmail().subject, COULD_NOT_COMPLETE);
      assert.match(h.onlyReport().message, /Database is gone/);
    });

    it('attaches no error report to an import that never ran', async function () {
      const h = harness();
      h.deps.tiers.getDefault = async () => {
        throw new Error('Database is gone');
      };

      await h.run();

      const email = h.onlyEmail();
      assert.deepEqual(email.attachments, []);
      assert.match(email.html, /nothing wrong with your file/);
      assert.ok(email.html.includes(email.subject));
    });

    it('treats an unresolvable custom field set the same way', async function () {
      const h = harness();
      h.deps.metafields.activeFields = async () => {
        throw new Error('Custom fields unavailable');
      };

      await h.run();

      assert.deepEqual(h.created, []);
      assert.equal(h.onlyEmail().subject, COULD_NOT_COMPLETE);
    });

    it('treats an import label that cannot be created the same way', async function () {
      const h = harness();
      h.deps.members.findOrCreateLabel = async () => {
        throw new Error('Labels table is locked');
      };

      await h.run();

      assert.deepEqual(h.created, []);
      assert.equal(h.onlyEmail().subject, COULD_NOT_COMPLETE);
    });

    it('tells the publisher when the spooled rows cannot be read back', async function () {
      const h = harness();
      h.deps.spool.read = async (): Promise<MemberImportRow[]> => {
        throw new Error('ENOENT: no such file or directory');
      };

      await h.run();

      assert.deepEqual(h.created, []);
      assert.equal(h.onlyEmail().subject, COULD_NOT_COMPLETE);
      assert.match(h.onlyReport().message, /ENOENT/);
    });
  });

  describe('a run whose rollback fails', function () {
    it('reports a run of failed rollbacks once rather than once each', async function () {
      const h = harness([row('a@example.com'), row('b@example.com'), row('c@example.com')]);
      h.failRollbackWith(new Error('Connection lost'));
      h.deps.members.create = async () => {
        throw expectedFailure();
      };

      await h.run();

      // One report for the run, carrying how far it spread, with the rejection that
      // caused it still reachable on the stack.
      const reported = h.onlyReport();
      assert.match(reported.message, /Failed to roll back 3 of 3 member rows/);
      assert.match(reported.stack ?? '', /Connection lost/);
    });

    it('does not report an import that wrote members as one that never ran', async function () {
      const h = harness([
        row('first@example.com'),
        row('second@example.com'),
        row('third@example.com'),
      ]);
      h.failRollbackWith(new Error('Connection lost'));
      h.failCreateFor('second@example.com', expectedFailure());

      await h.run();

      assert.deepEqual(h.created, ['first@example.com', 'third@example.com']);
      assert.equal(h.onlyEmail().subject, COMPLETED);
      assert.match(h.onlyReport().message, /Failed to roll back 1 of 3 member rows/);
    });
  });

  describe('a run that fails after writing everything', function () {
    it('keeps a completed import completed when Stripe price cleanup fails', async function () {
      const h = harness([rowNeedingPriceCleanup('first@example.com')]);
      h.deps.stripe.archivePrice = async () => {
        throw new Error('Stripe is unreachable');
      };

      await h.run();

      assert.deepEqual(h.created, ['first@example.com']);
      const email = h.onlyEmail();
      assert.equal(email.subject, COMPLETED);
      assert.match(email.html, /import-2026-01-01/);
      const cleanup = h.onlyReport();
      // How many were left behind is the part worth alerting on, and the rejection
      // that caused it still has to reach whoever reads the alert. Ghost's errors
      // fold a cause in rather than exposing it, so the stack is where it survives.
      assert.match(cleanup.message, /Failed to archive 1 of 1/);
      assert.match(cleanup.stack ?? '', /Stripe is unreachable/);
    });
  });

  describe('a failure that cannot be delivered', function () {
    it('reports a completion email that cannot be sent', async function () {
      const h = harness();
      h.deps.email.send = async () => {
        throw new Error('SMTP is down');
      };

      await h.run();

      assert.match(h.onlyReport().message, /SMTP is down/);
    });

    it('reports a failing verification trigger without losing the email', async function () {
      const h = harness();

      await h.run({
        testImportThreshold: async () => {
          throw new Error('Verification trigger failed');
        },
      });

      assert.equal(h.onlyEmail().subject, COMPLETED);
      assert.match(h.onlyReport().message, /Verification trigger failed/);
    });
  });

  describe('whatever else fails', function () {
    it('always removes the spooled rows', async function () {
      const h = harness();
      h.deps.tiers.getDefault = async () => {
        throw new Error('Database is gone');
      };

      await h.run();

      assert.equal(h.spoolRemoved(), true);
    });

    it('reports rows left on disk without silencing the publisher', async function () {
      const h = harness();
      h.failSpoolRemovalWith(new Error('EACCES: permission denied'));

      await h.run();

      assert.equal(h.onlyEmail().subject, COMPLETED);
      assert.match(h.onlyReport().message, /EACCES/);
    });

    it('survives a spool that throws before it returns a promise', async function () {
      const h = harness();
      // Synchronous, so .catch() on the returned promise would never see it.
      h.deps.spool.remove = (() => {
        throw new Error('EACCES: permission denied');
      }) as unknown as (key: string) => Promise<void>;

      await h.run();

      assert.equal(h.onlyEmail().subject, COMPLETED);
      assert.match(h.onlyReport().message, /EACCES/);
    });

    it('survives a spool read that throws before it returns a promise', async function () {
      const h = harness();
      // Synchronous, so .then() on the returned promise would never see it.
      h.deps.spool.read = (() => {
        throw new Error('EACCES: permission denied');
      }) as unknown as (key: string) => Promise<MemberImportRow[] | null>;

      await h.run();

      assert.equal(h.onlyEmail().subject, COULD_NOT_COMPLETE);
      assert.match(h.onlyReport().message, /EACCES/);
    });

    it('never rejects the queued job', async function () {
      const h = harness();
      h.deps.tiers.getDefault = async () => {
        throw new Error('Database is gone');
      };
      h.deps.email.send = async () => {
        throw new Error('SMTP is down');
      };

      await assert.doesNotReject(() =>
        h.run({
          testImportThreshold: async () => {
            throw new Error('Verification trigger failed');
          },
        }),
      );
    });
  });

  describe('a job that runs again', function () {
    it('does not tell the publisher a second time once the first run finished', async function () {
      const h = harness();
      await h.run();

      await h.importer.handle(h.revive(h.dispatched[0]), h.noopVerification);

      assert.deepEqual(
        h.sent.map(({ subject }) => subject),
        [COMPLETED],
      );
    });

    it('does not record a run once the first run finished', async function () {
      const h = harness();
      await h.run();

      await h.importer.handle(h.revive(h.dispatched[0]), h.noopVerification);

      assert.deepEqual(
        h.spans.filter(({ name }) => name === 'members.import.run').map(({ outcome }) => outcome),
        ['success'],
      );
    });

    it('tells the publisher when the first run stopped while sending the email', async function () {
      const h = harness();
      let stopped = false;
      let reachedEmail: () => void = () => {};
      const emailReached = new Promise<void>((resolve) => {
        reachedEmail = resolve;
      });
      const send = h.deps.email.send;
      // The first send never settles, as when the process stops part way through it.
      h.deps.email.send = async (payload: SentEmail) => {
        if (!stopped) {
          stopped = true;
          reachedEmail();
          return new Promise<void>(() => {});
        }
        return send(payload);
      };
      await h.defer();
      void h.importer.handle(h.revive(h.dispatched[0]), h.noopVerification);
      await emailReached;

      await h.importer.handle(h.revive(h.dispatched[0]), h.noopVerification);

      assert.equal(h.onlyEmail().subject, COMPLETED);
    });
  });

  describe('handing a deferred import to the jobs service', function () {
    it('dispatches a members-import job carrying only plain request-time values', async function () {
      const h = harness();

      const outcome = await h.defer();

      assert.deepEqual(outcome, { deferred: true, originalImportSize: 2 });
      assert.equal(h.dispatched.length, 1);
      const [job] = h.dispatched;
      assert.equal((job.constructor as typeof MembersImportJob).type, 'members-import');
      const { labelName, ...rest } = JSON.parse(JSON.stringify(job));
      assert.deepEqual(rest, {
        spoolKey: 'members-import-1.json',
        extraLabels: [{ name: 'VIP' }],
        emailRecipient: 'importer@example.com',
      });
      assert.match(labelName, /^Import \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      assert.deepEqual(h.created, [], 'nothing is imported until the job runs');
      assert.deepEqual(h.sent, []);
    });

    it('removes the spooled rows and rethrows when the job cannot be dispatched', async function () {
      const h = harness();
      const refusal = new Error(
        'Cannot enqueue job "members-import" before the jobs backend is started.',
      );
      h.failDispatchWith(refusal);

      await assert.rejects(
        () => h.defer(),
        (error) => error === refusal,
      );

      assert.deepEqual(h.removedKeys, ['members-import-1.json']);
      assert.deepEqual(h.sent, []);
    });

    it('runs a job this process did not dispatch', async function () {
      const h = harness();
      await h.defer();
      const job = h.revive(h.dispatched[0]);
      const elsewhere = harness();
      // The rows as the other process's store holds them, under the key the job carries.
      const key = await elsewhere.deps.spool.write([
        row('first@example.com'),
        row('second@example.com'),
      ]);
      assert.equal(key, job.spoolKey);

      await elsewhere.importer.handle(job, elsewhere.noopVerification);

      assert.deepEqual(elsewhere.created, ['first@example.com', 'second@example.com']);
      assert.equal(elsewhere.onlyEmail().subject, COMPLETED);
      assert.deepEqual(elsewhere.removedKeys, [job.spoolKey]);
    });
  });

  describe('an import with no request waiting on it', function () {
    const runInline = (h: ReturnType<typeof harness>) =>
      h.importer.importInline(
        { filePath: 'members.csv', requestUserEmail: null },
        { testImportThreshold: async () => {} },
      );

    it('returns the rows that failed rather than raising', async function () {
      const h = harness();
      h.deps.members.create = async () => {
        throw new TypeError("Cannot read properties of undefined (reading 'id')");
      };

      // The site import runs every one of its importers inside a single transaction
      // with no catch between them, so raising here takes the posts, tags and users
      // imported alongside the members down with it.
      const result = await runInline(h);

      assert.equal(result.imported, 0);
      assert.equal(result.errors.length, 2);
    });

    it('reports what landed when the run completed', async function () {
      const h = harness();

      const result = await runInline(h);

      assert.equal(result.imported, 2);
      assert.deepEqual(result.errors, []);
    });
  });

  describe('an import that runs while the request is open', function () {
    it('surfaces a setup failure to the caller instead of swallowing it', async function () {
      const h = harness(undefined, 100);
      h.deps.tiers.getDefault = async () => {
        throw new Error('Database is gone');
      };

      await assert.rejects(
        () =>
          h.importer.importCSV(
            { filePath: 'members.csv', requestUserEmail: 'importer@example.com' },
            { testImportThreshold: async () => {} },
          ),
        /Database is gone/,
      );
      assert.equal(h.sent.length, 0);
    });

    it('answers with what landed when only the check after it failed', async function () {
      const h = harness(undefined, 100);

      // The members are already written by the time the threshold is tested, so a
      // failure there must not answer the request as though the import had not run.
      const outcome = await h.importer.importCSV(
        { filePath: 'members.csv', requestUserEmail: 'importer@example.com' },
        {
          testImportThreshold: async () => {
            throw new Error('Verification trigger failed');
          },
        },
      );

      assert.equal(outcome.deferred, false);
      assert.equal(outcome.deferred === false && outcome.result.imported, 2);
      assert.match(h.onlyReport().message, /Verification trigger failed/);
    });

    it('still answers with the failed rows when the publisher can fix them', async function () {
      const h = harness(undefined, 100);
      h.deps.members.create = async () => {
        throw expectedFailure();
      };

      const outcome = await h.importer.importCSV(
        { filePath: 'members.csv', requestUserEmail: 'importer@example.com' },
        { testImportThreshold: async () => {} },
      );

      assert.equal(outcome.deferred, false);
      assert.equal(outcome.deferred === false && outcome.result.errors.length, 2);
    });
  });
});

// The em space passes the email check, but sending trims it.
describe('members import of a padded email with its Stripe customer found by email', function () {
  const email = 'member@example.com';
  const paddedEmail = `\u2003${email}`;
  const paddedRow = (): MemberImportRow => ({ ...row(paddedEmail), stripe_customer_id: 'auto' });

  it('links the customer with the trimmed email', async function () {
    const h = harness([paddedRow()]);
    h.addStripeCustomer(email, 'cus_trimmed');
    h.addStripeCustomer(paddedEmail, 'cus_padded');

    await h.run();

    assert.deepEqual(h.created, [email]);
    assert.deepEqual(h.customerSearches, [email]);
    assert.deepEqual(h.linkedCustomers, ['cus_trimmed']);
  });

  // A customer created before emails were trimmed.
  it('links the customer with the padded email when the trimmed email has none', async function () {
    const h = harness([paddedRow()]);
    h.addStripeCustomer(paddedEmail, 'cus_padded');

    await h.run();

    assert.deepEqual(h.created, [email]);
    assert.deepEqual(h.customerSearches, [email, paddedEmail]);
    assert.deepEqual(h.linkedCustomers, ['cus_padded']);
  });

  it('links no customer when neither email has one', async function () {
    const h = harness([paddedRow()]);

    await h.run();

    assert.deepEqual(h.created, [email]);
    assert.deepEqual(h.customerSearches, [email, paddedEmail]);
    assert.deepEqual(h.linkedCustomers, []);
  });

  it('searches once for an email without padding', async function () {
    const h = harness([{ ...row(email), stripe_customer_id: 'auto' }]);

    await h.run();

    assert.deepEqual(h.customerSearches, [email]);
  });
});
