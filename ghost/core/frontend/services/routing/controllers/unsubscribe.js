const debug = require('@tryghost/debug')('services:routing:controllers:unsubscribe');
const url = require('url');
const proxy = require('../../proxy');
const { settingsHelpers } = proxy;
const urlUtils = require('../../../../shared/url-utils').default;
const logging = require('@tryghost/logging');
const crypto = require('crypto');
const { timingSafeStringEqual } = require('#support/crypto');

const QUERY_PARAMS = ['uuid', 'key', 'newsletter', 'comments', 'updatesandannouncements'];

module.exports = async function unsubscribeController(req, res) {
  debug('unsubscribeController');

  // Resolved per-request so requiring this controller never triggers the
  // proxy's lazy members getter ahead of boot
  const { members } = proxy;

  const { query } = url.parse(req.url, true);

  if (!query || !query.uuid) {
    res.writeHead(400);
    return res.end('Email address not found.');
  }

  // A parameter repeated in the URL arrives as an array, which would otherwise unsubscribe
  // nobody or redirect with a joined value
  if (
    QUERY_PARAMS.some((param) => query[param] !== undefined && typeof query[param] !== 'string')
  ) {
    logging.warn('[List-Unsubscribe] Unsubscribe rejected due to a repeated query parameter');
    res.writeHead(400);
    return res.end('Invalid unsubscribe link.');
  }

  if (req.method === 'POST') {
    logging.info(
      '[List-Unsubscribe] Received POST unsubscribe for ' +
        query.uuid +
        ', newsletter: ' +
        (query.newsletter ?? 'null') +
        ', comments: ' +
        (query.comments ?? 'false') +
        ', updates & announcements: ' +
        (query.updatesandannouncements ?? 'false'),
    );

    // Do an actual unsubscribe
    try {
      if (!query.key) {
        logging.warn(
          '[List-Unsubscribe] Unsubscribe failed due to missing verification key for ' + query.uuid,
        );
        return res.status(400).end();
      }
      const membersKey = settingsHelpers.getMembersValidationKey();
      const memberHmac = crypto.createHmac('sha256', membersKey).update(query.uuid).digest('hex');
      if (!timingSafeStringEqual(memberHmac, query.key)) {
        logging.warn('[List-Unsubscribe] Unsubscribe failed due to invalid key for ' + query.uuid);
        return res.status(400).end();
      }

      const member = await members.api.members.get(
        { uuid: query.uuid },
        { withRelated: ['newsletters'] },
      );
      if (member) {
        if (query.comments) {
          // Unsubscribe from comments
          await members.api.members.update(
            {
              enable_comment_notifications: false,
            },
            {
              id: member.id,
            },
          );
        } else if (query.updatesandannouncements) {
          // Unsubscribe from updates & announcements (automation emails)
          await members.api.members.update(
            {
              enable_updates_and_announcements: false,
            },
            {
              id: member.id,
            },
          );
        } else {
          const filteredNewsletters = query.newsletter
            ? member
                .related('newsletters')
                .models.filter((n) => n.get('uuid') !== query.newsletter)
                .map((n) => ({ id: n.id }))
            : [];
          await members.api.members.update(
            {
              newsletters: filteredNewsletters,
            },
            {
              id: member.id,
            },
          );
        }
      }
    } catch (e) {
      logging.error({
        err: e,
        message: '[List-Unsubscribe] Failed POST unsubscribe for ' + query.uuid,
      });
      // This is a transient error (a member update failed), so we return a 5xx to indicate
      // to the caller that the request can be retried. A 4xx generally means the request
      // itself was wrong, and retrying isn't going to help.
      return res.status(500).end();
    }

    return res.status(201).end();
  }

  const redirectUrl = new URL(urlUtils.urlFor('home', true));
  redirectUrl.searchParams.append('uuid', query.uuid);
  if (query.newsletter) {
    redirectUrl.searchParams.append('newsletter', query.newsletter);
  }
  if (query.comments) {
    redirectUrl.searchParams.append('comments', query.comments);
  }
  if (query.updatesandannouncements) {
    redirectUrl.searchParams.append('updatesandannouncements', query.updatesandannouncements);
  }
  if (query.key) {
    redirectUrl.searchParams.append('key', query.key);
  }
  redirectUrl.searchParams.append('action', 'unsubscribe');

  return res.redirect(302, redirectUrl.href);
};
