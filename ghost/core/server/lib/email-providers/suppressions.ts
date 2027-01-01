export type SuppressionReason = 'bounce' | 'complaint' | 'unsubscribe';

/**
 * `not-permitted`: the provider keeps this suppression, so the address stays blocked there.
 * `failed`: the request failed, so the suppression may still be in place.
 */
export type SuppressionRemoval = 'removed' | 'not-permitted' | 'failed';

/** The provider's suppression list. Ghost's own `suppressions` table stays the source of truth */
export type SuppressionGateway = {
  /**
   * Removes the address's suppression for this reason. Never throws for a provider-side failure.
   * A reason missing from `capabilities.removableSuppressions` is `not-permitted`.
   */
  remove(email: string, reason: SuppressionReason): Promise<SuppressionRemoval>;
};
