import assert from 'node:assert/strict';
import type { SuppressionReason } from '../../../core/server/lib/email-providers/suppressions';
import { ADA } from './fixtures';
import type { ContractTestContext, ProviderHarness } from './index';

const REASONS: ReadonlyArray<SuppressionReason> = ['bounce', 'complaint', 'unsubscribe'];

const removableReason = (harness: ProviderHarness): SuppressionReason => {
  const [reason] = harness.provider.capabilities.removableSuppressions;
  assert.ok(reason, 'every provider can remove some suppression');
  return reason;
};

export function describeSuppressionTests({ describe, it, withHarness }: ContractTestContext): void {
  describe('suppressions', function () {
    for (const reason of REASONS) {
      it(
        `removes a ${reason} suppression only if its capabilities say it can`,
        withHarness(async (harness) => {
          const removable = harness.provider.capabilities.removableSuppressions.has(reason);

          assert.equal(
            await harness.provider.suppressions.remove(ADA.email, reason),
            removable ? 'removed' : 'not-permitted',
          );
        }),
      );
    }

    it(
      'reports a failed removal request without throwing',
      withHarness(async (harness) => {
        harness.failNextSuppressionRequest();

        assert.equal(
          await harness.provider.suppressions.remove(ADA.email, removableReason(harness)),
          'failed',
        );
      }),
    );

    it(
      'reports a removal while unconfigured as failed',
      withHarness(
        async (harness) => {
          assert.equal(
            await harness.provider.suppressions.remove(ADA.email, removableReason(harness)),
            'failed',
          );
        },
        { configured: false },
      ),
    );
  });
}
