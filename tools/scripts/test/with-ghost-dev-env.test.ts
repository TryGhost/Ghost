import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';

// A checkout of its own holding the script, as it runs from the repository
function scriptCheckout(t: { after: (fn: () => void) => void }): string {
  const root = mkdtempSync(join(tmpdir(), 'ghost-dev-env-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '--quiet', root]).status, 0);
  for (const file of ['with-ghost-dev-env.ts', 'lib/dev-compose.ts', 'lib/ghost-dev-env.ts']) {
    const target = join(root, 'tools/scripts', file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(new URL(`../${file}`, import.meta.url), target);
  }
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  return root;
}

describe('with-ghost-dev-env', { skip: process.platform === 'win32' }, () => {
  it('stops its command when the nx that started it exits', { timeout: 10_000 }, async (t) => {
    const root = scriptCheckout(t);

    const nx = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    t.after(() => nx.kill('SIGKILL'));
    const command =
      'process.stdout.write(String(process.pid) + "\\n"); setInterval(() => {}, 1000)';
    const wrapper = spawn(
      process.execPath,
      [join(root, 'tools/scripts/with-ghost-dev-env.ts'), process.execPath, '-e', command],
      {
        detached: true,
        stdio: ['ignore', 'pipe', 'inherit'],
        env: {
          ...process.env,
          NX_INVOCATION_ROOT_PID: String(nx.pid),
          DEV_COMPOSE_FILES: '',
          COMPOSE_PROFILES: '',
          MAILGUN_API_KEY: '',
        },
      },
    );
    t.after(() => {
      try {
        process.kill(-wrapper.pid!, 'SIGKILL');
      } catch {
        // Already stopped.
      }
    });
    const [output] = (await once(wrapper.stdout, 'data')) as [Buffer];
    const pid = Number(String(output).trim());

    const exit = once(wrapper, 'exit');
    nx.kill('SIGKILL');
    await exit;
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  });

  it("points the embed renderer setting at the dev server's renderer hostname", (t) => {
    const root = scriptCheckout(t);
    const setting = (overrides: Record<string, string> = {}) => {
      const env = { ...process.env };
      delete env.url;
      delete env.GHOST_DEV_HOSTNAME;
      delete env.security__embedPreviewUrl;
      const { stdout, status } = spawnSync(
        process.execPath,
        [
          join(root, 'tools/scripts/with-ghost-dev-env.ts'),
          process.execPath,
          '-e',
          'process.stdout.write(process.env.security__embedPreviewUrl ?? "unset")',
        ],
        {
          encoding: 'utf8',
          env: {
            ...env,
            GHOST_DEV_PORT: '2468',
            DEV_COMPOSE_FILES: '',
            COMPOSE_PROFILES: '',
            MAILGUN_API_KEY: '',
            ...overrides,
          },
        },
      );
      assert.equal(status, 0);
      return stdout;
    };

    assert.equal(setting(), 'http://embed.localhost:2468/');
    assert.equal(setting({ url: 'http://127.0.0.1:2468/' }), 'http://embed.localhost:2468/');
    // An https page can't frame it over http
    assert.equal(setting({ url: 'https://site.example/' }), 'unset');
    // The renderer doesn't let an http page off this machine frame it
    assert.equal(setting({ url: 'http://192.168.1.20:2468/' }), 'unset');
    assert.equal(setting({ url: 'site.example' }), 'unset');
    assert.equal(
      setting({ security__embedPreviewUrl: 'https://renderer.example/' }),
      'https://renderer.example/',
    );
  });
});
