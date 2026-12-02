import assert from 'node:assert/strict';
import path from 'node:path';
import sinon from 'sinon';
import supertest from 'supertest';
import { DateTime } from 'luxon';
import { afterAll, beforeAll } from 'vitest';

const fs = require('fs-extra');
const testUtils = require('../utils');
const configUtils = require('../utils/config-utils');
const settingsCache = require('../../core/shared/settings-cache');
const themeActivator = require('../../core/server/services/themes/activate');
const models = require('../../core/server/models');

const THEME = 'theme-data-shape-theme';

// Prints the names of the fields the theme receives, not their values, plus
// one staff-only value, so a test can compare what each kind of page hands a
// theme for the same kind of post.
const THEME_FILES: Record<string, string> = {
  'package.json': JSON.stringify({
    name: THEME,
    description: 'Theme that prints the fields a post page receives',
    version: '1.0.0',
    license: 'MIT',
    config: { posts_per_page: 25 },
  }),
  'index.hbs': '',
  'default.hbs':
    '<!DOCTYPE html><html><head>{{ghost_head}}</head><body>{{{body}}}{{ghost_foot}}</body></html>',
  'post.hbs': [
    '{{!< default}}',
    '{{#post}}',
    '<p class="post-keys">{{#each this}}{{@key}} {{/each}}</p>',
    '<p class="primary-author-keys">{{#each primary_author}}{{@key}} {{/each}}</p>',
    '<p class="author-keys">{{#each authors}}{{#each this}}{{@key}} {{/each}}{{/each}}</p>',
    '<p class="primary-tag-keys">{{#each primary_tag}}{{@key}} {{/each}}</p>',
    '<p class="tag-keys">{{#each tags}}{{#each this}}{{@key}} {{/each}}{{/each}}</p>',
    '<p class="tier-keys">{{#each tiers}}{{#each this}}{{@key}} {{/each}}{{/each}}</p>',
    '<p class="primary-author-email">{{primary_author.email}}</p>',
    '<p class="status">{{status}}</p>',
    '<p class="type">{{type}}</p>',
    '<p class="url">{{url absolute="true"}}</p>',
    '<p class="comments">{{#if comments}}shown{{/if}}</p>',
    '{{/post}}',
  ].join('\n'),
};

async function writeAndActivateTheme() {
  const themesPath = configUtils.config.getContentPath('themes');
  for (const [relPath, contents] of Object.entries(THEME_FILES)) {
    const filePath = path.join(themesPath, THEME, relPath);
    await fs.ensureDir(path.dirname(filePath));
    await fs.writeFile(filePath, contents);
  }
  await themeActivator.loadAndActivate(THEME);
}

type Page = Record<
  'post' | 'primaryAuthor' | 'author' | 'primaryTag' | 'tag' | 'tier',
  Set<string>
> &
  Record<'email' | 'status' | 'type' | 'url' | 'comments' | 'canonical', string>;

function readPage(html: string): Page {
  const text = (className: string) => {
    const match = html.match(new RegExp(`<p class="${className}">([^<]*)</p>`));
    assert.ok(match, `theme rendered ${className}`);
    return match[1].trim();
  };
  const keys = (className: string) => new Set(text(className).split(/\s+/).filter(Boolean));
  const canonical = html.match(/<link rel="canonical" href="([^"]*)"/);
  assert.ok(canonical, 'page has a canonical link');

  return {
    post: keys('post-keys'),
    primaryAuthor: keys('primary-author-keys'),
    author: keys('author-keys'),
    primaryTag: keys('primary-tag-keys'),
    tag: keys('tag-keys'),
    tier: keys('tier-keys'),
    email: text('primary-author-email'),
    status: text('status'),
    type: text('type'),
    url: text('url'),
    comments: text('comments'),
    canonical: canonical[1],
  };
}

