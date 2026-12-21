import dns from 'dns';
import path from 'path';
import {defineConfig, devices} from '@playwright/test';
import {fileURLToPath} from 'url';
import {E2E_PORT} from './test/test-server.ts';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// disable the reordering behavior. Vite will then print the address as localhost https://vitejs.dev/config/server-options.html#server-host
dns.setDefaultResultOrder('verbatim');

// PLAYWRIGHT_FORCE_ASYNC_LOADER=1 is set in the test:acceptance script:
// Node 22.15+'s synchronous module hooks (module.registerHooks), which
// Playwright prefers when available, cannot handle CJS require() of ESM-only
// packages (jsdom 29's html-encoding-sniffer → @exodus/bytes chain fails with
// "request for X is not in cache"). The async loader path handles it fine.
// Fixed in Node 24.x — drop the flag when the workspace moves off Node 22.

export {E2E_PORT};
export default defineConfig({
    outputDir: path.resolve(__dirname, 'test-results'),
    testDir: './test/e2e',
    /* Fail the build on CI if you accidentally left test.only in the source code. */
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    // A broken build times out every test, so stop once failures pile up.
    maxFailures: process.env.CI ? 10 : 0,
    workers: process.env.CI ? '100%' : undefined,
    /* Reporter to use. See https://playwright.dev/docs/test-reporters */
    reporter: process.env.CI ? [['github'], ['html']] :
              process.env.PLAYWRIGHT_HTML_REPORT ? [['html'], ['list']] :
              [['list']],
    timeout: 10000,
    expect: {
        timeout: 5000
    },
    /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
    use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
        baseURL: `http://localhost:${E2E_PORT}`,

        /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
        trace: 'on-first-retry',
        video: 'on-first-retry',
        launchOptions: {
            slowMo: parseInt(process.env.PLAYWRIGHT_SLOWMO) || 0,
            // force GPU hardware acceleration
            // (even in headless mode)
            args: ['--use-gl=egl']
        },
        headless: process.env.PLAYWRIGHT_HEADED ? false : true
    },
    projects: [
        {
            name: 'chromium',
            use: {...devices['Desktop Chrome']},
            testIgnore: /.*chrome.test.ts/
        },
        {
            // Google Chrome ships the H.264 codec; Playwright's Chromium doesn't
            name: 'chrome',
            use: {...devices['Desktop Chrome'], channel: 'chrome'},
            testMatch: /.*chrome.test.ts/
        },
        {
            // Lexical's own editing tests, run against Koenig. See test/lexical-suite/README.md.
            name: 'lexical-suite',
            // Since 0.43 Lexical runs these tests with a 50 ms pause between
            // Playwright actions, so that each key reaches the editor after
            // Chrome has reported the caret move before it, as a person's would
            use: {
                ...devices['Desktop Chrome'],
                launchOptions: {
                    slowMo: parseInt(process.env.PLAYWRIGHT_SLOWMO) || 50,
                    args: ['--use-gl=egl']
                }
            },
            timeout: 60000,
            testDir: './test/lexical-suite/upstream',
            testMatch: /.*\.spec\.mjs/
        },
        // Playwright's Firefox, run on its own by `pnpm test:acceptance:firefox`
        // because it adds as much time as the chromium project. Tests that
        // fail in Firefox say why with fixmeInFirefox.
        ...(process.env.KOENIG_TEST_FIREFOX ? [{
            name: 'firefox',
            use: {
                ...devices['Desktop Firefox'],
                launchOptions: {slowMo: parseInt(process.env.PLAYWRIGHT_SLOWMO) || 0}
            },
            testIgnore: /.*chrome.test.ts/
        }] : [])
    ],

    /* Run local dev server before starting the tests */
    webServer: {
        command: `pnpm dev:test`,
        url: `http://localhost:${E2E_PORT}`,
        reuseExistingServer: false,
        timeout: 10000
    }
});
