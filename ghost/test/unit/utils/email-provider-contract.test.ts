import assert from 'node:assert/strict';

import {
  runEmailProviderContractTests,
  type ContractTestFramework,
} from '../../utils/email-provider-contract';
import {
  FakeEmailProvider,
  type FakeEmailProviderDefect,
  type FakeEmailProviderOptions,
} from '../../utils/email-provider-contract/fake-email-provider';

const harnessFactory =
  (options: Partial<FakeEmailProviderOptions>) =>
  ({ configured }: { configured: boolean }) =>
    new FakeEmailProvider({ ...options, configured }).harness();

describe('email provider contract suite', function () {
  describe('with a provider that sends a batch in one request', function () {
    runEmailProviderContractTests(harnessFactory({ requests: 'one-per-batch' }), { describe, it });
  });

  describe('with a provider that sends a request per recipient', function () {
    runEmailProviderContractTests(
      harnessFactory({
        requests: 'one-per-recipient',
        scheduledDelivery: false,
        removableSuppressions: new Set(['bounce']),
      }),
      { describe, it },
    );
  });

  describe('catches a provider that breaks the contract', function () {
    /** Runs the suite without vitest and returns the names of the tests that failed */
    const failingContractTests = async (
      defect: FakeEmailProviderDefect,
      requests: FakeEmailProviderOptions['requests'],
    ) => {
      const tests: { name: string; fn: () => Promise<void> }[] = [];
      const path: string[] = [];
      const framework: ContractTestFramework = {
        describe: (name, fn) => {
          path.push(name);
          fn();
          path.pop();
        },
        it: (name, fn) => {
          tests.push({ name: [...path, name].join(' > '), fn });
        },
      };
      runEmailProviderContractTests(harnessFactory({ requests, defect }), framework);

      const failed: string[] = [];
      for (const test of tests) {
        try {
          await test.fn();
        } catch {
          failed.push(test.name);
        }
      }
      return { failed, total: tests.length };
    };

    const cases: {
      defect: Exclude<FakeEmailProviderDefect, null>;
      requests: FakeEmailProviderOptions['requests'];
      caughtBy: string;
    }[] = [
      {
        defect: 'escapes-html-twice',
        requests: 'one-per-batch',
        caughtBy: 'sendBatch > escapes untrusted values exactly once in HTML',
      },
      {
        defect: 'leaves-html-unescaped',
        requests: 'one-per-batch',
        caughtBy: 'sendMessages > escapes untrusted values exactly once in HTML',
      },
      {
        defect: 'drops-list-unsubscribe',
        requests: 'one-per-batch',
        caughtBy:
          'sendBatch > delivers one message per recipient with their own values and List-Unsubscribe URL',
      },
      {
        defect: 'throws-after-partial-send',
        requests: 'one-per-recipient',
        caughtBy: 'sendMessages > reports a transient failure after 1 successful requests',
      },
      {
        defect: 'skips-events-after-safe-cursor',
        requests: 'one-per-batch',
        caughtBy: 'events > misses nothing when a fetch that stopped at maxEvents',
      },
    ];

    it('passes every test with no defect', async function () {
      for (const requests of ['one-per-batch', 'one-per-recipient'] as const) {
        const { failed, total } = await failingContractTests(null, requests);
        assert.deepEqual(failed, []);
        assert.ok(total > 30);
      }
    });

    for (const { defect, requests, caughtBy } of cases) {
      it(`fails a provider that ${defect.replaceAll('-', ' ')}`, async function () {
        const { failed } = await failingContractTests(defect, requests);

        assert.ok(
          failed.some((name) => name.includes(caughtBy)),
          `expected "${caughtBy}" to fail, but these failed: ${JSON.stringify(failed)}`,
        );
      });
    }
  });
});
