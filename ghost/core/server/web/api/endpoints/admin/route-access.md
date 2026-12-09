# Admin API route access

What calling each Admin API route requires and which principals' scopes allow it, in the order
the routes register. A change to this file in a pull request is a change to who can reach a route.

This file is generated from the declarations in [routes.js](routes.js) and the scopes a staff
access token, an integration's Admin API key and an app come with in
[method-scopes.ts](../../../../auth/policy/method-scopes.ts). Don't edit it: run
`pnpm --filter ghost route-access:update` after changing either.

- **Requires**: `public` requires nothing, so anyone may call the route. `anonymous` is a
  route for someone who hasn't signed in yet, which refuses an app. Anything else is the
  permission key the principal needs.
- **Finer scope**: a key that a scoped principal needs in its scopes as well as the permission. A
  staff user's role doesn't need it.
- **Staff user checked by**: who decides whether a staff user's role allows the call.
  `standard check` is the standard permission check, which holds the user's role to the
  permission in **Requires**. `controller` is the route's controller, which checks a staff user
  its own way or not at all: the route wrote the key, and the key is only checked against a
  principal's scopes.
- **Staff tokens**, **Integration keys**: `yes` when the scopes a staff access token or an
  integration's Admin API key comes with allow the route, and `any` when the route reads no
  credential. A staff user's own session reaches every route
  but those marked **URL token**.
- **Apps**: the scopes an app must have been approved for to reach the route, or `any` when
  every app can.
- **URL token**: the route reads only the token in the URL, which a staff token or an integration
  key signs. A staff user's own session doesn't reach the route.

