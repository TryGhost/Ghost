import PostScheduling from './post-scheduling';
import internalKeys from '../internal-keys';
import { getAdapterManager } from '../../../legacy-registry/adapter-manager';
import { withErrorCapture } from '../../adapters/scheduling/error-capture';

// CJS modules without TS declarations — typed loosely at the boundary.
const urlUtils = require('../../../shared/url-utils').default;

export default new PostScheduling({
  apiUrl: urlUtils.urlFor('api', { type: 'admin' }, true),
  adapter: withErrorCapture(getAdapterManager().getAdapter('scheduling')),
  internalKeys: internalKeys.service,
});
