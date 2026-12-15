// Boots a production image on a fresh MySQL database, then requires the site and
// Admin to answer. Runs on bare node in job_docker (no pnpm install): builtins only.

import { execFile, spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEFAULT_MYSQL_IMAGE = 'mysql:8.0';
const GHOST_PORT = 2368;
const MYSQL_TIMEOUT_MS = 120_000;
const FIRST_BOOT_TIMEOUT_MS = 180_000;
const SERVE_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const LOG_TAIL_LINES = '200';

// The first boot logs every table it creates: fold it in a GitHub Actions log.
const GROUP_START = process.env.GITHUB_ACTIONS ? '::group::' : '';
const GROUP_END = process.env.GITHUB_ACTIONS ? '::endgroup::' : '';

/** Paths that must answer 200: the site root and Admin's index.html. */
const REQUIRED_PATHS = ['/', '/ghost/'];

export interface Options {
  image: string;
  mysqlImage: string;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

async function docker(...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('docker', args, { maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

async function dockerSucceeds(...args: string[]): Promise<boolean> {
  try {
    await docker(...args);
    return true;
  } catch {
    return false;
  }
}

/** Runs docker with its output passed through, and resolves with the exit code. */
function dockerStreamed(args: string[], timeoutMs: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: 'inherit', timeout: timeoutMs });
    child.on('error', reject);
    child.on('close', resolve);
  });
}

async function printLogs(container: string): Promise<void> {
  console.error(`\n--- last ${LOG_TAIL_LINES} log lines of ${container} ---`);
  await dockerStreamed(['logs', '--tail', LOG_TAIL_LINES, container], REQUEST_TIMEOUT_MS).catch(
    () => null,
  );
  console.error(`--- end of ${container} logs ---\n`);
}

async function ensureImage(image: string): Promise<void> {
  if (await dockerSucceeds('image', 'inspect', image)) {
    return;
  }
  console.log(`Pulling ${image}`);
  try {
    await docker('pull', '--quiet', image);
  } catch (error) {
    throw new Error(`Could not pull ${image}: ${(error as Error).message}`);
  }
}

async function startMySQL(name: string, network: string, image: string): Promise<void> {
  await docker(
    'run',
    '--detach',
    '--name',
    name,
    '--network',
    network,
    '--tmpfs',
    '/var/lib/mysql',
    '--env',
    'MYSQL_DATABASE=ghost',
    '--env',
    'MYSQL_ROOT_PASSWORD=root',
    image,
  );

  // Over TCP: the entrypoint's setup server only listens on a socket.
  const deadline = Date.now() + MYSQL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (
      await dockerSucceeds(
        'exec',
        name,
        'mysqladmin',
        'ping',
        '-h',
        '127.0.0.1',
        '-uroot',
        '-proot',
        '--silent',
      )
    ) {
      return;
    }
    await sleep(500);
  }

  await printLogs(name);
  throw new Error(`MySQL did not accept connections within ${seconds(MYSQL_TIMEOUT_MS)}`);
}

async function request(url: string): Promise<{ status?: number; error?: string }> {
  try {
    const response = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    await response.arrayBuffer();
    return { status: response.status };
  } catch (error) {
    const cause = (error as Error).cause as Error | undefined;
    return { error: cause?.message || (error as Error).message };
  }
}

/** Waits out connection errors and the 503 Ghost serves while it boots. */
async function requireOk(
  container: string,
  baseUrl: string,
  path: string,
  deadline: number,
): Promise<void> {
  let last = 'no response';

  while (Date.now() < deadline) {
    const { status, error } = await request(`${baseUrl}${path}`);
    if (status === 200) {
      console.log(`GET ${path} answered 200`);
      return;
    }
    if (status !== undefined && status !== 503) {
      throw new Error(`GET ${path} answered ${status}, expected 200`);
    }
    last = status === undefined ? `${error}` : `status ${status}`;

    if ((await docker('inspect', '--format', '{{.State.Running}}', container)) !== 'true') {
      const exitCode = await docker('inspect', '--format', '{{.State.ExitCode}}', container);
      throw new Error(`Ghost exited with code ${exitCode} before GET ${path} answered 200`);
    }
    await sleep(250);
  }

  throw new Error(
    `GET ${path} did not answer 200 within ${seconds(SERVE_TIMEOUT_MS)} (last: ${last})`,
  );
}

