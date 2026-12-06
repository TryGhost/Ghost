// Every copied Lexical test that Koenig does not pass is listed in an
// expectations file, which mirrors the spec's path under expectations/:
// upstream/e2e/TextEntry.spec.mjs → expectations/e2e/TextEntry.spec.ts.
//
// A listed test still runs and is expected to fail, so the suite stays green
// and Playwright reports any listed test that starts passing. Tests for
// features Koenig doesn't have, and tests that only fail some of the time, are
// skipped instead.
//
// Set LEXICAL_SUITE_IGNORE_EXPECTATIONS=1 to run every test as Lexical wrote
// it, for example after a Lexical upgrade, to see which listed differences
// remain.
import fs from 'node:fs';
import path from 'node:path';
import type {TestInfo} from '@playwright/test';

const SUITE_DIR = path.resolve(import.meta.dirname, '..');

// What the person porting a test concluded when it failed. This is a first
// check, not a decision; `verdict` records the decision once reviewed.
export type InitialCheck =
    // Koenig code deliberately changes this behaviour (name it in `evidence`).
    | 'likely-intentional'
    // No Koenig code explains the difference.
    | 'likely-koenig-bug'
    // The test also fails in Lexical's own playground at this version.
    | 'lexical-bug'
    // The adapter can't reproduce what the test does in Koenig.
    | 'harness'
    // Koenig doesn't have the feature under test. The test is skipped.
    | 'not-applicable';

export type Verdict = 'intentional' | 'koenig-bug' | 'lexical-bug' | 'harness' | 'not-applicable';

export interface ExpectedDifference {
    // What Koenig does instead of what the test expects.
    difference: string;
    initialCheck: InitialCheck;
    // Code, tests or behaviour that support the initial check.
    evidence?: string;
    verdict?: Verdict;
    // The test passes in some runs and fails in others, so it is skipped.
    flaky?: boolean;
    // The operating systems where Koenig differs, as `process.platform` names
    // them. On any other system the test runs as Lexical wrote it. Omitted
    // means every system.
    platforms?: (typeof process.platform)[];
}

// Keyed by the test's title path below the file, joined with ' › '.
export type Expectations = Record<string, ExpectedDifference>;

export function expectationsPath(specFile: string) {
    const spec = path.relative(path.join(SUITE_DIR, 'upstream'), specFile);
    return path.join(SUITE_DIR, 'expectations', spec.replace(/\.spec\.mjs$/, '.spec.ts'));
}

export function testKey(testInfo: Pick<TestInfo, 'titlePath'>) {
    return testInfo.titlePath.slice(1).join(' › ');
}

export async function loadExpectations(specFile: string): Promise<Expectations> {
    const file = expectationsPath(specFile);
    if (!fs.existsSync(file)) {
        return {};
    }
    const {default: expectations}: {default: Expectations} = await import(file);
    return expectations;
}

export async function applyExpectedDifference(testInfo: TestInfo) {
    const expected = (await loadExpectations(testInfo.file))[testKey(testInfo)];
    if (!expected || (expected.platforms && !expected.platforms.includes(process.platform))) {
        return;
    }

    const description = `${expected.verdict ?? expected.initialCheck}${expected.flaky ? ' (flaky)' : ''}: ${expected.difference}`;
    testInfo.annotations.push({type: 'lexical-difference', description});
    if (process.env.LEXICAL_SUITE_IGNORE_EXPECTATIONS) {
        return;
    }
    if (expected.flaky || (expected.verdict ?? expected.initialCheck) === 'not-applicable') {
        testInfo.skip(true, description);
    } else {
        testInfo.fail(true, description);
    }
}
