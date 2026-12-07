const api = require('../../../../api').endpoints;
const auth = require('../../../../auth');
const apiMw = require('../../middleware');
const { declareRoutes } = require('./declared-routes');
const labs = require('../../../../../shared/labs');

// Better Auth loads only under its engine
function betterAuthAdminOrigin() {
  const { requireAdminOrigin } = require('../../../../auth/better-auth/session-controller');
  const urlUtils = require('../../../../../shared/url-utils').default;
  return requireAdminOrigin({
    getOriginOfRequest: auth.session.getOriginOfRequest,
    getAdminOrigin: () => urlUtils.getAdminOrigin(),
  });
}

const shared = require('../../../shared');

// Chosen once at load, as in auth/authenticate.ts
const isBetterAuth = auth.isBetterAuth;

/**
 * @returns {import('express').Router}
 */
module.exports = function apiRoutes() {
  return declarations().router;
};

/**
 * The routes as declared, without the router, so a list of them comes from the same source
 */
module.exports.declarations = () => declarations().declarations;

// Every route states what calling it requires. With no `permission` or `access`, the caller needs
// the permission its controller method asks for. Which principals' scopes allow a permission is
// said in auth/policy/method-scopes.ts, and route-access.md lists the outcome for every route
function declarations() {
  return declareRoutes((route) => {
    // ## Public
    route('GET /site', {
      handler: api.site.read,
      access: 'public',
      middleware: [
        shared.middleware.urlRedirects.adminSSLAndHostRedirect,
        shared.middleware.prettyUrls,
      ],
    });

    // ## Configuration
    route('GET /config', { handler: api.config.read, permission: 'config:read' });

    // ## Posts
    route('GET /posts', { handler: api.posts.browse });
    route('GET /posts/export', { handler: api.posts.exportCSV });

    route('POST /posts', { handler: api.posts.add });
    route('DELETE /posts', { handler: api.posts.bulkDestroy });
    route('PUT /posts/bulk', { handler: api.posts.bulkEdit });
    route('POST /posts/upload', {
      handler: api.posts.importCSV,
      middleware: [labs.enabledMiddleware('csvContentImporter')],
      upload: [apiMw.upload.single('postsfile'), apiMw.upload.validation({ type: 'posts' })],
    });
    route('GET /posts/:id', { handler: api.posts.read });
    route('GET /posts/slug/:slug', { handler: api.posts.read });
    route('PUT /posts/:id', { handler: api.posts.edit });
    route('DELETE /posts/:id', { handler: api.posts.destroy });
    route('POST /posts/:id/copy', { handler: api.posts.copy });

    route('GET /mentions', { handler: api.mentions.browse });

    // Comments - browseAll must come before :id routes
    route('GET /comments', { handler: api.comments.browseAll });
    route('GET /comments/:id', { handler: api.commentReplies.read });
    route('GET /comments/:id/replies', { handler: api.commentReplies.browse });
    route('GET /comments/:id/reports', { handler: api.commentReports.browse });
    route('GET /comments/:id/likes', { handler: api.commentLikes.browse });
    route('GET /comments/:id/dislikes', { handler: api.commentDislikes.browse });
    route('GET /comments/post/:post_id', { handler: api.comments.browse });
    route('POST /comments', { handler: api.comments.add });
    route('PUT /comments/:id', { handler: api.comments.edit });

    // ## Pages
    route('GET /pages', { handler: api.pages.browse });
    route('DELETE /pages', { handler: api.pages.bulkDestroy });
    route('PUT /pages/bulk', { handler: api.pages.bulkEdit });
    route('POST /pages', { handler: api.pages.add });
    route('GET /pages/:id', { handler: api.pages.read });
    route('GET /pages/slug/:slug', { handler: api.pages.read });
    route('PUT /pages/:id', { handler: api.pages.edit });
    route('DELETE /pages/:id', { handler: api.pages.destroy });
    route('POST /pages/:id/copy', { handler: api.pages.copy });

    // Gift links
    route('GET /posts/:id/gift_links', {
      handler: api.giftLinks.browse,
      permission: 'gift_link:manage',
    });
    route('PUT /posts/:id/gift_links', {
      handler: api.giftLinks.ensure,
      permission: 'gift_link:manage',
    });
    route('POST /posts/:id/gift_links', {
      handler: api.giftLinks.create,
      permission: 'gift_link:manage',
    });
    route('GET /pages/:id/gift_links', {
      handler: api.giftLinks.browse,
      permission: 'gift_link:manage',
    });
    route('PUT /pages/:id/gift_links', {
      handler: api.giftLinks.ensure,
      permission: 'gift_link:manage',
    });
    route('POST /pages/:id/gift_links', {
      handler: api.giftLinks.create,
      permission: 'gift_link:manage',
    });
    route('PUT /gift_links/remove_all', {
      handler: api.giftLinks.removeAll,
      permission: 'gift_link:remove_all',
    });

    // # Integrations

    route('GET /integrations', { handler: api.integrations.browse });
    route('GET /integrations/:id', { handler: api.integrations.read });
    route('POST /integrations', { handler: api.integrations.add });
    route('POST /integrations/:id/api_key/:keyid/refresh', { handler: api.integrations.edit });
    route('PUT /integrations/:id', { handler: api.integrations.edit });
    route('DELETE /integrations/:id', { handler: api.integrations.destroy });

    // ## Schedules
    route('PUT /schedules/:resource/:id', {
      handler: api.schedules.publish,
      permission: 'post:publish',
      urlToken: true,
    });

    // ## Gifts
    route('PUT /gifts/flush_reminders', { handler: api.gifts.flushReminders, urlToken: true });
    route('PUT /gifts/flush_deliveries', { handler: api.gifts.flushDeliveries, urlToken: true });

    // ## Segments
    route('GET /segments', { handler: api.segments.browse });
    route('POST /segments', { handler: api.segments.add });
    route('PUT /segments', { handler: api.segments.reorder });
    route('GET /segments/:id', { handler: api.segments.read });
    route('PUT /segments/:id', { handler: api.segments.edit });
    route('DELETE /segments/:id', { handler: api.segments.destroy });

    // ## Settings
    route('GET /settings/routes/yaml', { handler: api.settings.download });
    route('POST /settings/routes/yaml', {
      handler: api.settings.upload,
      upload: [apiMw.upload.single('routes'), apiMw.upload.validation({ type: 'routes' })],
    });

    route('GET /settings', { handler: api.settings.browse });
    route('PUT /settings', { handler: api.settings.edit });
    route('POST /settings/access_code/regenerate', { handler: api.settings.regenerateAccessCode });
    route('PUT /settings/verifications/', { handler: api.settings.verifyKeyUpdate });
    route('DELETE /settings/stripe/connect', {
      handler: api.settings.disconnectStripeConnectIntegration,
    });

    // ## Users
    route('GET /users', { handler: api.users.browse });
    route('GET /users/:id', { handler: api.users.read });
    route('GET /users/slug/:slug', { handler: api.users.read });
    // NOTE: We don't expose any email addresses via the public api.
    route('GET /users/email/:email', { handler: api.users.read });
    route('GET /users/:id/token', {
      handler: api.users.readStaffToken,
      permission: 'user:read_staff_token',
    });

    route('PUT /users/password', { handler: api.users.changePassword });
    route('PUT /users/owner', {
      handler: api.users.transferOwnership,
      permission: 'user:transfer_ownership',
    });
    route('PUT /users/:id', { handler: api.users.edit });
    route('PUT /users/:id/token', {
      handler: api.users.regenerateStaffToken,
      permission: 'user:regenerate_staff_token',
    });
    route('DELETE /users/:id', { handler: api.users.destroy });

    // ## Tags
    route('GET /tags', { handler: api.tags.browse });
    route('GET /tags/:id', { handler: api.tags.read });
    route('GET /tags/slug/:slug', { handler: api.tags.read });
    route('POST /tags', { handler: api.tags.add });
    route('PUT /tags/:id', { handler: api.tags.edit });
    route('DELETE /tags/:id', { handler: api.tags.destroy });

    // Tiers
    route('GET /tiers', { handler: api.tiers.browse });
    route('POST /tiers', { handler: api.tiers.add });
    route('GET /tiers/:id', { handler: api.tiers.read });
    route('PUT /tiers/:id', { handler: api.tiers.edit });

    // ## Stripe Checkout
    route('GET /stripe/checkout/config', { handler: api.stripeCheckoutConfig.read });
    route('PUT /stripe/checkout/config', { handler: api.stripeCheckoutConfig.edit });
    route('POST /stripe/checkout/preview', { handler: api.stripeCheckoutPreview.add });
    route('GET /stripe/checkout/branding', { handler: api.stripeCheckoutBranding.read });

    // ## Members
    route('GET /members', { handler: api.members.browse });
    route('POST /members', { handler: api.members.add });
    route('DELETE /members', { handler: api.members.bulkDestroy });
    route('PUT /members/bulk', { handler: api.members.bulkEdit });

    route('GET /offers', { handler: api.offers.browse });
    route('POST /offers', { handler: api.offers.add });
    route('GET /offers/:id', { handler: api.offers.read });
    route('PUT /offers/:id', { handler: api.offers.edit });

    route('GET /members/stats/count', { handler: api.members.memberStats });
    route('GET /members/stats/mrr', { handler: api.members.mrrStats });

    route('GET /members/:id/automation-enrollments', {
      handler: api.automationEnrollments.browse,
    });

    route('GET /members/events', { handler: api.members.activityFeed });

    route('GET /members/upload', { handler: api.members.exportCSV });
    route('POST /members/upload', {
      handler: api.members.importCSV,
      upload: [apiMw.upload.single('membersfile'), apiMw.upload.validation({ type: 'members' })],
    });

    route('GET /members/stripe_connect', { handler: api.membersStripeConnect.auth });

    // Custom field definitions, listed before /members/:id so the literal path is not captured
    // as an id. A site with no fields answers a read with an empty list. Who may change a
    // namespace's fields, and whether its limits let them, is the namespace's own policy, which
    // the endpoints and the service apply.
    route('GET /members/metafields/:namespace', {
      handler: api.membersMetafields.browse,
      permission: 'member_custom_field:browse',
    });
    route('GET /members/metafields/:namespace/:key', {
      handler: api.membersMetafields.read,
      permission: 'member_custom_field:read',
    });
    route('GET /members/metafields/:namespace/:key/values', {
      handler: api.membersMetafields.browseValues,
    });
    route('POST /members/metafields/:namespace', {
      handler: api.membersMetafields.add,
      permission: 'member_custom_field:add',
    });
    route('PUT /members/metafields/:namespace', {
      handler: api.membersMetafields.reorder,
      permission: 'member_custom_field:edit',
    });
    route('PUT /members/metafields/:namespace/:key', {
      handler: api.membersMetafields.edit,
      permission: 'member_custom_field:edit',
    });
    route('DELETE /members/metafields/:namespace/:key', {
      handler: api.membersMetafields.destroy,
      permission: 'member_custom_field:destroy',
    });

    // ## Apps
    // Everything about apps sits behind the private `apps` flag, which each route asks first
    const appsFlag = labs.enabledMiddleware('apps');

    route('POST /apps/installations/preview', {
      handler: api.appInstallationPreviews.add,
      middleware: [appsFlag],
    });
    route('GET /apps/installations', {
      handler: api.appInstallations.browse,
      middleware: [appsFlag],
    });
    route('POST /apps/installations', {
      handler: api.appInstallations.add,
      middleware: [appsFlag],
    });
    route('GET /apps/installations/:id', {
      handler: api.appInstallations.read,
      middleware: [appsFlag],
    });
    route('PUT /apps/installations/:id', {
      handler: api.appInstallations.edit,
      middleware: [appsFlag],
    });
    route('POST /apps/installations/:id/sessions', {
      handler: api.appSessions.start,
      middleware: [appsFlag],
    });
    route('POST /apps/installations/:id/tokens', {
      handler: api.appTokens.add,
      middleware: [appsFlag],
    });
    route('DELETE /apps/installations/:id', {
      handler: api.appInstallations.destroy,
      middleware: [appsFlag],
    });

    route('GET /members/:id', { handler: api.members.read });
    route('PUT /members/:id', { handler: api.members.edit });
    route('DELETE /members/:id', { handler: api.members.destroy });
    route('DELETE /members/:id/sessions', { handler: api.members.logout });
    route('DELETE /members/:id/suppression', { handler: api.members.deleteEmailSuppression });

    route('POST /members/:id/subscriptions/', { handler: api.members.createSubscription });
    route('PUT /members/:id/subscriptions/:subscription_id', {
      handler: api.members.editSubscription,
    });

    route('GET /members/:id/signin_urls', { handler: api.memberSigninUrls.read });

    route('POST /members/:id/commenting/disable', { handler: api.memberCommenting.disable });
    route('POST /members/:id/commenting/enable', { handler: api.memberCommenting.enable });

    // ## Stats
    route('GET /stats/member_count', { handler: api.stats.memberCountHistory });
    route('GET /stats/mrr', { handler: api.stats.mrr });
    route('GET /stats/subscriptions', { handler: api.stats.subscriptions });
    route('GET /stats/referrers', { handler: api.stats.referrersHistory });
    route('GET /stats/posts/:id/stats', { handler: api.stats.postStats });
    route('GET /stats/comments', { handler: api.stats.commentsOverview });
    route('GET /stats/comments/top-posts', { handler: api.stats.commentsTopPosts });
    route('GET /stats/comments/top-commenters', { handler: api.stats.commentsTopCommenters });
    route('GET /stats/top-posts', { handler: api.stats.topPosts });
    route('GET /stats/top-posts-views', { handler: api.stats.topPostsViews });
    route('GET /stats/top-content', { handler: api.stats.topContent });
    route('GET /stats/newsletter-stats', { handler: api.stats.newsletterStats });
    route('GET /stats/newsletter-basic-stats', { handler: api.stats.newsletterBasicStats });
    route('GET /stats/newsletter-click-stats', { handler: api.stats.newsletterClickStats });
    route('GET /stats/subscriber-count', { handler: api.stats.subscriberCount });
    route('GET /stats/posts/:id/top-referrers', { handler: api.stats.postReferrers });
    route('GET /stats/posts/:id/growth', { handler: api.stats.postGrowthStats });
    route('GET /stats/top-sources-growth', { handler: api.stats.topSourcesGrowth });
    route('POST /stats/posts-visitor-counts', { handler: api.stats.postsVisitorCounts });
    route('POST /stats/posts-member-counts', { handler: api.stats.postsMemberCounts });

    // ## Labels
    route('GET /labels', { handler: api.labels.browse });
    route('GET /labels/:id', { handler: api.labels.read });
    route('GET /labels/slug/:slug', { handler: api.labels.read });
    route('POST /labels', { handler: api.labels.add });
    route('PUT /labels/:id', { handler: api.labels.edit });
    route('DELETE /labels/:id', { handler: api.labels.destroy });

    // ## Automations
    route('GET /automations', { handler: api.automations.browse });
    route('GET /automations/:automation_id/actions/:action_id/links', {
      handler: api.automationActionLinks.browse,
    });
    route('GET /automations/:id', { handler: api.automations.read });
    route('GET /automations/:id/performance-stats', {
      handler: api.automationPerformanceStats.read,
    });
    route('GET /automations/:id/runs', { handler: api.automationRuns.browse });
    route('GET /automations/:id/runs/:run_id', { handler: api.automationRunHistory.read });
    route('POST /automations/:id/email_preview', { handler: api.automationEmailPreviews.preview });
    route('POST /automations/:id/email_test', {
      handler: api.automationEmailPreviews.sendTestEmail,
      middleware: [shared.middleware.rateLimiting.previewEmailLimiter],
    });
    route('PUT /automations/poll', { handler: api.automations.poll, urlToken: true });
    route('POST /automations', { handler: api.automations.add });
    route('PUT /automations/:id', { handler: api.automations.edit });

    // ## Automated Emails
    route('GET /automated_emails', { handler: api.automatedEmails.browse });
    route('GET /automated_emails/design', { handler: api.automatedEmailDesign.read });
    route('PUT /automated_emails/senders', { handler: api.automatedEmails.editSenders });
    route('PUT /automated_emails/verifications', {
      handler: api.automatedEmails.verifySenderUpdate,
    });
    route('GET /automated_emails/:id', { handler: api.automatedEmails.read });
    route('POST /automated_emails', { handler: api.automatedEmails.add });
    route('PUT /automated_emails/design', { handler: api.automatedEmailDesign.edit });
    route('PUT /automated_emails/:id', { handler: api.automatedEmails.edit });
    route('POST /automated_emails/:id/preview', { handler: api.automatedEmails.preview });
    route('POST /automated_emails/:id/test', {
      handler: api.automatedEmails.sendTestEmail,
      middleware: [shared.middleware.rateLimiting.previewEmailLimiter],
    });

    // ## Roles
    route('GET /roles/', { handler: api.roles.browse });

    // ## Slugs
    route('GET /slugs/:type/:name', { handler: api.slugs.generate });
    route('GET /slugs/:type/:name/:id', { handler: api.slugs.generate });

    // ## Themes
    route('GET /themes/', { handler: api.themes.browse });

    route('GET /themes/:name/download', { handler: api.themes.download });

    route('GET /themes/active', { handler: api.themes.readActive });

    route('POST /themes/upload', {
      handler: api.themes.upload,
      upload: [apiMw.upload.themeZip('file'), apiMw.upload.validation({ type: 'themes' })],
    });

    route('POST /themes/install', { handler: api.themes.install });

    route('PUT /themes/:name/activate', { handler: api.themes.activate });

    route('DELETE /themes/:name', { handler: api.themes.destroy });

    // ## Notifications
    route('GET /notifications', { handler: api.notifications.browse });
    route('POST /notifications', { handler: api.notifications.add });
    route('DELETE /notifications/:notification_id', { handler: api.notifications.destroy });

    // ## DB
    route('GET /db', { handler: api.db.exportContent });
    route('POST /db', {
      handler: api.db.importContent,
      upload: [apiMw.upload.single('importfile'), apiMw.upload.validation({ type: 'db' })],
    });
    route('DELETE /db', { handler: api.db.deleteAllContent });
    route('POST /db/backup', { handler: api.db.backupContent });

    route('POST /db/media/inline', { handler: api.db.inlineMedia });

    // ## Exports
    route('GET /exports/download', { handler: api.exports.download });
    route('POST /exports', { handler: api.exports.add });

    // ## Slack
    route('POST /slack/test', { handler: api.slack.sendTest, permission: 'slack:send_test' });

    // ## Presence
    route('POST /presence', {
      handler: api.presence.poll,
      permission: 'presence:poll',
      middleware: [shared.middleware.rateLimiting.presenceLimiter],
    });
    route('POST /presence/leave', {
      handler: api.presence.leave,
      permission: 'presence:leave',
      middleware: [shared.middleware.rateLimiting.presenceLeaveLimiter],
    });

    // ## Tinybird
    route('GET /tinybird/token', { handler: api.tinybird.token });

    // ## Featurebase
    route('GET /featurebase/token', {
      handler: api.featurebase.token,
      permission: 'featurebase:read_token',
    });

    // ## Sessions
    // Anonymous routes parse before their rate limiters, which key on the body
    // We don't need auth when creating a new session (logging in)
    route('POST /session', {
      handler: api.session.add,
      access: 'anonymous',
      middleware: [
        shared.middleware.rateLimiting.globalBlock,
        shared.middleware.rateLimiting.userLogin,
      ],
    });
    // Under Better Auth, a sign-out by cookie alone skips authentication, which runs a repeated
    // session cookie anonymous; the session gate revokes every copy instead. Any other sign-out
    // goes on to the route below
    route('DELETE /session', {
      handler: api.session.delete,
      access: 'anonymous',
      middleware: isBetterAuth
        ? [
            (req, res, next) => next(req.headers.authorization ? 'route' : undefined),
            betterAuthAdminOrigin(),
          ]
        : [(req, res, next) => next('route')],
    });
    route('DELETE /session', { handler: api.session.delete, permission: 'session:destroy' });
    route('POST /session/verify', {
      handler: api.session.sendVerification,
      access: 'anonymous',
      middleware: [shared.middleware.rateLimiting.sendVerificationCode],
    });
    route('PUT /session/verify', {
      handler: api.session.verify,
      access: 'anonymous',
      middleware: [shared.middleware.rateLimiting.userVerification],
    });

    // ## Identity
    route('GET /identities', { handler: api.identities.read });

    // ## Authentication
    route('POST /authentication/password_reset', {
      handler: api.authentication.generateResetToken,
      access: 'anonymous',
      middleware: [
        shared.middleware.rateLimiting.globalReset,
        shared.middleware.rateLimiting.userReset,
      ],
    });
    route('PUT /authentication/password_reset', {
      handler: api.authentication.resetPassword,
      access: 'anonymous',
      middleware: [
        shared.middleware.rateLimiting.globalBlock,
        // Better Auth sets its own session cookie in the controller, which can't
        // check the origin as the legacy session does
        ...(isBetterAuth ? [betterAuthAdminOrigin()] : [auth.session.initSession]),
      ],
    });
    route('POST /authentication/invitation', {
      handler: api.authentication.acceptInvitation,
      access: 'anonymous',
    });
    route('GET /authentication/invitation', {
      handler: api.authentication.isInvitation,
      access: 'anonymous',
    });
    route('POST /authentication/setup', { handler: api.authentication.setup, access: 'anonymous' });
    route('PUT /authentication/setup', {
      handler: api.authentication.updateSetup,
      permission: 'authentication:update_setup',
    });
    route('GET /authentication/setup', {
      handler: api.authentication.isSetup,
      access: 'anonymous',
    });
    route('POST /authentication/reset', { handler: api.authentication.reset });

    // ## Images
    route('POST /images/upload', {
      handler: api.images.upload,
      permission: 'image:upload',
      upload: [apiMw.upload.single('file'), apiMw.upload.validation({ type: 'images' })],
    });

    // ## media
    route('POST /media/upload', {
      handler: api.media.upload,
      permission: 'media:upload',
      upload: [
        apiMw.upload.media('file', 'thumbnail'),
        apiMw.upload.mediaValidation({ type: 'media' }),
      ],
    });
    route('PUT /media/thumbnail/upload', {
      handler: api.media.uploadThumbnail,
      permission: 'media:upload_thumbnail',
      upload: [apiMw.upload.single('file'), apiMw.upload.validation({ type: 'images' })],
    });

    // ## files
    route('POST /files/upload', {
      handler: api.files.upload,
      permission: 'file:upload',
      upload: [apiMw.upload.single('file'), apiMw.upload.fileValidation({ type: 'files' })],
    });

    // ## Invites
    route('GET /invites', { handler: api.invites.browse });
    route('GET /invites/:id', { handler: api.invites.read });
    route('POST /invites', {
      handler: api.invites.add,
      middleware: [shared.middleware.rateLimiting.staffInviteLimiter],
    });
    route('DELETE /invites/:id', { handler: api.invites.destroy });

    // ## Redirects
    route('GET /redirects/download', { handler: api.redirects.download });
    route('POST /redirects/upload', {
      handler: api.redirects.upload,
      upload: [apiMw.upload.single('redirects'), apiMw.upload.validation({ type: 'redirects' })],
    });

    // ## Host-managed upgrades
    route('GET /upgrades/', {
      handler: api.upgrades.browse,
      middleware: [shared.middleware.rateLimiting.upgradeApiLimiter],
    });
    route('POST /upgrades/', {
      handler: api.upgrades.add,
      middleware: [
        shared.middleware.rateLimiting.upgradeApiLimiter,
        shared.middleware.rateLimiting.upgradeLimiter,
      ],
    });
    route('GET /upgrades/:id/', {
      handler: api.upgrades.read,
      middleware: [shared.middleware.rateLimiting.upgradeApiLimiter],
    });

    // ## Webhooks (RESTHooks)
    route('POST /webhooks', { handler: api.webhooks.add });
    route('PUT /webhooks/:id', { handler: api.webhooks.edit });
    route('DELETE /webhooks/:id', { handler: api.webhooks.destroy });

    // ## Oembed (fetch response from oembed provider)
    route('GET /oembed', { handler: api.oembed.read, permission: 'oembed:read' });

    // ## Actions
    route('GET /actions', { handler: api.actions.browse });

    // ## Email Preview
    route('GET /email_previews/posts/:id', { handler: api.email_previews.read });
    // preview sending have an additional rate limiter to prevent abuse
    route('POST /email_previews/posts/:id', {
      handler: api.email_previews.sendTestEmail,
      middleware: [shared.middleware.rateLimiting.previewEmailLimiter],
    });

    // ## Emails
    route('GET /emails', { handler: api.emails.browse });
    route('GET /emails/:id', { handler: api.emails.read });
    route('GET /emails/:id/status', { handler: api.emails.sendingStatus });
    route('PUT /emails/:id/retry', { handler: api.emails.retry });
    route('GET /emails/:id/batches', { handler: api.emails.browseBatches });
    route('GET /emails/:id/recipient-failures', { handler: api.emails.browseFailures });
    route('GET /emails/:id/analytics', { handler: api.emails.analyticsStatus });
    route('PUT /emails/:id/analytics', { handler: api.emails.scheduleAnalytics });
    route('DELETE /emails/analytics', { handler: api.emails.cancelScheduledAnalytics });

    // ## Snippets
    route('GET /snippets', { handler: api.snippets.browse });
    route('GET /snippets/:id', { handler: api.snippets.read });
    route('POST /snippets', { handler: api.snippets.add });
    route('PUT /snippets/:id', { handler: api.snippets.edit });
    route('DELETE /snippets/:id', { handler: api.snippets.destroy });

    // ## Custom theme settings
    route('GET /custom_theme_settings', { handler: api.customThemeSettings.browse });
    route('PUT /custom_theme_settings', { handler: api.customThemeSettings.edit });

    route('GET /newsletters', { handler: api.newsletters.browse });
    route('GET /newsletters/:id', { handler: api.newsletters.read });
    route('POST /newsletters', { handler: api.newsletters.add });
    route('PUT /newsletters/verifications/', { handler: api.newsletters.verifyPropertyUpdate });
    route('PUT /newsletters/:id', { handler: api.newsletters.edit });

    route('GET /links', { handler: api.links.browse });
    route('PUT /links/bulk', { handler: api.links.bulkEdit });

    // Recommendations
    route('GET /recommendations', { handler: api.recommendations.browse });
    route('GET /recommendations/:id', { handler: api.recommendations.read });
    route('POST /recommendations', { handler: api.recommendations.add });
    route('POST /recommendations/check', { handler: api.recommendations.check });
    route('PUT /recommendations/:id', { handler: api.recommendations.edit });
    route('DELETE /recommendations/:id', { handler: api.recommendations.destroy });

    // Incoming recommendations
    route('GET /incoming_recommendations', { handler: api.incomingRecommendations.browse });

    // Feedback
    route('GET /feedback/:id', { handler: api.feedbackMembers.browse });

    // Search index
    route('GET /search-index/posts', { handler: api.searchIndex.fetchPosts });
    route('GET /search-index/pages', { handler: api.searchIndex.fetchPages });
    route('GET /search-index/tags', { handler: api.searchIndex.fetchTags });
    route('GET /search-index/users', { handler: api.searchIndex.fetchUsers });
  });
}
