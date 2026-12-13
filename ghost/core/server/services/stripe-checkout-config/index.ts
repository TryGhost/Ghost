import errors from '@tryghost/errors';
import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import urlUtils from '../../../shared/url-utils';
import * as metafields from '../members-metafields';
import { ActionLog } from '../../lib/action-log/action-log';
import { recordStripeCheckoutConfigChanges } from '../../lib/action-log/stripe-checkout-config';
import { CheckoutBrandingService } from './branding-service';
import { CheckoutService } from './checkout-service';
import { CheckoutPreviewService, type PreviewableTier } from './preview-service';
import { StripeCheckoutConfigService } from './service';

export type { CheckoutBrandingService } from './branding-service';
export type { CheckoutService } from './checkout-service';
export type { CheckoutPreviewService } from './preview-service';
export type { StripeCheckoutConfigService } from './service';
export type {
  CheckoutAsks,
  CheckoutDefinition,
  StripeCheckoutBranding,
  StripeCheckoutConfig,
  StripeCheckoutDesign,
} from './models';

/** The Stripe Checkout services, built together once the database and custom fields are ready. */
export interface StripeCheckoutServices {
  /** Reads and saves the site-wide config. */
  config: StripeCheckoutConfigService;
  /** Decides the checkout each payment opens from the config. */
  checkouts: CheckoutService;
  /** Opens real Stripe Checkout pages for settings not saved yet. */
  previews: CheckoutPreviewService<PreviewableTier>;
  /** Reads the branding set in the Stripe dashboard. */
  branding: CheckoutBrandingService;
}

// Constructed by init() at boot, not at import: knex is only available once the DB has
// connected.
export default defineService(
  'Stripe Checkout Config',
  ({ logging }: Pick<SiteDependencies, 'logging'>): StripeCheckoutServices => {
    const { knex } = require('../../data/db');

    // Boot sets up the custom fields services first, as shipping saves into custom fields.
    if (!metafields.bindings || !metafields.fields) {
      throw new errors.IncorrectUsageError({
        message: 'The custom fields services must be set up before the Stripe Checkout config.',
      });
    }
    const tiersRoot: typeof import('../tiers') = require('../tiers');

    const config = new StripeCheckoutConfigService({
      knex,
      // Each save is logged as a staff action inside the command that made it.
      onStripeCheckoutConfigUpdated: recordStripeCheckoutConfigChanges(new ActionLog()),
      bindings: metafields.bindings,
      fields: metafields.fields,
      // Looked up on each use: tiers are set up later in boot, and throw if they aren't.
      requirements: () => tiersRoot.default.service.requirements,
      logging,
    });
    const checkouts = new CheckoutService({ config, logging });

    return {
      config,
      checkouts,
      // Looked up on each use: Stripe, tiers and members are set up later in boot.
      previews: new CheckoutPreviewService({
        stripeConnected: () => require('../stripe').api.configured,
        readTier: (id) => tiersRoot.default.service.api.read(id),
        checkouts,
        createPreviewLink: (params) =>
          require('../members').api.paymentsService.getPreviewLink(params),
        siteUrl: () => urlUtils.urlFor('home', true),
      }),
      branding: new CheckoutBrandingService({
        stripeConnected: () => require('../stripe').api.configured,
        readBranding: () => require('../stripe').api.getCheckoutBranding(),
        logging,
      }),
    };
  },
);