export async function checkImageBoot({ image, mysqlImage }: Options): Promise<void> {
  const id = `ghost-boot-check-${process.pid}`;
  const mysql = `${id}-mysql`;
  const firstBoot = `${id}-first-boot`;
  const ghost = `${id}-ghost`;

  // Production logs to a file by default; stdout is what `docker logs` can show.
  const ghostEnv = [
    'database__client=mysql',
    `database__connection__host=${mysql}`,
    'database__connection__user=root',
    'database__connection__password=root',
    'database__connection__database=ghost',
    'logging__transports=["stdout"]',
  ].flatMap((variable) => ['--env', variable]);

  const startedAt = Date.now();
  let phaseStartedAt = startedAt;
  const timings: string[] = [];
  const endPhase = (label: string) => {
    timings.push(`${label} ${seconds(Date.now() - phaseStartedAt)}`);
    phaseStartedAt = Date.now();
  };

  try {
    await docker('network', 'create', id);
    await Promise.all([ensureImage(image), startMySQL(mysql, id, mysqlImage)]);
    endPhase('image and MySQL');

    console.log(`${GROUP_START}Booting ${image} on a fresh database`);
    const exitCode = await dockerStreamed(
      [
        'run',
        '--name',
        firstBoot,
        '--network',
        id,
        ...ghostEnv,
        '--env',
        'GHOST_CI_SHUTDOWN_AFTER_BOOT=1',
        image,
      ],
      FIRST_BOOT_TIMEOUT_MS,
    );
    if (GROUP_END) {
      console.log(GROUP_END);
    }
    if (exitCode !== 0) {
      throw new Error(
        exitCode === null
          ? `Ghost did not finish booting on a fresh database within ${seconds(FIRST_BOOT_TIMEOUT_MS)}`
          : `Ghost exited with code ${exitCode} while booting on a fresh database (output above)`,
      );
    }
    endPhase('first boot');

    console.log('Starting Ghost');
    await docker(
      'run',
      '--detach',
      '--name',
      ghost,
      '--network',
      id,
      '--publish',
      `127.0.0.1::${GHOST_PORT}`,
      ...ghostEnv,
      '--env',
      'server__host=0.0.0.0',
      image,
    );
    const hostPort = (await docker('port', ghost, `${GHOST_PORT}/tcp`)).match(/:(\d+)$/m)?.[1];
    if (!hostPort) {
      throw new Error('Could not read the published port of the Ghost container');
    }

    try {
      const deadline = Date.now() + SERVE_TIMEOUT_MS;
      for (const path of REQUIRED_PATHS) {
        await requireOk(ghost, `http://127.0.0.1:${hostPort}`, path, deadline);
      }
    } catch (error) {
      await printLogs(ghost);
      throw error;
    }
    endPhase('serve');

    console.log(
      `Image boot check passed in ${seconds(Date.now() - startedAt)} (${timings.join(', ')})`,
    );
  } finally {
    await dockerSucceeds('rm', '--force', '--volumes', mysql, firstBoot, ghost);
    await dockerSucceeds('network', 'rm', id);
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      image: { type: 'string' },
      'mysql-image': { type: 'string', default: DEFAULT_MYSQL_IMAGE },
    },
  });

  if (!values.image) {
    console.error(
      'Usage: node tools/scripts/ci/check-image-boot.ts --image <image> [--mysql-image <image>]',
    );
    process.exit(2);
  }

  try {
    await checkImageBoot({ image: values.image, mysqlImage: values['mysql-image'] });
  } catch (error) {
    console.error(
      `${process.env.GITHUB_ACTIONS ? '::error::' : ''}Image boot check failed: ${(error as Error).message}`,
    );
    process.exit(1);
  }
}
