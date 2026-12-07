import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';
import zip from '@tryghost/zip';
import { buildGuide, type SiteDefaultNewsletter } from './guide.ts';
import {
  DEFAULT_SETTINGS,
  PUBLIC_IMAGES,
  SETTING_LABELS,
  THEMES,
  themeSettings,
  type DesignSettings,
  type Theme,
} from './themes.ts';

export const NEWSLETTER_NAME = 'Email test kit';
export const NEWSLETTER_SLUG = 'email-test-kit';
export const GUIDE_FILE = 'GUIDE.md';
export const ZIP_FILE = 'email-test-kit.zip';

// The kit's own post: long text, every heading level, lists, links and every card.
const POST_PATH = fileURLToPath(new URL('./post.json', import.meta.url));

// The golden post from Ghost's tests: every card with very little text, so the whole
// email fits in a testing service's inbox preview, which has a limited height.
const GOLDEN_POST_PATH = fileURLToPath(
  new URL('../../../../ghost/test/utils/fixtures/email-service/golden-post.json', import.meta.url),
);

export type PostKind = 'long' | 'golden' | 'short';

// A problem the person running the kit can act on. Its message is printed as is.
export class EmailTestKitFailure extends Error {}

export type AdminApi = (method: string, endpoint: string, body?: object) => Promise<unknown>;

// Admin API requests signed with an Admin API key. In development `god_mode` lets an
// integration key reach every endpoint, as it does for the golden-email command.
export function createAdminApi({
  siteUrl,
  apiKey,
}: {
  siteUrl: string;
  apiKey: { id: string; secret: string };
}): AdminApi {
  return async (method, endpoint, body) => {
    const token = jwt.sign({}, Buffer.from(apiKey.secret, 'hex'), {
      keyid: apiKey.id,
      algorithm: 'HS256',
      expiresIn: '5m',
      audience: '/admin/',
    });
    const separator = endpoint.includes('?') ? '&' : '?';
    const url = new URL(`ghost/api/admin/${endpoint}${separator}god_mode=true`, siteUrl);
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Ghost ${token}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`Ghost answered ${method} ${endpoint} with ${res.status}: ${detail}`);
    }
    return res.status === 204 ? {} : await res.json();
  };
}

function first(response: unknown, key: string): Record<string, unknown> | undefined {
  assert(response && typeof response === 'object' && key in response);
  const list: unknown = Reflect.get(response, key);
  assert(Array.isArray(list));
  const item: unknown = list[0];
  if (item === undefined) {
    return undefined;
  }
  assert(item && typeof item === 'object');
  return Object.fromEntries(Object.entries(item));
}

function idOf(record: Record<string, unknown> | undefined): string {
  assert(record && typeof record.id === 'string');
  return record.id;
}

// The kit's own newsletter. It stays archived, so no member is subscribed to it
// and it never shows on the site; the preview endpoint still renders with it.
async function findOrCreateNewsletter(api: AdminApi): Promise<string> {
  const found = first(
    await api('GET', `newsletters/?filter=${encodeURIComponent(`slug:${NEWSLETTER_SLUG}`)}`),
    'newsletters',
  );
  if (found) {
    return idOf(found);
  }
  return idOf(
    first(
      await api('POST', 'newsletters/', {
        newsletters: [{ name: NEWSLETTER_NAME, slug: NEWSLETTER_SLUG, status: 'archived' }],
      }),
      'newsletters',
    ),
  );
}

// Applies a theme and reads the newsletter back, so a setting this Ghost doesn't
// know or doesn't keep stops the run instead of producing a misleading file.
async function applySettings(
  api: AdminApi,
  newsletterId: string,
  theme: Theme,
  settings: DesignSettings,
) {
  await api('PUT', `newsletters/${newsletterId}/`, {
    newsletters: [{ ...settings, status: 'archived' }],
  });
  const saved = first(await api('GET', `newsletters/${newsletterId}/`), 'newsletters');
  assert(saved);
  for (const [key, value] of Object.entries(settings)) {
    const label = SETTING_LABELS[key] ?? key;
    if (!(key in saved)) {
      throw new EmailTestKitFailure(
        `This Ghost has no '${label}' option, so the '${theme.id}' theme can't be rendered. ` +
          'Update your checkout and try again.',
      );
    }
    if (saved[key] !== value) {
      throw new EmailTestKitFailure(
        `Ghost didn't keep the '${label}' setting for the '${theme.id}' theme ` +
          `(asked for ${JSON.stringify(value)}, kept ${JSON.stringify(saved[key])}).`,
      );
    }
  }
  if (saved.status !== 'archived') {
    throw new EmailTestKitFailure(
      `Ghost didn't keep the '${NEWSLETTER_NAME}' newsletter archived.`,
    );
  }
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost|.+\.test)$/;

