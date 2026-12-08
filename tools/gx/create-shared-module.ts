#!/usr/bin/env node
import {
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Script } from 'node:vm';
import { formatSource } from './create-service.ts';

const SHARED = 'ghost/shared';
const TESTS = 'ghost/test/unit/shared';
const BOOTSTRAP = 'ghost/bootstrap/shared.ts';
const SITE_DEPENDENCIES = 'ghost/core/site-dependencies.ts';
const COMPOSITION = 'ghost/core/composition/index.ts';
const PACK = 'ghost/scripts/pack.mts';
const INDEX = 'ghost/shared/README.md';
const USAGE = `Usage: pnpm gx generate shared-module <name>

Create a shared module in ghost/shared/<name>/, start it in bootstrap and hand
it to boot's site dependencies.
Use lowercase kebab-case beginning with a letter, e.g. sign-in-policy.
`;

// The files outside the module that the generator edits, in the order it reports them.
export const wiredFiles = [BOOTSTRAP, SITE_DEPENDENCIES, COMPOSITION, PACK, INDEX];

function names(name: string) {
  const [first, ...rest] = name.split('-');
  const pascal = name
    .split('-')
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');
  return {
    // The export, the site dependencies key and the bridge key.
    camel: first + rest.map((part) => part[0]!.toUpperCase() + part.slice(1)).join(''),
    // The public interface's class and the defineModule name.
    pascal,
  };
}

function templates(name: string) {
  const { camel, pascal } = names(name);
  return {
    [`${SHARED}/${name}/index.ts`]: `import { defineModule } from '#support/module';
import { ${pascal} } from './${name}';
import type { ${pascal}Dependencies } from './${name}';

export type { ${pascal}, ${pascal}Dependencies } from './${name}';

/**
 * Ghost's ${name} module. Its public interface is one \`${pascal}\`, built once from
 * the dependencies bootstrap passes.
 */
export const ${camel} = defineModule<${pascal}Dependencies, ${pascal}>('${pascal}', {
  create: (dependencies: ${pascal}Dependencies) => new ${pascal}(dependencies),
});
`,
    [`${SHARED}/${name}/${name}.ts`]: `import type { Logger } from '#foundation/logging';

/** What bootstrap passes the ${name} module. Add each runtime dependency here. */
export interface ${pascal}Dependencies {
  logging: Logger;
}

/** The ${name} module's public interface. */
export class ${pascal} {
  readonly logging: Logger;

  constructor({ logging }: ${pascal}Dependencies) {
    this.logging = logging;
  }

  // Add the capability's operations here.
}
`,
    [`${TESTS}/${name}/${name}.test.ts`]: `import assert from 'node:assert/strict';
import { ${pascal} } from '../../../../shared/${name}/${name}';
import { createLoggingFake } from '../../../utils/logging-utils';

describe('${pascal}', function () {
  it('keeps the logger bootstrap passes', function () {
    const logging = createLoggingFake();
    assert.equal(new ${pascal}({ logging }).logging, logging);
  });

  // Test the module's behavior with fakes, without booting Ghost.
});
`,
    [`${SHARED}/${name}/README.md`]: `# ${pascal}

\`ghost/shared/${name}/\` owns: say which Ghost capability, and which product areas need it.

## Public interface

Import from the module's root, [\`index.ts\`](index.ts). The other files are its
private implementation.

\`\`\`ts
// Bootstrap and other shared modules only.
import { ${camel} } from '../shared/${name}';
// Anywhere, including Core, which receives the started module from boot.
import type { ${pascal}, ${pascal}Dependencies } from '../shared/${name}';
\`\`\`

\`${camel}\` is a [\`defineModule\`](../../../framework/support/README.md#module)
module. \`create(dependencies)\` builds one \`${pascal}\`, its public interface.

## Construction

[\`startShared()\`](../../bootstrap/shared.ts) starts it with the logger
bootstrap composes. \`core/boot.js\` adds it to \`site\`, the \`SiteDependencies\`,
as \`${camel}\`, and registers it in the
[composition bridge](../../bootstrap/README.md#the-composition-bridge) with
\`registerShared()\`.

## Consumption

A \`defineService\` root receives it from boot as \`${camel}\` and names it in its
\`Pick\` of \`SiteDependencies\`. See
[use a shared module](../README.md#use-a-shared-module).

## Test

\`\`\`bash
pnpm nx run ghost:test:unit test/unit/shared/${name}
\`\`\`
`,
  };
}

