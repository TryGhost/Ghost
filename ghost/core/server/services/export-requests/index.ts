import { defineService } from '../../../support/define-service';
import { ExportRequestsService } from './export-requests-service';

export default defineService('Export Requests', () => {
  const config = require('../../../shared/config');
  const { getLogger } = require('#foundation/logging');
  const request = require('@tryghost/request');

  return new ExportRequestsService({ config, logging: getLogger(), request });
});
