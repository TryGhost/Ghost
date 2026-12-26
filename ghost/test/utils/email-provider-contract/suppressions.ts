import assert from 'node:assert/strict';
import type {
  SuppressionReason,
  SuppressionRemoval,
} from '../../../core/server/lib/email-providers/suppressions';
import { ADA } from './fixtures';
import type { ContractTestContext, ProviderHarness } from './index';

const REASONS: ReadonlyArray<SuppressionReason> = ['bounce', 'complaint', 'unsubscribe'];

/**
 * A reason the provider removes, and what a removal that can't reach the provider reports: failed,
 * or not-permitted from a provider that removes nothing
 */
const unreachableRemoval = (
  harness: ProviderHarness,
): { reason: SuppressionReason; expected: SuppressionRemoval } => {
  const [reason] = harness.provider.capabilities.removableSuppressions;
  return reason ? { reason, expected: 'failed' } : { reason: 'bounce', expected: 'not-permitted' };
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
        const { reason, expected } = unreachableRemoval(harness);

        assert.equal(await harness.provider.suppressions.remove(ADA.email, reason), expected);
      }),
    );

    it(
      'reports a removal while unconfigured as failed',
      withHarness(
        async (harness) => {
          const { reason, expected } = unreachableRemoval(harness);

          assert.equal(await harness.provider.suppressions.remove(ADA.email, reason), expected);
        },
        { configured: false },
      ),
    );
  });
}
