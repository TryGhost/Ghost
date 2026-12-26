const errors = require('@tryghost/errors');
const tpl = require('@tryghost/tpl');
const { actorFrom, readFrameIdentity } = require('../../../lib/actor');

const messages = {
  missingContext: 'missing context',
};

/**
 * @param {import('bookshelf')} Bookshelf
 */
module.exports = function (Bookshelf, pluginOptions) {
  Bookshelf.Model = Bookshelf.Model.extend({
    getActor(options) {
      return actorFrom(readFrameIdentity(options?.context));
    },

    // Get the user from the options object
    contextUser: async function contextUser(options) {
      options = options || {};
      options.context = options.context || {};

      if (options.context.user) {
        return options.context.user;
      } else if (options.context.integration) {
        return pluginOptions.resolveIntegrationUserId({
          transacting: options.transacting,
          context: options.context,
        });
      } else if (options.context.internal) {
        return pluginOptions.resolveInternalUserId({
          transacting: options.transacting,
          context: options.context,
        });
      } else if (this.get('id')) {
        return this.get('id');
      } else {
        throw new errors.NotFoundError({
          message: tpl(messages.missingContext),
          level: 'critical',
        });
      }
    },
  });
};
