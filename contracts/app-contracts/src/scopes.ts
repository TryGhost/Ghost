/**
 * The scope registry: every scope an app can ask for, defined once. Manifest validation,
 * Admin's review screen, the bridge's checks and Ghost's server all read it, so no other copy of
 * the list exists.
 *
 * A scope's permission key is the permission Platform uses in Core, `<resource>:<action>`, and
 * its resource is Platform's object type, exactly. The keys are provisional until Platform agrees
 * them. There are no member scopes, and none for staff invites, role changes, webhooks, themes,
 * routes or redirects. Pages come under the `post:*` scopes, and tiers under `product:*`, as Core
 * names them.
 *
 * The wording is Ghost's own, never the developer's, so an app can't describe a scope as less
 * than it is. The review screen shows one line per resource, with each declared scope's
 * wording under it in the order they're listed here.
 *
 * This module is data only. Comparing and describing scopes live in `manifest/scopes.ts`, and
 * the manifest's `scopes` field in `manifest/scopes-schema.ts`.
 */

export interface AppResource {
  /** What the review screen calls the resource. */
  readonly title: string;
}

export const APP_RESOURCES = {
  post: { title: 'Posts and pages' },
  tag: { title: 'Tags' },
  product: { title: 'Tiers' },
  newsletter: { title: 'Newsletters' },
  slug: { title: 'URL slugs' },
  user: { title: 'Staff' },
} as const satisfies Record<string, AppResource>;

export type AppResourceName = keyof typeof APP_RESOURCES;

export interface AppScope {
  readonly resource: AppResourceName;
  /** What the scope lets an app do, as a sentence that stands on its own. */
  readonly wording: string;
}

export const APP_SCOPES = {
  'post:browse': {
    resource: 'post',
    wording: 'List, search and read every post and page, drafts included.',
  },
  'post:read': { resource: 'post', wording: 'Read any post or page.' },
  // A new post is a draft by the acting staff user, readable as the site's default says. The
  // finer scopes below allow more.
  'post:add': { resource: 'post', wording: 'Create draft posts and pages.' },
  'post:edit': {
    resource: 'post',
    wording: 'Edit posts and pages, including ones already published.',
  },
  // Finer scopes: Ghost allows each only together with `post:add` or `post:edit`, and checks
  // it against what a write would change.
  'post:set_status': {
    resource: 'post',
    wording: 'Publish, schedule and unpublish posts and pages.',
  },
  'post:send_newsletter': {
    resource: 'post',
    wording: 'Send posts to your members by email.',
  },
  'post:set_access': { resource: 'post', wording: 'Change who can read a post or page.' },
  'post:set_authors': { resource: 'post', wording: 'Change the authors of posts and pages.' },
  'post:destroy': { resource: 'post', wording: 'Delete posts and pages.' },
  // A finer scope: Ghost allows it only together with the permission of the route it is used
  // on. A post's own stats and its email's counts come on any route that gives the post to an
  // app that can read it, the stats routes need `post:read`, and a newsletter's member counts
  // come on the newsletter routes.
  'post:read_stats': {
    resource: 'post',
    wording:
      'See how each post performed, in web visits, by email, in signups and in feedback, and how many members each newsletter has.',
  },
  'tag:browse': { resource: 'tag', wording: 'List and search tags.' },
  'tag:read': { resource: 'tag', wording: 'Read any tag.' },
  'tag:add': { resource: 'tag', wording: 'Create tags.' },
  'tag:edit': { resource: 'tag', wording: 'Edit tags.' },
  'tag:destroy': { resource: 'tag', wording: 'Delete tags.' },
  'product:browse': { resource: 'product', wording: 'List your tiers and their prices.' },
  'product:read': { resource: 'product', wording: 'Read any tier and its prices.' },
  'newsletter:browse': { resource: 'newsletter', wording: 'List your newsletters.' },
  'newsletter:read': { resource: 'newsletter', wording: 'Read any newsletter.' },
  'slug:generate': { resource: 'slug', wording: 'Ask Ghost for an unused URL slug.' },
  'user:browse': { resource: 'user', wording: 'List staff users and their public profiles.' },
  'user:read': { resource: 'user', wording: "Read any staff user's public profile." },
} as const satisfies Record<string, AppScope>;

export type AppPermissionKey = keyof typeof APP_SCOPES;

/** The permission keys that belong to a resource, such as `tag:browse | tag:read | …` for `tag`. */
export type AppPermissionKeyOf<R extends AppResourceName> = {
  [N in AppPermissionKey]: (typeof APP_SCOPES)[N]['resource'] extends R ? N : never;
}[AppPermissionKey];

export const APP_PERMISSION_KEYS = Object.keys(APP_SCOPES) as AppPermissionKey[];

export function isAppPermissionKey(key: unknown): key is AppPermissionKey {
  return typeof key === 'string' && Object.hasOwn(APP_SCOPES, key);
}