// Inserts text at one anchor, which must match exactly once, so an edit to a file
// the generator does not recognise fails before anything is written.
function insert(
  file: string,
  source: string,
  anchor: RegExp,
  text: (match: RegExpExecArray) => string,
) {
  const matches = [
    ...source.matchAll(new RegExp(anchor.source, `${anchor.flags.replace('g', '')}g`)),
  ];
  if (matches.length !== 1) {
    throw new Error(
      `Cannot wire the module into ${file}: expected one match for ${anchor}, found ${matches.length}. Wire it by hand as ghost/shared/README.md describes.`,
    );
  }
  const match = matches[0]!;
  const end = match.index + match[0].length;
  return source.slice(0, match.index) + text(match) + source.slice(end);
}

// Appends an item to a comma-, semicolon- or bar-separated list.
function append(list: string, item: string, separator: string) {
  const trimmed = list.trimEnd();
  return `${trimmed.replace(/[,;|]$/, '')}${separator}${item}`;
}

function wire(name: string, read: (file: string) => string) {
  const { camel, pascal } = names(name);
  const edits: Record<string, string> = {};

  let bootstrap = read(BOOTSTRAP);
  // The runtime import, after the last shared module's.
  bootstrap = insert(
    BOOTSTRAP,
    bootstrap,
    /(?:^import \{\s*\w+,?\s*\} from '\.\.\/shared\/[^']+';\n)+/m,
    ([imports]) => `${imports}import { ${camel} } from '../shared/${name}';\n`,
  );
  // The module kept in the globalThis slot, so one instance per thread.
  bootstrap = insert(
    BOOTSTRAP,
    bootstrap,
    /\[modulesKey\]\?: \{([^}]*)\}/,
    ([, members]) =>
      `[modulesKey]?: {${append(members!, ` readonly ${camel}: typeof ${camel} `, ';')}}`,
  );
  bootstrap = insert(
    BOOTSTRAP,
    bootstrap,
    /\[modulesKey\] \?\?= \{([^}]*)\}/,
    ([, members]) => `[modulesKey] ??= {${append(members!, ` ${camel} `, ',')}}`,
  );
  // Start it last, and add its interface to what startShared() returns.
  bootstrap = insert(
    BOOTSTRAP,
    bootstrap,
    /(export async function startShared\(\)[^{]*\{[\s\S]*?)\n {2}return \{([^}]*)\};\n\}/,
    ([, body, members]) =>
      `${body}\n  const ${camel}Interface = await modules.${camel}.start({ logging: provideLogger() });\n\n  return {${append(members!, ` ${camel}: ${camel}Interface `, ',')}};\n}`,
  );
  edits[BOOTSTRAP] = bootstrap;

  let site = read(SITE_DEPENDENCIES);
  site = insert(
    SITE_DEPENDENCIES,
    site,
    /(?:^import type \{\s*\w+,?\s*\} from '\.\.\/shared\/[^']+';\n)+/m,
    ([imports]) => `${imports}import type { ${pascal} } from '../shared/${name}';\n`,
  );
  site = insert(
    SITE_DEPENDENCIES,
    site,
    /(export type SiteDependencies = \{[^}]*?)\n\};/,
    ([, body]) =>
      `${body}\n  /** Ghost's ${name} module's public interface. Added in the shared phase. */\n  readonly ${camel}: ${pascal};\n};`,
  );
  site = insert(
    SITE_DEPENDENCIES,
    site,
    /export type SharedDependencies = Pick<\s*SiteDependencies,([^>]*)>;/,
    ([, keys]) =>
      `export type SharedDependencies = Pick<SiteDependencies, ${append(keys!, ` '${camel}'`, ' |')}>;`,
  );
  edits[SITE_DEPENDENCIES] = site;

  let composition = read(COMPOSITION);
  composition = insert(
    COMPOSITION,
    composition,
    /type Registered = Pick<\s*SiteDependencies,([^>]*)>/,
    ([, keys]) => `type Registered = Pick<SiteDependencies, ${append(keys!, ` '${camel}'`, ' |')}>`,
  );
  // The formatter wraps a call whose names are long over several lines.
  composition = insert(
    COMPOSITION,
    composition,
    /(export function registerShared\(shared: SharedDependencies\): void \{\n(?: {2}register\(\s*'\w+',\s*shared\.\w+,?\s*\);\n)+)\}/,
    ([, body]) => `${body}  register('${camel}', shared.${camel});\n}`,
  );
  edits[COMPOSITION] = composition;

  edits[PACK] = insert(
    PACK,
    read(PACK),
    /(?:^ {2}\/\/ tsc's output: bootstrap builds [^\n]*\n {2}'shared\/[^']+\/index\.js',\n)+/m,
    ([entries]) =>
      `${entries}  // tsc's output: bootstrap builds Ghost's ${name} module from it, and the prune drops its source.\n  'shared/${name}/index.js',\n`,
  );

  // A row in the module index, with an empty Provides cell for the author.
  edits[INDEX] = insert(
    INDEX,
    read(INDEX),
    /(\| Module +\| Provides +\|\n\| -+ \| -+ \|\n(?:\| [^\n]+\|\n)+)/,
    ([table]) => `${table}| [\`${name}\`](${name}/README.md) | |\n`,
  );
  return edits;
}

