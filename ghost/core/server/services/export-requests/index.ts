import { defineService } from '../../../support/define-service';
import type { FoundationDependencies } from '../../../support/define-service';
import { ExportRequestsService } from './export-requests-service';

export default defineService('Export Requests', ({ logging }: FoundationDependencies) => {
  const config = require('../../../shared/config');
  const request = require('@tryghost/request');

  return new ExportRequestsService({ config, logging, request });
});
