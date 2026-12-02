import { defineService } from '../../../support/define-service';
import { ExportRequestsService } from './export-requests-service';

type Dependencies = Pick<ConstructorParameters<typeof ExportRequestsService>[0], 'logging'>;

export default defineService('Export Requests', ({ logging }: Dependencies) => {
  const config = require('../../../shared/config');
  const request = require('@tryghost/request');

  return new ExportRequestsService({ config, logging, request });
});
