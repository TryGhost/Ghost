import type { Frame } from '@tryghost/api-framework';
import type { InstallationSummary } from '../../../../../services/app-installations';

// module.exports (not export): the API framework loads serializers via require().
module.exports = {
  browse(summaries: InstallationSummary[], _apiConfig: unknown, frame: Frame): void {
    frame.response = { installations: summaries };
  },
};
