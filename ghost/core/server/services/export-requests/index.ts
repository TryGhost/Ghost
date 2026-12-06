import { defineService } from '../../../support/define-service';
import type { SiteDependencies } from '../../../site-dependencies';
import { ExportRequestsService } from './export-requests-service';

export default defineService(
  'Export Requests',
  ({ logging }: Pick<SiteDependencies, 'logging'>) => {
    const config = require('../../../shared/config');
    const request = require('@tryghost/request');

    return new ExportRequestsService({ config, logging, request });
  },
);
