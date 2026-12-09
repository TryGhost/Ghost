import { defineService } from '#support/service';
import { CollaborationService } from './collaboration-service';
import type { CollaborationPosts, YjsLibraries } from './collaboration-service';

export default defineService('Collaboration', {
  create: () => {
    const labs = require('../../../shared/labs');
    const urlUtils = require('../../../shared/url-utils').default;
    const models = require('../../models');
    const { JSDOM } = require('jsdom');

    const posts: CollaborationPosts = {
      async find(id) {
        const post = await models.Post.findOne(
          { id, status: 'all', type: 'post' },
          { require: false },
        );
        if (!post) {
          return null;
        }
        return {
          id: post.id,
          status: post.get('status'),
          lexical: post.get('lexical'),
          updatedAt: post.get('updated_at'),
        };
      },
      // Through the model, so the body is rendered and revisions are made by the
      // model's own rules. `updated_at` in the data is what makes the model's
      // collision check apply: it refuses the save if the row has moved on.
      async save({ id, lexical, updatedAt, userId, saveRevision }) {
        const post = await models.Post.edit(
          { lexical, updated_at: updatedAt },
          {
            id,
            context: userId ? { user: userId } : { internal: true },
            save_revision: saveRevision,
          },
        );
        return { updatedAt: post.get('updated_at') };
      },
    };

    return new CollaborationService({
      // ES modules, loaded with require so that boot stays synchronous; see the file
      libraries: require('../../lib/yjs-libraries.mjs') as YjsLibraries,
      codec: require('@tryghost/kg-card-fields'),
      domWindow: new JSDOM().window,
      posts,
      // collaboration shares the main document, which holds card text only when card
      // fields are kept in it
      isEnabled: () => labs.isSet('editorCollaboration') && labs.isSet('editorCardFields'),
      getAdminOrigin: () => urlUtils.getAdminOrigin(),
      events: require('../../lib/common/events'),
      logging: require('@tryghost/logging'),
    });
  },
  start: (service) => service.start(),
  stop: (service) => service.stop(),
});