function isLocalUrl(value: string, siteUrl: string): boolean {
  try {
    const url = new URL(value, siteUrl);
    return LOCAL_HOST.test(url.hostname) || url.host === new URL(siteUrl).host;
  } catch {
    return false;
  }
}

// Picks a public stand-in for a local image from the tag it appears in.
function publicImageFor(tag: string): string {
  if (/site-icon|width="48"/.test(tag)) {
    return PUBLIC_IMAGES.siteIcon;
  }
  if (/avatar|author|profile/i.test(tag)) {
    return PUBLIC_IMAGES.avatar;
  }
  return PUBLIC_IMAGES.thumbnail;
}

// Email testing services can't reach a local Ghost, so swap every image that points
// at it (the site icon, latest-post thumbnails, avatars) for a fixed public image.
export function replaceLocalImages(html: string, siteUrl: string): string {
  const swap = (tag: string, url: string) =>
    isLocalUrl(url, siteUrl) && /^https?:\/\//.test(url) ? publicImageFor(tag) : url;
  return html
    .replace(/<[a-z][^>]*>/gi, (tag) =>
      tag
        .replace(
          /\b(src|background)=(["'])(.*?)\2/gi,
          (_match, attr: string, quote: string, url: string) =>
            `${attr}=${quote}${swap(tag, url)}${quote}`,
        )
        .replace(
          /\bsrcset=(["'])(.*?)\1/gi,
          (_match, quote: string, value: string) =>
            `srcset=${quote}${value.replace(/\S+(?=\s+\d+[wx]|\s*(,|$))/g, (url) => swap(tag, url))}${quote}`,
        ),
    )
    .replace(
      /url\((["']?)(https?:\/\/[^"')]+)\1\)/gi,
      (_match, quote: string, url: string) => `url(${quote}${swap('', url)}${quote})`,
    );
}

// Image URLs that still point at a local site. A finished file must have none.
export function findLocalImages(html: string, siteUrl: string): string[] {
  const urls = [
    ...html.matchAll(/\b(?:src|background)=["'](https?:\/\/[^"']+)["']/gi),
    ...html.matchAll(/url\(["']?(https?:\/\/[^"')]+)["']?\)/gi),
  ].map((match) => match[1] ?? '');
  for (const match of html.matchAll(/\bsrcset=["']([^"']+)["']/gi)) {
    urls.push(...(match[1] ?? '').split(',').map((part) => part.trim().split(/\s+/)[0] ?? ''));
  }
  return urls.filter((url) => isLocalUrl(url, siteUrl));
}

function paragraph(text: string) {
  return {
    children: [
      { detail: 0, format: 0, mode: 'normal', style: '', text, type: 'extended-text', version: 1 },
    ],
    direction: 'ltr',
    format: '',
    indent: 0,
    type: 'paragraph',
    version: 1,
  };
}

// A post of a few lines, for themes that check the end of the email.
const SHORT_POST = {
  root: {
    children: [
      paragraph('This is a short post, so the footer sits close to the top of the email.'),
      paragraph(
        'Most newsletters are longer than this, but a quick note or an announcement can be only a few lines.',
      ),
      paragraph('Everything under this line belongs to the newsletter, not to the post.'),
    ],
    direction: 'ltr',
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
};

async function readPost(kind: PostKind): Promise<unknown> {
  if (kind === 'short') {
    return SHORT_POST;
  }
  if (kind === 'golden') {
    return JSON.parse(
      (await fs.readFile(GOLDEN_POST_PATH, 'utf8')).replace(
        /https:\/\/upload\.wikimedia\.org\/[^"\\\s]+/g,
        PUBLIC_IMAGES.postImage,
      ),
    );
  }
  return JSON.parse(await fs.readFile(POST_PATH, 'utf8'));
}

async function createPost(api: AdminApi, kind: PostKind): Promise<string> {
  const short = kind === 'short';
  const post = await readPost(kind);
  return idOf(
    first(
      await api('POST', 'posts/', {
        posts: [
          {
            title: short ? 'Email test kit short post (temp)' : 'Email test kit post (temp)',
            status: 'draft',
            lexical: JSON.stringify(post),
            // Paid-only, so free members are cut off at the post's paywall card
            // and paid members see everything.
            visibility: 'paid',
            feature_image: PUBLIC_IMAGES.featureImage,
            custom_excerpt: short
              ? 'A post of a few lines, for checking the end of the email.'
              : 'One post with every card Ghost can put in an email, for checking how email clients show them.',
          },
        ],
      }),
      'posts',
    ),
  );
}

// The newsletter Ghost uses when a preview names none: the first active one in
// newsletter order. Read only, for the guide; the kit never changes it.
async function findSiteDefaultNewsletter(api: AdminApi): Promise<SiteDefaultNewsletter> {
  const query = new URLSearchParams({
    filter: 'status:active',
    order: 'sort_order asc,created_at asc,id asc',
    limit: '1',
  });
  const newsletter = first(await api('GET', `newsletters/?${query}`), 'newsletters');
  if (!newsletter) {
    throw new EmailTestKitFailure(
      "This site has no active newsletter, so there's no default newsletter to render.",
    );
  }
  const settings: DesignSettings = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const value = newsletter[key];
    if (value === null || typeof value === 'string' || typeof value === 'boolean') {
      settings[key] = value;
    }
  }
  return { name: String(newsletter.name), settings };
}

async function render(
  api: AdminApi,
  postId: string,
  theme: Theme,
  siteUrl: string,
): Promise<string> {
  // Without a newsletter the preview uses the site's default one.
  const query = new URLSearchParams({
    ...(theme.siteDefault ? {} : { newsletter: NEWSLETTER_SLUG }),
    member_status: theme.memberStatus,
  });
  const preview = first(
    await api('GET', `email_previews/posts/${postId}/?${query}`),
    'email_previews',
  );
  assert(preview && typeof preview.html === 'string');
  const html = replaceLocalImages(preview.html, siteUrl);
  const leftover = findLocalImages(html, siteUrl);
  if (leftover.length > 0) {
    throw new Error(`${theme.file} still has local images: ${leftover.join(', ')}`);
  }
  return html;
}

export type EmailTestKitResult = {
  outputDir: string;
  files: string[];
  // False when only some themes were rendered and the guide and zip were left as they were.
  complete: boolean;
};

// Renders the themes against a running Ghost and writes them to `outputDir`. With every
// theme the folder is replaced and gets the guide and the zip; with some, only their
// files are rewritten. `goldenPost` renders the golden post from Ghost's tests in
// place of the kit's long one. The temporary posts are always deleted.
export async function generateEmailTestKit({
  api,
  siteUrl,
  outputDir,
  themes = THEMES,
  goldenPost = false,
  onProgress = () => {},
}: {
  api: AdminApi;
  siteUrl: string;
  outputDir: string;
  themes?: Theme[];
  goldenPost?: boolean;
  onProgress?: (theme: Theme) => void;
}): Promise<EmailTestKitResult> {
  const newsletterId = themes.some((theme) => !theme.siteDefault)
    ? await findOrCreateNewsletter(api)
    : undefined;
  const siteDefault = themes.some((theme) => theme.siteDefault)
    ? await findSiteDefaultNewsletter(api)
    : undefined;
  // One temporary post per kind the themes ask for, made when first needed.
  const postIds = new Map<PostKind, string>();
  const rendered: { theme: Theme; html: string }[] = [];
  try {
    for (const theme of themes) {
      onProgress(theme);
      const kind: PostKind = theme.shortPost ? 'short' : goldenPost ? 'golden' : 'long';
      const postId = postIds.get(kind) ?? (await createPost(api, kind));
      postIds.set(kind, postId);
      if (!theme.siteDefault) {
        assert(newsletterId);
        await applySettings(api, newsletterId, theme, themeSettings(theme));
      }
      rendered.push({ theme, html: await render(api, postId, theme, siteUrl) });
    }
  } finally {
    for (const postId of postIds.values()) {
      await api('DELETE', `posts/${postId}/`);
    }
  }

  const complete = themes.length === THEMES.length;
  await fs.mkdir(outputDir, { recursive: true });
  if (complete) {
    // Empty the folder instead of removing it: a terminal or Finder window open
    // in it would otherwise be left pointing at a folder that no longer exists.
    for (const entry of await fs.readdir(outputDir)) {
      await fs.rm(path.join(outputDir, entry), { recursive: true, force: true });
    }
  }
  const files = [];
  for (const { theme, html } of rendered) {
    await fs.writeFile(path.join(outputDir, theme.file), html, 'utf8');
    files.push(theme.file);
  }
  if (complete) {
    await fs.writeFile(
      path.join(outputDir, GUIDE_FILE),
      buildGuide(themes, siteDefault, goldenPost),
      'utf8',
    );
    await zip.compress(outputDir, path.join(outputDir, ZIP_FILE), {
      glob: `{*.html,${GUIDE_FILE}}`,
    });
    files.push(GUIDE_FILE, ZIP_FILE);
  }
  return { outputDir, files, complete };
}