| Method | Path | Requires | Finer scope | Staff user checked by | Staff tokens | Integration keys | Apps | URL token |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GET | `/site` | `public` | | | any | any | any | |
| GET | `/config` | `config:read` | | controller | yes | yes | | |
| GET | `/posts` | `post:browse` | | standard check | yes | yes | `post:browse` | |
| GET | `/posts/export` | `post:browse` | `post:export` | standard check | yes | yes | | |
| POST | `/posts` | `post:add` | | standard check | yes | yes | `post:add` | |
| DELETE | `/posts` | `post:destroy` | `post:bulk_destroy` | standard check | yes | yes | | |
| PUT | `/posts/bulk` | `post:edit` | `post:bulk_edit` | standard check | yes | yes | | |
| POST | `/posts/upload` | `content_import:import_content` | | standard check | yes | yes | | |
| GET | `/posts/:id` | `post:read` | | standard check | yes | yes | `post:read` | |
| GET | `/posts/slug/:slug` | `post:read` | | standard check | yes | yes | `post:read` | |
| PUT | `/posts/:id` | `post:edit` | | standard check | yes | yes | `post:edit` | |
| DELETE | `/posts/:id` | `post:destroy` | | standard check | yes | yes | `post:destroy` | |
| POST | `/posts/:id/copy` | `post:add` | `post:copy` | standard check | yes | yes | | |
| GET | `/mentions` | `mention:browse` | | standard check | yes | | | |
| GET | `/comments` | `comment:browse` | | standard check | yes | yes | | |
| GET | `/comments/:id` | `comment:read` | | standard check | yes | yes | | |
| GET | `/comments/:id/replies` | `comment:browse` | | standard check | yes | yes | | |
| GET | `/comments/:id/reports` | `comment:browse` | | standard check | yes | yes | | |
| GET | `/comments/:id/likes` | `comment:browse` | | standard check | yes | yes | | |
| GET | `/comments/:id/dislikes` | `comment:browse` | | standard check | yes | yes | | |
| GET | `/comments/post/:post_id` | `comment:browse` | | standard check | yes | yes | | |
| POST | `/comments` | `comment:add` | | standard check | yes | yes | | |
| PUT | `/comments/:id` | `comment:edit` | | standard check | yes | yes | | |
| GET | `/pages` | `post:browse` | | standard check | yes | yes | `post:browse` | |
| DELETE | `/pages` | `post:destroy` | `post:bulk_destroy` | standard check | yes | yes | | |
| PUT | `/pages/bulk` | `post:edit` | `post:bulk_edit` | standard check | yes | yes | | |
| POST | `/pages` | `post:add` | | standard check | yes | yes | `post:add` | |
| GET | `/pages/:id` | `post:read` | | standard check | yes | yes | `post:read` | |
| GET | `/pages/slug/:slug` | `post:read` | | standard check | yes | yes | `post:read` | |
| PUT | `/pages/:id` | `post:edit` | | standard check | yes | yes | `post:edit` | |
| DELETE | `/pages/:id` | `post:destroy` | | standard check | yes | yes | `post:destroy` | |
| POST | `/pages/:id/copy` | `post:add` | `post:copy` | standard check | yes | yes | | |
| GET | `/posts/:id/gift_links` | `gift_link:manage` | | controller | yes | yes | | |
| PUT | `/posts/:id/gift_links` | `gift_link:manage` | | controller | yes | yes | | |
| POST | `/posts/:id/gift_links` | `gift_link:manage` | | controller | yes | yes | | |
| GET | `/pages/:id/gift_links` | `gift_link:manage` | | controller | yes | yes | | |
| PUT | `/pages/:id/gift_links` | `gift_link:manage` | | controller | yes | yes | | |
| POST | `/pages/:id/gift_links` | `gift_link:manage` | | controller | yes | yes | | |
| PUT | `/gift_links/remove_all` | `gift_link:remove_all` | | controller | yes | | | |
| GET | `/integrations` | `integration:browse` | | standard check | yes | | | |
| GET | `/integrations/:id` | `integration:read` | | standard check | yes | | | |
| POST | `/integrations` | `integration:add` | | standard check | yes | | | |
| POST | `/integrations/:id/api_key/:keyid/refresh` | `integration:edit` | | standard check | yes | | | |
| PUT | `/integrations/:id` | `integration:edit` | | standard check | yes | | | |
| DELETE | `/integrations/:id` | `integration:destroy` | | standard check | yes | | | |
| PUT | `/schedules/:resource/:id` | `post:publish` | | controller | yes | yes | | yes |
| PUT | `/gifts/flush_reminders` | `gift:flush_reminders` | | standard check | yes | yes | | yes |
| PUT | `/gifts/flush_deliveries` | `gift:flush_deliveries` | | standard check | yes | yes | | yes |
| GET | `/segments` | `segment:browse` | | standard check | yes | yes | | |
| POST | `/segments` | `segment:add` | | standard check | yes | | | |
| PUT | `/segments` | `segment:edit` | | standard check | yes | | | |
| GET | `/segments/:id` | `segment:read` | | standard check | yes | yes | | |
| PUT | `/segments/:id` | `segment:edit` | | standard check | yes | | | |
| DELETE | `/segments/:id` | `segment:destroy` | | standard check | yes | | | |
| GET | `/settings/routes/yaml` | `setting:browse` | | standard check | yes | yes | | |
| POST | `/settings/routes/yaml` | `setting:edit` | | standard check | yes | | | |
| GET | `/settings` | `setting:browse` | | standard check | yes | yes | | |
| PUT | `/settings` | `setting:edit` | | standard check | yes | | | |
| POST | `/settings/access_code/regenerate` | `setting:edit` | | standard check | yes | | | |
| PUT | `/settings/verifications/` | `setting:edit` | | standard check | yes | | | |
| DELETE | `/settings/stripe/connect` | `setting:edit` | | standard check | yes | | | |
| GET | `/users` | `user:browse` | | standard check | yes | yes | `user:browse` | |
| GET | `/users/:id` | `user:read` | | standard check | yes | yes | | |
| GET | `/users/slug/:slug` | `user:read` | | standard check | yes | yes | | |
| GET | `/users/email/:email` | `user:read` | | standard check | yes | yes | | |
| GET | `/users/:id/token` | `user:read_staff_token` | | controller | yes | yes | | |
| PUT | `/users/password` | `user:edit` | | standard check | yes | | | |
| PUT | `/users/owner` | `user:transfer_ownership` | | controller | | | | |
| PUT | `/users/:id` | `user:edit` | | standard check | yes | | | |
| PUT | `/users/:id/token` | `user:regenerate_staff_token` | | controller | yes | | | |
| DELETE | `/users/:id` | `user:destroy` | | standard check | yes | | | |
| GET | `/tags` | `tag:browse` | | standard check | yes | yes | `tag:browse` | |
| GET | `/tags/:id` | `tag:read` | | standard check | yes | yes | `tag:read` | |
| GET | `/tags/slug/:slug` | `tag:read` | | standard check | yes | yes | `tag:read` | |
| POST | `/tags` | `tag:add` | | standard check | yes | yes | `tag:add` | |
| PUT | `/tags/:id` | `tag:edit` | | standard check | yes | yes | `tag:edit` | |
| DELETE | `/tags/:id` | `tag:destroy` | | standard check | yes | yes | `tag:destroy` | |
| GET | `/tiers` | `product:browse` | | standard check | yes | yes | `product:browse` | |
| POST | `/tiers` | `product:add` | | standard check | yes | yes | | |
| GET | `/tiers/:id` | `product:read` | | standard check | yes | yes | | |
| PUT | `/tiers/:id` | `product:edit` | | standard check | yes | yes | | |
| GET | `/stripe/checkout/config` | `product:read` | `product:stripe_checkout` | standard check | yes | | | |
| PUT | `/stripe/checkout/config` | `product:edit` | `product:stripe_checkout` | standard check | yes | | | |
| POST | `/stripe/checkout/preview` | `product:edit` | `product:stripe_checkout` | standard check | yes | | | |
| GET | `/stripe/checkout/branding` | `product:read` | `product:stripe_checkout` | standard check | yes | | | |
| GET | `/members` | `member:browse` | | standard check | yes | yes | | |
| POST | `/members` | `member:add` | | standard check | yes | yes | | |
| DELETE | `/members` | `member:destroy` | | standard check | yes | yes | | |
| PUT | `/members/bulk` | `member:edit` | | standard check | yes | yes | | |
| GET | `/offers` | `offer:browse` | | standard check | yes | yes | | |
| POST | `/offers` | `offer:add` | | standard check | yes | yes | | |
| GET | `/offers/:id` | `offer:read` | | standard check | yes | yes | | |
| PUT | `/offers/:id` | `offer:edit` | | standard check | yes | yes | | |
| GET | `/members/stats/count` | `member:browse` | | standard check | yes | yes | | |
| GET | `/members/stats/mrr` | `member:browse` | | standard check | yes | yes | | |
| GET | `/members/:id/automation-enrollments` | `member:read` | | standard check | yes | yes | | |
| GET | `/members/events` | `member:browse` | | standard check | yes | yes | | |
| GET | `/members/upload` | `member:browse` | | standard check | yes | yes | | |
| POST | `/members/upload` | `member:add` | | standard check | yes | yes | | |
| GET | `/members/stripe_connect` | `members_stripe_connect:auth` | | standard check | yes | yes | | |
| GET | `/members/metafields/:namespace` | `member_custom_field:browse` | | controller | yes | yes | | |
| GET | `/members/metafields/:namespace/:key` | `member_custom_field:read` | | controller | yes | yes | | |
| GET | `/members/metafields/:namespace/:key/values` | `member:browse` | | standard check | yes | yes | | |
| POST | `/members/metafields/:namespace` | `member_custom_field:add` | | standard check | yes | yes | | |
| PUT | `/members/metafields/:namespace` | `member_custom_field:edit` | | standard check | yes | yes | | |
| PUT | `/members/metafields/:namespace/:key` | `member_custom_field:edit` | | standard check | yes | yes | | |
| DELETE | `/members/metafields/:namespace/:key` | `member_custom_field:destroy` | | standard check | yes | yes | | |
| POST | `/apps/installations/preview` | `app_installation:add` | | standard check | yes | | | |
| GET | `/apps/installations` | `app_installation:browse` | | standard check | yes | | | |
| POST | `/apps/installations` | `app_installation:add` | | standard check | yes | | | |
| GET | `/apps/installations/:id` | `app_installation:read` | | standard check | yes | | | |
| PUT | `/apps/installations/:id` | `app_installation:add` | | standard check | yes | | | |
| POST | `/apps/installations/:id/sessions` | `app_installation:read` | | standard check | yes | | | |
| POST | `/apps/installations/:id/tokens` | `app_installation:read` | | standard check | yes | | | |
| DELETE | `/apps/installations/:id` | `app_installation:destroy` | | standard check | yes | | | |
| GET | `/members/:id` | `member:read` | | standard check | yes | yes | | |
| PUT | `/members/:id` | `member:edit` | | standard check | yes | yes | | |
| DELETE | `/members/:id` | `member:destroy` | | standard check | yes | yes | | |
| DELETE | `/members/:id/sessions` | `member:edit` | | standard check | yes | yes | | |
| DELETE | `/members/:id/suppression` | `member:edit` | | standard check | yes | yes | | |
| POST | `/members/:id/subscriptions/` | `member:edit` | | standard check | yes | yes | | |
| PUT | `/members/:id/subscriptions/:subscription_id` | `member:edit` | | standard check | yes | yes | | |
| GET | `/members/:id/signin_urls` | `member_signin_url:read` | | standard check | yes | yes | | |
| POST | `/members/:id/commenting/disable` | `member:edit` | | standard check | yes | yes | | |
| POST | `/members/:id/commenting/enable` | `member:edit` | | standard check | yes | yes | | |
| GET | `/stats/member_count` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| GET | `/stats/mrr` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| GET | `/stats/subscriptions` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| GET | `/stats/referrers` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| GET | `/stats/posts/:id/stats` | `post:read` | `post:read_stats` | standard check | yes | | `post:read`, `post:read_stats` | |
| GET | `/stats/comments` | `comment:browse` | `comment:read_stats` | standard check | yes | | | |
| GET | `/stats/comments/top-posts` | `comment:browse` | `comment:read_stats` | standard check | yes | | | |
| GET | `/stats/comments/top-commenters` | `comment:browse` | `comment:read_stats` | standard check | yes | | | |
| GET | `/stats/top-posts` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| GET | `/stats/top-posts-views` | `stat:browse` | | standard check | yes | | | |
| GET | `/stats/top-content` | `stat:browse` | | standard check | yes | | | |
| GET | `/stats/newsletter-stats` | `stat:browse` | | standard check | yes | | | |
| GET | `/stats/newsletter-basic-stats` | `stat:browse` | | standard check | yes | | | |
| GET | `/stats/newsletter-click-stats` | `stat:browse` | | standard check | yes | | | |
| GET | `/stats/subscriber-count` | `stat:browse` | | standard check | yes | | | |
| GET | `/stats/posts/:id/top-referrers` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| GET | `/stats/posts/:id/growth` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| GET | `/stats/top-sources-growth` | `member:browse` | `member:read_stats` | standard check | yes | | | |
| POST | `/stats/posts-visitor-counts` | `post:read` | `post:read_stats` | standard check | yes | | `post:read`, `post:read_stats` | |
| POST | `/stats/posts-member-counts` | `post:read` | `post:read_stats` | standard check | yes | | `post:read`, `post:read_stats` | |
| GET | `/labels` | `label:browse` | | standard check | yes | yes | | |
| GET | `/labels/:id` | `label:read` | | standard check | yes | yes | | |
| GET | `/labels/slug/:slug` | `label:read` | | standard check | yes | yes | | |
| POST | `/labels` | `label:add` | | standard check | yes | yes | | |
| PUT | `/labels/:id` | `label:edit` | | standard check | yes | yes | | |
| DELETE | `/labels/:id` | `label:destroy` | | standard check | yes | yes | | |
| GET | `/automations` | `automation:browse` | | standard check | yes | | | |
| GET | `/automations/:automation_id/actions/:action_id/links` | `automation:read` | | standard check | yes | | | |
| GET | `/automations/:id` | `automation:read` | | standard check | yes | | | |
| GET | `/automations/:id/performance-stats` | `automation:read` | | standard check | yes | | | |
| GET | `/automations/:id/runs` | `automation:read` | | standard check | yes | | | |
| GET | `/automations/:id/runs/:run_id` | `automation:read` | | standard check | yes | | | |
| POST | `/automations/:id/email_preview` | `automation:edit` | | standard check | yes | yes | | |
| POST | `/automations/:id/email_test` | `automation:edit` | | standard check | yes | yes | | |
| PUT | `/automations/poll` | `automation:poll` | | standard check | yes | yes | | yes |
| POST | `/automations` | `automation:add` | | standard check | yes | yes | | |
| PUT | `/automations/:id` | `automation:edit` | | standard check | yes | yes | | |
| GET | `/automated_emails` | `automated_email:browse` | | standard check | yes | | | |
| GET | `/automated_emails/design` | `email_design_setting:read` | | standard check | yes | | | |
| PUT | `/automated_emails/senders` | `automated_email:edit` | | standard check | yes | | | |
| PUT | `/automated_emails/verifications` | `automated_email:edit` | | standard check | yes | | | |
| GET | `/automated_emails/:id` | `automated_email:read` | | standard check | yes | | | |
| POST | `/automated_emails` | `automated_email:add` | | standard check | yes | | | |
| PUT | `/automated_emails/design` | `email_design_setting:edit` | | standard check | yes | | | |
| PUT | `/automated_emails/:id` | `automated_email:edit` | | standard check | yes | | | |
| POST | `/automated_emails/:id/preview` | `automated_email:edit` | | standard check | yes | | | |
| POST | `/automated_emails/:id/test` | `automated_email:edit` | | standard check | yes | | | |
| GET | `/roles/` | `role:browse` | | standard check | yes | yes | | |
| GET | `/slugs/:type/:name` | `slug:generate` | | standard check | yes | | `slug:generate` | |
| GET | `/slugs/:type/:name/:id` | `slug:generate` | | standard check | yes | | `slug:generate` | |
| GET | `/themes/` | `theme:browse` | | standard check | yes | | | |
| GET | `/themes/:name/download` | `theme:read` | | standard check | yes | | | |
| GET | `/themes/active` | `theme:read_active` | | standard check | yes | | | |
| POST | `/themes/upload` | `theme:add` | | standard check | yes | yes | | |
| POST | `/themes/install` | `theme:add` | | standard check | yes | yes | | |
| PUT | `/themes/:name/activate` | `theme:activate` | | standard check | yes | yes | | |
| DELETE | `/themes/:name` | `theme:destroy` | | standard check | yes | | | |
| GET | `/notifications` | `notification:browse` | | standard check | yes | | | |
| POST | `/notifications` | `notification:add` | | standard check | yes | | | |
| DELETE | `/notifications/:notification_id` | `notification:destroy` | | standard check | yes | | | |
| GET | `/db` | `db:export_content` | | standard check | yes | yes | | |
| POST | `/db` | `db:import_content` | | standard check | yes | yes | | |
| DELETE | `/db` | `db:delete_all_content` | | standard check | | | | |
| POST | `/db/backup` | `db:backup_content` | | standard check | yes | yes | | |
| POST | `/db/media/inline` | `db:import_content` | | standard check | yes | yes | | |
| GET | `/exports/download` | `db:export_content` | `db:export_site` | standard check | yes | | | |
| POST | `/exports` | `db:export_content` | `db:export_site` | standard check | yes | | | |
| POST | `/slack/test` | `slack:send_test` | | controller | yes | | | |
| POST | `/presence` | `presence:poll` | | controller | yes | | | |
| POST | `/presence/leave` | `presence:leave` | | controller | yes | | | |
| GET | `/tinybird/token` | `member:browse` | `member:read_tinybird_token` | standard check | yes | | | |
| GET | `/featurebase/token` | `featurebase:read_token` | | controller | yes | | | |
| POST | `/session` | `anonymous` | | | any | any | | |
| DELETE | `/session` | `anonymous` | | | any | any | | |
| DELETE | `/session` | `session:destroy` | | controller | yes | | | |
| POST | `/session/verify` | `anonymous` | | | any | any | | |
| PUT | `/session/verify` | `anonymous` | | | any | any | | |
| GET | `/identities` | `identity:read` | | standard check | yes | | | |
| POST | `/authentication/password_reset` | `anonymous` | | | any | any | | |
| PUT | `/authentication/password_reset` | `anonymous` | | | any | any | | |
| POST | `/authentication/invitation` | `anonymous` | | | any | any | | |
| GET | `/authentication/invitation` | `anonymous` | | | any | any | | |
| POST | `/authentication/setup` | `anonymous` | | | any | any | | |
| PUT | `/authentication/setup` | `authentication:update_setup` | | controller | yes | | | |
| GET | `/authentication/setup` | `anonymous` | | | any | any | | |
| POST | `/authentication/reset` | `authentication:reset` | | standard check | | | | |
| POST | `/images/upload` | `image:upload` | | controller | yes | yes | | |
| POST | `/media/upload` | `media:upload` | | controller | yes | yes | | |
| PUT | `/media/thumbnail/upload` | `media:upload_thumbnail` | | controller | yes | | | |
| POST | `/files/upload` | `file:upload` | | controller | yes | yes | | |
| GET | `/invites` | `invite:browse` | | standard check | yes | | | |
| GET | `/invites/:id` | `invite:read` | | standard check | yes | | | |
| POST | `/invites` | `invite:add` | | standard check | yes | yes | | |
| DELETE | `/invites/:id` | `invite:destroy` | | standard check | yes | | | |
| GET | `/redirects/download` | `redirect:download` | | standard check | yes | | | |
| POST | `/redirects/upload` | `redirect:upload` | | standard check | yes | | | |
| GET | `/upgrades/` | `upgrade:browse` | | standard check | yes | | | |
| POST | `/upgrades/` | `upgrade:add` | | standard check | yes | | | |
| GET | `/upgrades/:id/` | `upgrade:read` | | standard check | yes | | | |
| POST | `/webhooks` | `webhook:add` | | standard check | yes | yes | | |
| PUT | `/webhooks/:id` | `webhook:edit` | | standard check | yes | yes | | |
| DELETE | `/webhooks/:id` | `webhook:destroy` | | standard check | yes | yes | | |
| GET | `/oembed` | `oembed:read` | | controller | yes | yes | | |
| GET | `/actions` | `action:browse` | | standard check | yes | yes | | |
| GET | `/email_previews/posts/:id` | `email_preview:read` | | standard check | yes | | | |
| POST | `/email_previews/posts/:id` | `email_preview:send_test_email` | | standard check | yes | | | |
| GET | `/emails` | `email:browse` | | standard check | yes | | | |
| GET | `/emails/:id` | `email:read` | | standard check | yes | | | |
| GET | `/emails/:id/status` | `email:read` | | standard check | yes | | | |
| PUT | `/emails/:id/retry` | `email:retry` | | standard check | yes | | | |
| GET | `/emails/:id/batches` | `email:browse` | | standard check | yes | | | |
| GET | `/emails/:id/recipient-failures` | `email:browse` | | standard check | yes | | | |
| GET | `/emails/:id/analytics` | `email:browse` | | standard check | yes | | | |
| PUT | `/emails/:id/analytics` | `email:browse` | | standard check | yes | | | |
| DELETE | `/emails/analytics` | `email:browse` | | standard check | yes | | | |
| GET | `/snippets` | `snippet:browse` | | standard check | yes | | | |
| GET | `/snippets/:id` | `snippet:read` | | standard check | yes | | | |
| POST | `/snippets` | `snippet:add` | | standard check | yes | | | |
| PUT | `/snippets/:id` | `snippet:edit` | | standard check | yes | | | |
| DELETE | `/snippets/:id` | `snippet:destroy` | | standard check | yes | | | |
| GET | `/custom_theme_settings` | `custom_theme_setting:browse` | | standard check | yes | | | |
| PUT | `/custom_theme_settings` | `custom_theme_setting:edit` | | standard check | yes | | | |
| GET | `/newsletters` | `newsletter:browse` | | standard check | yes | yes | `newsletter:browse` | |
| GET | `/newsletters/:id` | `newsletter:read` | | standard check | yes | yes | | |
| POST | `/newsletters` | `newsletter:add` | | standard check | yes | yes | | |
| PUT | `/newsletters/verifications/` | `newsletter:edit` | | standard check | yes | yes | | |
| PUT | `/newsletters/:id` | `newsletter:edit` | | standard check | yes | yes | | |
| GET | `/links` | `link:browse` | | standard check | yes | | | |
| PUT | `/links/bulk` | `link:edit` | | standard check | yes | | | |
| GET | `/recommendations` | `recommendation:browse` | | standard check | yes | | | |
| GET | `/recommendations/:id` | `recommendation:read` | | standard check | yes | | | |
| POST | `/recommendations` | `recommendation:add` | | standard check | yes | | | |
| POST | `/recommendations/check` | `recommendation:add` | | standard check | yes | | | |
| PUT | `/recommendations/:id` | `recommendation:edit` | | standard check | yes | | | |
| DELETE | `/recommendations/:id` | `recommendation:destroy` | | standard check | yes | | | |
| GET | `/incoming_recommendations` | `recommendation:browse` | | standard check | yes | | | |
| GET | `/feedback/:id` | `post:read` | `post:read_feedback` | standard check | yes | | | |
| GET | `/search-index/posts` | `post:browse` | | standard check | yes | yes | `post:browse` | |
| GET | `/search-index/pages` | `post:browse` | | standard check | yes | yes | `post:browse` | |
| GET | `/search-index/tags` | `tag:browse` | | standard check | yes | yes | `tag:browse` | |
| GET | `/search-index/users` | `user:browse` | | standard check | yes | yes | `user:browse` | |