// Lets one run at a time change a checkout. Overlapping runs would each write the
// wired files from what they read before the other wrote, losing a module. The lock
// sits in the checkout, which git ignores as *.pid.lock, so every run there shares it.
export function lock(rootDir: string) {
  const file = path.join(rootDir, '.gx-shared-module.pid.lock');
  try {
    writeFileSync(file, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error;
    }
    let holder = '';
    try {
      holder = ` (process ${readFileSync(file, 'utf8')})`;
    } catch {
      // The other run released the lock as this one read it.
    }
    throw new Error(
      `Another gx generate shared-module run${holder} is changing this checkout. Run this again when it finishes. If no run is active, delete ${file}.`,
    );
  }
  return () => unlinkSync(file);
}

export function createSharedModule({ name, rootDir }: { name: string; rootDir: string }) {
  if (
    typeof name !== 'string' ||
    name.length > 100 ||
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)
  ) {
    throw new Error(
      `Invalid shared module name: "${name}". Use lowercase kebab-case beginning with a letter (up to 100 characters).`,
    );
  }
  const { camel } = names(name);
  // The export must be a valid binding in a module, so refuse reserved words.
  try {
    new Script(`'use strict'; let ${camel};`);
  } catch {
    throw new Error(`Invalid shared module name: "${name}" gives the reserved word ${camel}.`);
  }
  // index.ts is the module's root, so the implementation file cannot share its name,
  // and it imports defineModule, so the export cannot take that name.
  if (camel === 'await' || camel === 'defineModule' || name === 'index') {
    throw new Error(`Invalid shared module name: "${name}" gives the reserved name ${name}.`);
  }
  // The composition bridge keeps instances on a plain object, where an inherited key
  // such as toString already looks registered.
  if (camel in Object.prototype) {
    throw new Error(
      `Invalid shared module name: "${name}" gives ${camel}, which every object inherits.`,
    );
  }
  // The module's class would shadow a global, such as Error, inside its own files.
  const { pascal } = names(name);
  if (pascal in globalThis) {
    throw new Error(`Invalid shared module name: "${name}" gives ${pascal}, a JavaScript global.`);
  }
  const unlock = lock(rootDir);
  try {
    return generate(name, rootDir);
  } finally {
    unlock();
  }
}

