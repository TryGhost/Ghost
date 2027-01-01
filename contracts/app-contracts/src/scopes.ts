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
  app: { title: 'Apps' },
} as const satisfies Record<string, AppResource>;

export type AppResourceName = keyof typeof APP_RESOURCES;

export interface AppScope {
  readonly resource: AppResourceName;
  /** What the scope lets an app do, as a sentence that stands on its own. */
  readonly wording: string;
  /** The Ghost that added the scope, if after 7.0. Earlier Ghosts refuse an app asking for it. */
  readonly since?: string;
}

export const APP_SCOPES = {
  'post:browse': {
    resource: 'post',
    wording: 'List, search and read every post and page, drafts included.',
  },
  'post:read': { resource: 'post', wording: 'Read any post or page.' },
  // A create can publish straight away, and can create tags by naming them.
  'post:add': {
    resource: 'post',
    wording:
      'Create posts and pages, including published ones, choose who can read them and their authors, and create tags for them.',
  },
  // Editing also publishes, sends newsletters and changes who can read a post, until finer
  // scopes split those out.
  'post:edit': {
    resource: 'post',
    wording:
      'Edit, publish and email posts and pages, change who can read them and their authors, and create tags for them.',
  },
  'post:destroy': { resource: 'post', wording: 'Delete posts and pages.' },
  // A finer scope: Ghost allows it only together with the permission of the routes it is used
  // on, `post:read`. It also opens a newsletter's member counts on the newsletter routes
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
  'app:request_install': {
    resource: 'app',
    wording:
      'Ask you to review another app for installation, with your approval required to install it.',
  },
  'app:read': {
    resource: 'app',
    wording: 'Check an app by ID and read its name, icon and status.',
  },
  'app:browse': {
    resource: 'app',
    wording: 'List installed apps, including private apps, with their names, icons and status.',
  },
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
