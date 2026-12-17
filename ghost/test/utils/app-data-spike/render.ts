import type { Knex } from 'knex';
import { AsyncLocalStorage } from 'node:async_hooks';
import express from 'express';
import { escapeExpression } from 'handlebars';
import {
  allowed,
  etag,
  renderGrants,
  parseStoredOutput,
  publicKey,
  publication,
  unpack,
} from './policy';
import { fields, values } from './schema';

type Entry = { app: string; target: string; url: string; reason: string | null };
type Render = {
  head: string;
  foot: string;
  entries: Entry[];
  issues: { app: string; target: string; reason: string }[];
  sources: { script: string[]; style: string[] };
  claim: string | null;
};

async function load(db: Knex, r: 'site' | 'posts', post?: string) {
  const q = renderGrants(db)
    .join(fields(r) + ' as f', 'f.holder', 'a.id')
    .join(values(r) + ' as v', function () {
      this.on('f.namespace', 'v.namespace').andOn('f.field_key', 'v.field_key');
    })
    .where('f.field_key', publicKey)
    .select('v.value_text', 'p.claim')
    .orderBy('a.current_app_id');
  if (post) {
    q.where('v.post_id', post);
  }
  const rows = await q;
  return rows.map((row) => ({
    g: unpack(row),
    target: post ?? 'site',
    raw: row.value_text as string,
    claim: row.claim as string | null,
  }));
}

function compile(rows: Awaited<ReturnType<typeof load>>): Render {
  const head: string[] = [];
  const foot: string[] = [];
  const entries: Entry[] = [];
  const issues: Render['issues'] = [];
  const script = new Set<string>();
  const style = new Set<string>();
  let claim: string | null = null;
  for (const { g, raw, target, claim: owner } of rows) {
    if (target !== 'site' && !g.scopes.includes('post:read')) {
      continue;
    }
    const value = parseStoredOutput(raw);
    if (!value) {
      issues.push({ app: g.app, target, reason: 'invalid output' });
      continue;
    }
    if (value.well_known && g.verification && !owner) {
      issues.push({ app: g.app, target, reason: 'path occupied or unclaimed' });
    }
    if (g.verification && owner === publication && target === 'site') {
      claim = value.well_known?.[publication] ?? null;
    }
    if (g.metadata) {
      for (const item of value.web_metadata?.meta ?? []) {
        head.push(`<meta name="${item.name}" content="${escapeExpression(item.content)}">`);
      }
      for (const item of value.web_metadata?.links ?? []) {
        head.push(`<link rel="${item.rel}" href="${escapeExpression(item.href)}">`);
      }
    }
    function permit(url: string) {
      const reason = !g.injection
        ? 'permission removed'
        : !allowed(g, url)
          ? 'origin removed'
          : null;
      entries.push({ app: g.app, target, url, reason });
      return !reason;
    }
    for (const { src, attributes, placement } of value.code_injection?.scripts ?? []) {
      if (!permit(src)) {
        continue;
      }
      script.add(new URL(src).origin);
      const attrs = Object.entries(attributes ?? {})
        .map(([k, v]) => ` ${k}="${escapeExpression(v)}"`)
        .join('');
      (placement === 'head' ? head : foot).push(
        `<script src="${escapeExpression(src)}"${attrs}></script>`,
      );
    }
    for (const { href } of value.code_injection?.stylesheets ?? []) {
      if (!permit(href)) {
        continue;
      }
      style.add(new URL(href).origin);
      head.push(`<link rel="stylesheet" href="${escapeExpression(href)}">`);
    }
  }
  return {
    head: head.join('\n'),
    foot: foot.join('\n'),
    entries,
    issues,
    sources: { script: [...script], style: [...style] },
    claim,
  };
}

export function renderer(db: Knex, base = '') {
  // Cache only the rendered fragment. Re-read all dependencies in one snapshot
  // before reuse, including policy changes committed on another connection.
  const cache = new Map<string, Render>();
  // Exercise an HTTP boundary without installing a policy on the Ghost server.
  // This report-only header represents the app sources alone.
  const response = new AsyncLocalStorage<express.Response>();
  function withReport(root: express.RequestHandler) {
    const app = express();
    app.use((req, res, next) => response.run(res, () => root(req, res, next)));
    return app;
  }
  async function render(post?: string) {
    const rows = await db.transaction(async (trx) => [
      ...(await load(trx, 'site')),
      ...(post ? await load(trx, 'posts', post) : []),
    ]);
    const key = etag(rows);
    let result = cache.get(key);
    if (!result) {
      result = compile(rows);
      if (cache.size >= 64) {
        cache.clear();
      }
      cache.set(key, result);
    }
    return result;
  }
  const wellKnown = express();
  wellKnown.get('/.well-known/' + publication + base, async (_req, res, next) => {
    try {
      const { claim } = await render();
      res.set('Cache-Control', 'no-store');
      if (!claim) {
        return res.sendStatus(404);
      }
      res.type('text/plain').send(claim);
    } catch (error) {
      next(error);
    }
  });
  // Register only on the test Ghost instance. Keep services and unfiltered data
  // entirely outside the theme context. Both helpers share the same render.
  function hookTheme() {
    const { hbs, SafeString } = require('../../../core/frontend/services/handlebars');
    const {
      registerAsyncThemeHelper,
    } = require('../../../core/frontend/services/helpers/handlebars');
    const saved = { ...hbs.handlebars.helpers };
    const page = new WeakMap<object, Promise<Render | null>>();
    const helpers: { head: Function; foot: Function } = {
      head: require('../../../core/frontend/helpers/ghost_head'),
      foot: require('../../../core/frontend/helpers/ghost_foot'),
    };
    for (const part of ['head', 'foot'] as const) {
      registerAsyncThemeHelper(
        'ghost_' + part,
        async function (
          this: unknown,
          options: { data: { root: { post?: { id: string }; statusCode?: number } } },
        ) {
          const root = options.data.root;
          const original = await helpers[part].call(this, options);
          if ((root.statusCode ?? 200) >= 400) {
            return original;
          }
          const pending =
            page.get(root) ??
            render(root.post?.id).catch(() => {
              // Avoid logging raw query parameters, app values or credential material.
              require('@tryghost/logging').warn('Could not load app output for this page');
              return null;
            });
          page.set(root, pending);
          const result = await pending;
          if (!result) {
            return original;
          }
          const res = response.getStore();
          if (res && !res.headersSent) {
            const { script, style } = result.sources;
            res.set(
              'Content-Security-Policy-Report-Only',
              ["script-src 'self'", ...script, "; style-src 'self'", ...style].join(' '),
            );
          }
          return new SafeString([String(original ?? ''), result[part]].join('\n'));
        },
      );
    }
    return () => {
      for (const key of ['ghost_head', 'ghost_foot']) {
        hbs.registerHelper(key, saved[key]);
      }
    };
  }
  return { render, wellKnown, hookTheme, withReport };
}