function generate(name: string, rootDir: string) {
  const { camel, pascal } = names(name);
  const read = (file: string) => readFileSync(path.join(rootDir, file), 'utf8');
  for (const dir of [`${SHARED}/${name}`, `${TESTS}/${name}`]) {
    if (lstatSync(path.join(rootDir, dir), { throwIfNoEntry: false })) {
      throw new Error(`Shared module or test path already exists: ${dir}`);
    }
  }
  // The new names go into files that already declare others, so refuse a clash.
  for (const file of [BOOTSTRAP, SITE_DEPENDENCIES, COMPOSITION]) {
    for (const identifier of [camel, pascal, `${pascal}Dependencies`, `${camel}Interface`]) {
      if (new RegExp(`\\b${identifier}\\b`).test(read(file))) {
        throw new Error(`${file} already uses the name ${identifier}. Choose another module name.`);
      }
    }
  }
  // Work out and format every file before writing, so a failure leaves the checkout untouched.
  const created = Object.fromEntries(
    Object.entries(templates(name)).map(([file, content]) => [
      file,
      formatSource(rootDir, file, content),
    ]),
  );
  const edited = Object.fromEntries(
    Object.entries(wire(name, read)).map(([file, content]) => [
      file,
      formatSource(rootDir, file, content),
    ]),
  );
  // Everything this run made, so a failure removes only that. A wired file is replaced by
  // renaming a finished copy over it, which never truncates it, and its original stays
  // reachable through a hard link until every replacement has succeeded.
  const dirs: string[] = [];
  const staged: string[] = [];
  const originals: [file: string, link: string][] = [];
  const replaced: [file: string, link: string][] = [];
  try {
    // Created exclusively, so the rollback removes only folders this run made.
    for (const dir of [`${SHARED}/${name}`, `${TESTS}/${name}`]) {
      mkdirSync(path.join(rootDir, dir));
      dirs.push(dir);
    }
    for (const [file, content] of Object.entries(created)) {
      writeFileSync(path.join(rootDir, file), content, { flag: 'wx' });
    }
    for (const [file, content] of Object.entries(edited)) {
      const target = path.join(rootDir, file);
      // A write that fails, such as at a file size limit, leaves a partial copy to remove,
      // unless the copy belongs to someone else.
      staged.push(`${target}.gx-new`);
      try {
        writeFileSync(`${target}.gx-new`, content, { flag: 'wx' });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          staged.pop();
        }
        throw error;
      }
      linkSync(target, `${target}.gx-original`);
      originals.push([target, `${target}.gx-original`]);
    }
    for (const [target, link] of originals) {
      renameSync(`${target}.gx-new`, target);
      replaced.push([target, link]);
    }
  } catch (error) {
    // Put back every original this run replaced, then remove what it made. An original
    // it cannot put back stays where it is, and the message says where.
    const kept = new Set<string>();
    for (const [target, link] of replaced) {
      try {
        renameSync(link, target);
      } catch {
        kept.add(link);
        process.stderr.write(
          `Could not restore ${path.relative(rootDir, target)}. Its original is in ${link}.\n`,
        );
      }
    }
    for (const file of [...staged, ...originals.map(([, link]) => link)]) {
      if (!kept.has(file)) {
        rmSync(file, { force: true });
      }
    }
    for (const dir of dirs.reverse()) {
      rmSync(path.join(rootDir, dir), { recursive: true, force: true });
    }
    throw error;
  }
  for (const [, link] of originals) {
    unlinkSync(link);
  }
  return { created: Object.keys(created), edited: Object.keys(edited) };
}

export function nextSteps(name: string) {
  const { camel } = names(name);
  return `Next steps, as "Add a shared module" in ghost/shared/README.md describes:
  1. Build the capability in ghost/shared/${name}/${name}.ts. Add each runtime
     dependency to its dependencies type and pass it in the module's start() call
     in startShared() in ghost/bootstrap/shared.ts.
  2. Extend ghost/test/unit/shared/${name}/${name}.test.ts, passing the new
     dependencies, and test what bootstrap builds for the module in
     ghost/test/unit/bootstrap/${name}.test.ts.
  3. Say what it provides in its row in ghost/shared/README.md, and fill in
     ghost/shared/${name}/README.md, including its Construction and Consumption.
  4. If its owner is not the owner of /ghost/shared/, add a /ghost/shared/${name}/
     entry to .github/CODEOWNERS. The generator does not edit CODEOWNERS.
  5. If it imports a workspace package that must be built first, add that
     package to the projects the test:unit target in tools/gx/package.json builds.
  6. A defineService root takes it as ${camel} in its Pick of SiteDependencies.
     Code that cannot take arguments reads it through an accessor; see
     "Use a shared module" in ghost/shared/README.md.
  7. git add the new files, then run:
       pnpm lint:boundaries
       pnpm lint:oxlint
       pnpm format:check
       pnpm lint:docs
       pnpm nx run ghost:test:types
       pnpm nx run ghost:test:unit test/unit/shared test/unit/bootstrap test/unit/boot
       pnpm nx run @internal/gx:test:unit
     Then start Ghost with pnpm dev:up, use what the module provides, and stop
     Ghost with pnpm dev:down.
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { help: { type: 'boolean', short: 'h' } },
    });
    if (values.help) {
      process.stdout.write(USAGE);
    } else {
      if (positionals.length !== 1) {
        throw new Error(USAGE);
      }
      const name = positionals[0]!;
      const { created, edited } = createSharedModule({
        name,
        rootDir: fileURLToPath(new URL('../..', import.meta.url)),
      });
      process.stdout.write(`Created:\n${created.map((file) => `  ${file}`).join('\n')}
Wired into:\n${edited.map((file) => `  ${file}`).join('\n')}

Boot starts the module, adds it to the site dependencies and registers it.

${nextSteps(name)}`);
    }
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
