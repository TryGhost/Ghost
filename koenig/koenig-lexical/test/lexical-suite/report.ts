// Prints every listed difference between Koenig and Lexical's tests as a
// markdown table, grouped by verdict, or by initial check until reviewed.
//
//   node test/lexical-suite/report.ts > differences.md
import fs from 'node:fs';
import path from 'node:path';
import type {Expectations} from './adapter/expectations.ts';

const EXPECTATIONS_DIR = path.join(import.meta.dirname, 'expectations');
const version = fs.readFileSync(path.join(import.meta.dirname, 'upstream/VERSION'), 'utf8').trim();

const rows: {group: string; spec: string; test: string; difference: string; evidence: string}[] = [];
for (const file of fs.readdirSync(EXPECTATIONS_DIR, {recursive: true, encoding: 'utf8'}).filter(f => f.endsWith('.ts')).sort()) {
    const {default: expectations}: {default: Expectations} = await import(path.join(EXPECTATIONS_DIR, file));
    for (const [test, expected] of Object.entries(expectations)) {
        rows.push({
            group: expected.verdict ?? `${expected.initialCheck} (not reviewed)`,
            spec: file.replace(/\.ts$/, '.mjs'),
            test: [test, expected.flaky && '(flaky)', expected.platforms && `(${expected.platforms.join(', ')} only)`].filter(Boolean).join(' '),
            difference: expected.difference,
            evidence: expected.evidence ?? ''
        });
    }
}

const cell = (text: string) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\n/g, ' ');
console.log(`# Koenig differences from Lexical ${version}'s tests\n`);
for (const group of [...new Set(rows.map(row => row.group))].sort()) {
    const groupRows = rows.filter(row => row.group === group);
    console.log(`## ${group} (${groupRows.length})\n`);
    console.log('| Spec | Test | Difference | Evidence |\n| --- | --- | --- | --- |');
    for (const row of groupRows) {
        console.log(`| ${cell(row.spec)} | ${cell(row.test)} | ${cell(row.difference)} | ${cell(row.evidence)} |`);
    }
    console.log('');
}