describe('Frontend: data a theme receives on post previews and email post pages', function () {
  let published: Page;
  let preview: Page;
  let previewWithoutAccess: Page;
  let emailPost: Page;
  let scheduledEmailPreview: Page;
  let draftUuid: string;
  let sentUuid: string;
  let scheduledEmailUuid: string;

  beforeAll(async function () {
    const originalSettingsCacheGetFn = settingsCache.get;
    sinon.stub(settingsCache, 'get').callsFake(function (key: any, options: any) {
      if (key === 'active_theme') {
        return THEME;
      }
      if (key === 'comments_enabled') {
        return 'all';
      }
      return originalSettingsCacheGetFn(key, options);
    });

    await testUtils.startGhost({ forceStart: true, copyThemes: true });
    await writeAndActivateTheme();
    const request = supertest.agent(configUtils.config.get('url'));

    const newsletter = await models.Newsletter.findOne({ status: 'active' });
    const [publishedPost, draftPost, paidDraftPost, sentPost, scheduledEmailPost] =
      await testUtils.fixtures.insertPosts([
        { title: 'Shape published', status: 'published', tags: [{ name: 'Shape tag' }] },
        { title: 'Shape draft', status: 'draft', tags: [{ name: 'Shape tag' }] },
        { title: 'Shape paid draft', status: 'draft', visibility: 'paid' },
        {
          title: 'Shape sent',
          status: 'sent',
          tags: [{ name: 'Shape tag' }],
          posts_meta: { email_only: true },
        },
        {
          title: 'Shape scheduled email',
          status: 'scheduled',
          published_at: DateTime.now().plus({ days: 1 }).toISO(),
          newsletter_id: newsletter.id,
          posts_meta: { email_only: true },
        },
      ]);
    draftUuid = draftPost.get('uuid');
    sentUuid = sentPost.get('uuid');
    scheduledEmailUuid = scheduledEmailPost.get('uuid');

    const render = async (url: string) => readPage((await request.get(url).expect(200)).text);
    published = await render(`/${publishedPost.get('slug')}/`);
    preview = await render(`/p/${draftUuid}/?member_status=paid`);
    previewWithoutAccess = await render(`/p/${paidDraftPost.get('uuid')}/?member_status=free`);
    emailPost = await render(`/email/${sentUuid}/`);
    scheduledEmailPreview = await render(`/p/${scheduledEmailUuid}/?member_status=paid`);
  });

  afterAll(async function () {
    sinon.restore();
    await testUtils.stopGhost();
  });

  it('does not show a staff email on a post preview or an email post page', async function () {
    const owner = await models.User.getOwnerUser();
    assert.ok(owner.get('email'));
    assert.equal(published.email, '');
    assert.equal(preview.email, '');
    assert.equal(emailPost.email, '');
  });

  it('gives a post preview the published page’s author, tag and tier fields', function () {
    assert.ok(published.primaryAuthor.size > 0);
    assert.deepEqual(preview.primaryAuthor, published.primaryAuthor);
    assert.deepEqual(preview.author, published.author);
    assert.deepEqual(preview.primaryTag, published.primaryTag);
    assert.deepEqual(preview.tag, published.tag);
    assert.deepEqual(preview.tier, published.tier);
  });

  it('gives an email post page the published page’s author, tag and tier fields', function () {
    assert.deepEqual(emailPost.primaryAuthor, published.primaryAuthor);
    assert.deepEqual(emailPost.author, published.author);
    assert.deepEqual(emailPost.primaryTag, published.primaryTag);
    assert.deepEqual(emailPost.tag, published.tag);
    assert.deepEqual(emailPost.tier, published.tier);
  });

  it('gives a post preview the published page’s post fields, plus its status and type', function () {
    assert.deepEqual(preview.post, new Set([...published.post, 'status', 'type']));
    assert.equal(preview.status, 'draft');
    assert.equal(preview.type, 'post');
  });

  it('gives an email post page the published page’s post fields', function () {
    assert.deepEqual(emailPost.post, published.post);
  });

  it('shows comments on a post preview when the member it shows the post as has access', function () {
    assert.equal(published.comments, 'shown');
    assert.equal(preview.comments, 'shown');
    assert.equal(previewWithoutAccess.comments, '');
  });

  it('does not show comments on an email post page', function () {
    assert.equal(emailPost.comments, '');
  });

  it('gives a post preview its preview URL', function () {
    assert.equal(preview.url, new URL(`/p/${draftUuid}/`, configUtils.config.get('url')).href);
  });

  it('gives the preview of an unsent email-only post its preview URL', function () {
    const previewUrl = new URL(`/p/${scheduledEmailUuid}/`, configUtils.config.get('url')).href;
    assert.equal(scheduledEmailPreview.url, previewUrl);
  });

  it('gives an email post page its own URL', function () {
    const emailUrl = new URL(`/email/${sentUuid}/`, configUtils.config.get('url')).href;
    assert.equal(emailPost.url, emailUrl);
    assert.equal(emailPost.canonical, emailUrl);
  });
});
