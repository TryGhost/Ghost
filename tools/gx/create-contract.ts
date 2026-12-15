#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { cp, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT_DIR } from '../scripts/lib/constants.ts';
import { applyPackageTemplateTokens, isValidPackageName } from '../scripts/lib/package-template.ts';

const CONTRACTS_DIR = join(ROOT_DIR, 'contracts');
const TEMPLATE_DIR = join(CONTRACTS_DIR, '_template');

const USAGE = `Usage: pnpm gx generate contract <name> [options]

Scaffold a new private contract at contracts/<name> from contracts/_template.
contracts/README.md says what a contract may hold, and how to promote one that
faces third parties to a public package.

Arguments:
  <name>                 Unscoped package name (kebab-case). Becomes @tryghost/<name>.

Options:
  --description <text>   One-line description for README/package.json.
  -h, --help             Show this help.

After scaffolding, run \`pnpm install\` so the new workspace member is linked.`;

function fail(message: string): never {
  process.stderr.write(`\n\x1b[31m${message}\x1b[0m\n\n${USAGE}\n`);
  process.exit(1);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    description: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (values.help) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}

const name = positionals[0] || fail('Missing contract name.');
if (!isValidPackageName(name)) {
  fail(
    `Invalid contract name "${name}". Use lowercase kebab-case, e.g. "app-contracts" (no @scope — it becomes @tryghost/${name}).`,
  );
}

const directory = `contracts/${name}`;
const targetDir = join(ROOT_DIR, directory);
if (existsSync(targetDir)) {
  fail(`${directory} already exists.`);
}

const description = values.description ?? `The ${name} contract for Ghost.`;

await cp(TEMPLATE_DIR, targetDir, { recursive: true });

for (const entry of await readdir(targetDir, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) {
    continue;
  }
  const file = join(entry.parentPath, entry.name);
  // package.json takes the description inside a JSON string, so escape it there.
  const tokens = {
    name,
    directory,
    description:
      entry.name === 'package.json' ? JSON.stringify(description).slice(1, -1) : description,
  };
  await writeFile(file, applyPackageTemplateTokens(await readFile(file, 'utf8'), tokens));
}

process.stdout.write(
  `\n\x1b[32m✓ Created private contract @tryghost/${name}\x1b[0m at ${directory}\n\nNext steps:\n  1. pnpm install                     # link the new workspace member\n  2. cd ${directory} && pnpm test\n  3. Add the contract's types and validation in ${directory}/src/index.ts\n  4. Add it to the package table in contracts/README.md\n  5. pnpm lint:contracts\n\n`,
);
