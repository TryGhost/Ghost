import { existsSync } from 'node:fs';
import { testWorkerCount } from '@internal/cfg-test-workers';
if (existsSync('.env')) {
  process.loadEnvFile();
}

/*
 * 1/3 of the number of CPU cores seems to strike a good balance. Each worker
 * runs in its own process (1 core) and gets its own Ghost instance (1 core)
 * while leaving some head room for DBs, frontend dev servers, etc.
 *
 * It's possible to use more workers, but then the total test time and flakiness
 * goes up dramatically.
 */
const getWorkerCount = () => testWorkerCount({ memoryPerWorkerGB: 2, cpusPerWorker: 3 });

/** @type {import('@playwright/test').PlaywrightTestConfig} */
const config = {
  // One budget for every environment. Splitting it lets a correct test fail on a
  // laptop and pass on CI.
  timeout: 60 * 1000,
  expect: {
    timeout: 10 * 1000,
  },
  retries: 0, // Retries open the door to flaky tests. If the test needs retries, it's not a good test or the app is broken.
  maxFailures: process.argv.includes('--ui') ? 0 : 1,
  workers: getWorkerCount(),
  fullyParallel: false,
  reporter: process.env.CI
    ? [
        ['list', { printSteps: true }],
        ['blob'],
        // Per-file durations for CI shard balancing (tools/scripts/ci/e2e-shards.ts).
        ['json', { outputFile: 'json-report/report.json' }],
      ]
    : [
        ['list', { printSteps: true }],
        ['html', { open: 'never' }],
      ],
  use: {
    // Base URL will be set dynamically per test via fixture
    baseURL: process.env.GHOST_BASE_URL || 'http://localhost:2368',
    trace: 'retain-on-failure',
    browserName: 'chromium',
    // New users default to the "system" appearance preference, which follows the
    // OS colour scheme. Pin it to light so admin theme state stays deterministic
    // across the suite; theme-specific tests opt into other schemes explicitly.
    colorScheme: 'light',
  },
  testDir: './',
  testMatch: ['tests/**/*.test.{js,ts}'],
  projects: [
    {
      name: 'global-setup',
      testMatch: /global\.setup\.ts/,
      testDir: './tests',
      teardown: 'global-teardown',
      timeout: 60 * 1000, // 60 seconds for setup
    },
    {
      name: 'main',
      testIgnore: [
        '**/*.setup.ts',
        '**/*.teardown.ts',
        'analytics/**/*.test.ts',
        'stripe-fixtures/**/*.test.ts',
        'fake-services/**/*.test.ts',
        'frontend-apps/**/*.test.ts',
      ],
      testDir: './tests',
      use: {
        viewport: { width: 1920, height: 1080 },
      },
      dependencies: ['global-setup'],
    },
    {
      name: 'fixtures',
      testDir: './tests',
      testMatch: [
        'stripe-fixtures/**/*.test.ts',
        'fake-services/**/*.test.ts',
        'frontend-apps/**/*.test.ts',
      ],
    },
    {
      name: 'analytics',
      testDir: './tests',
      testMatch: ['analytics/**/*.test.ts'],
      use: {
        viewport: { width: 1920, height: 1080 },
      },
      dependencies: ['global-setup'],
    },
    {
      name: 'global-teardown',
      testMatch: /global\.teardown\.ts/,
      testDir: './tests',
    },
  ],
};

export default config;
