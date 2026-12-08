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
      logging: require('@tryghost/logging'),
    });
  },
  start: (service) => service.start(),
  stop: (service) => service.stop(),
});
