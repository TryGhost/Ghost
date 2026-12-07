#!/usr/bin/env node

// Renders the email test kit from the running local Ghost. gx runs this with the
// checkout's development environment, so `url` and the database settings point at
// this checkout's Ghost and no Admin API key is needed from the person running it.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import '../../ghost/core/server/overrides.js';
import db from '../../ghost/core/server/data/db/index.js';
import {
  EmailTestKitFailure,
  ZIP_FILE,
  createAdminApi,
  generateEmailTestKit,
} from './lib/email-test-kit/kit.ts';
import { THEMES, findTheme } from './lib/email-test-kit/themes.ts';

const OUTPUT_DIR = fileURLToPath(new URL('../../email-test-kit/', import.meta.url));
const NOT_RUNNING = 'Ghost isn’t running. Start it with `pnpm dev:up` and try again.';

function usage() {
  console.log(`Usage: pnpm gx generate email-test-kit [theme] [--golden-post] [--no-open]

Renders the kit's post as ${THEMES.length} newsletter emails, one per design theme,
and writes them, a guide and a zip to email-test-kit/ for uploading to Parcel.

  theme          Rewrite only this theme's file. One of: ${THEMES.map((theme) => theme.id).join(', ')}
  --golden-post  Render the short golden post from Ghost's tests instead of the kit's
                 long post, so each email fits in an inbox preview
  --no-open      Don't open the folder in Finder afterwards

Needs the local Ghost running (pnpm dev:up).`);
}

// Reads an Admin API key Ghost already has, so the kit needs nothing from the person
// running it. Zapier's built-in integration exists on every site and has full Admin
// access; any other integration with the same role works too.
async function findAdminApiKey(): Promise<{ id: string; secret: string }> {
  let row: unknown;
  try {
    row = await db
      .knex('api_keys')
      .join('roles', 'roles.id', 'api_keys.role_id')
      .leftJoin('integrations', 'integrations.id', 'api_keys.integration_id')
      .where({ 'api_keys.type': 'admin', 'roles.name': 'Admin Integration' })
      .whereNull('api_keys.user_id')
      .orderByRaw("integrations.slug = 'zapier' desc")
      .first('api_keys.id', 'api_keys.secret');
  } catch {
    throw new EmailTestKitFailure(NOT_RUNNING);
  } finally {
    await db.knex.destroy();
  }
  if (
    !row ||
    typeof row !== 'object' ||
    !('id' in row && typeof row.id === 'string') ||
    !('secret' in row && typeof row.secret === 'string')
  ) {
    throw new EmailTestKitFailure('Ghost has no Admin API key the email test kit can use.');
  }
  return { id: row.id, secret: row.secret };
}

async function ensureGhostIsRunning(siteUrl: string) {
  try {
    const res = await fetch(new URL('ghost/api/admin/site/', siteUrl));
    if (!res.ok) {
      throw new Error(String(res.status));
    }
  } catch {
    throw new EmailTestKitFailure(NOT_RUNNING);
  }
}

// Opens the folder in Finder. It's a convenience, so it never fails the command.
function openFolder(dir: string) {
  try {
    const child = spawn('open', [dir], { stdio: 'ignore', detached: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Nothing to do: the summary already says where the files are.
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    usage();
    return;
  }
  const noOpen = args.includes('--no-open');
  const goldenPost = args.includes('--golden-post');
  const positional = args.filter((arg) => arg !== '--no-open' && arg !== '--golden-post');
  const unknownFlag = positional.find((arg) => arg.startsWith('-'));
  if (unknownFlag || positional.length > 1) {
    usage();
    process.exitCode = 1;
    return;
  }
  const themeId = positional[0];
  const theme = themeId === undefined ? undefined : findTheme(themeId);
  if (themeId !== undefined && !theme) {
    console.error(
      `There's no '${themeId}' theme. Choose one of: ${THEMES.map((item) => item.id).join(', ')}.`,
    );
    process.exitCode = 1;
    return;
  }

  const siteUrl = process.env.url ?? 'http://localhost:2368/';
  await ensureGhostIsRunning(siteUrl);
  const api = createAdminApi({ siteUrl, apiKey: await findAdminApiKey() });

  const result = await generateEmailTestKit({
    api,
    siteUrl,
    outputDir: OUTPUT_DIR,
    ...(theme ? { themes: [theme] } : {}),
    goldenPost,
    onProgress: (item) => console.log(`Rendering ${item.file}`),
  });

  console.log('');
  if (result.complete) {
    console.log(`Wrote ${THEMES.length} emails, GUIDE.md and ${ZIP_FILE} to ${result.outputDir}`);
    console.log(`Upload ${ZIP_FILE} (or the HTML files) to Parcel and follow GUIDE.md.`);
  } else {
    console.log(`Rewrote ${result.files.join(', ')} in ${result.outputDir}`);
    console.log(`${ZIP_FILE} was not rebuilt. Run without a theme to rebuild it.`);
  }

  if (process.platform === 'darwin' && process.stdout.isTTY && !noOpen) {
    openFolder(result.outputDir);
  }
}

main().catch((error: unknown) => {
  if (error instanceof EmailTestKitFailure) {
    console.error(error.message);
  } else {
    console.error('Error:', error instanceof Error ? error.message : String(error));
  }
  process.exitCode = 1;
});
