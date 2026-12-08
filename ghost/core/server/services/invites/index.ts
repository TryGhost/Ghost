import { lastPeriodStart } from '@tryghost/limit-service';
import config from '../../../shared/config';
import { defineService } from '#support/service';
import type { SiteDependencies } from '../../../site-dependencies';
import { Invites } from './invites';
import InvitationLimiter from './invitation-limiter';

export default defineService(
  'Invites',
  ({ limits, logging }: Pick<SiteDependencies, 'limits' | 'logging'>) => {
    const settingsCache = require('../../../shared/settings-cache');
    const settingsHelpers = require('../settings-helpers');
    const mailService = require('../../lib/mail');
    const urlUtils = require('../../../shared/url-utils').default;
    const models = require('../../models');

    return new Invites({
      settingsCache,
      settingsHelpers,
      mailService,
      urlUtils,
      models,
      logging,
      invitationLimiter: new InvitationLimiter({
        transaction: (callback) => models.Base.transaction(callback),
        limitService: limits,
        Settings: models.Settings,
        getPeriodStart: () =>
          config.get('hostSettings:limits:inviteEmails:maxPeriodic') !== undefined
            ? lastPeriodStart(config.get('hostSettings:subscription:start'), 'month')
            : null,
      }),
    });
  },
);
