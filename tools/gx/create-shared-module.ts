#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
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
import ts from 'typescript';
import { formatSource } from './create-service.ts';

const SHARED = 'ghost/shared';
const TESTS = 'ghost/test/unit/shared';
const BOOTSTRAP = 'ghost/bootstrap/shared.ts';
const SITE_DEPENDENCIES = 'ghost/core/site-dependencies.ts';
const LEGACY_REGISTRY = 'ghost/core/legacy-registry/index.ts';
const PACK = 'ghost/scripts/pack.mts';
const INDEX = 'ghost/shared/README.md';
const USAGE = `Usage: pnpm gx generate shared-module <name>

Create a shared module in ghost/shared/<name>/, start it in bootstrap and hand
it to boot's site dependencies.
Use lowercase kebab-case beginning with a letter, e.g. sign-in-policy.
`;

// The files outside the module that the generator edits, in the order it reports them.
export const wiredFiles = [BOOTSTRAP, SITE_DEPENDENCIES, LEGACY_REGISTRY, PACK, INDEX];

function names(name: string) {
  const [first, ...rest] = name.split('-');
  const pascal = name
    .split('-')
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join('');
  return {
    // The export, the site dependencies key and the registry key.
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
private implementation. See the [import boundaries](../../../docs/codebase/application-layers.md#checked-rules-and-review-judgments).

\`\`\`ts
// Bootstrap and other shared modules only.
import { ${camel} } from '../shared/${name}';
// In Core: boot supplies the instance, so import only its types.
import type { ${pascal}, ${pascal}Dependencies } from '../shared/${name}';
\`\`\`

\`${camel}\` is a [\`defineModule\`](../../../framework/support/README.md#module)
module. \`create(dependencies)\` builds one \`${pascal}\`, its public interface.

## Construction

[\`startShared()\`](../../bootstrap/shared.ts) starts it with the logger
bootstrap composes. \`core/boot.js\` adds it to \`site\`, the \`SiteDependencies\`,
as \`${camel}\`, and registers it in the
[legacy registry](../../bootstrap/README.md#the-legacy-registry) with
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

function unexpected(file: string, expected: string): never {
  throw new Error(
    `Cannot wire the module into ${file}: expected ${expected}. Wire it by hand as ghost/shared/README.md describes.`,
  );
}

function wireTypeScript(file: string, text: string, name: string) {
  const { camel, pascal } = names(name);
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  if (
    (source as ts.SourceFile & { parseDiagnostics: readonly ts.Diagnostic[] }).parseDiagnostics
      .length
  ) {
    unexpected(file, 'valid TypeScript');
  }
  if (file !== PACK) {
    const namesInUse = new RegExp(
      `\\b(?:${camel}|${pascal}|${pascal}Dependencies|${camel}Interface)\\b`,
    );
    // Check the original token text, including quoted keys, but not comments between tokens.
    function checkName(node: ts.Node) {
      if (ts.isToken(node)) {
        const match = namesInUse.exec(node.getText(source));
        if (match) {
          throw new Error(`${file} already uses the name ${match[0]}. Choose another module name.`);
        }
      } else if (!ts.isJSDoc(node)) {
        node.getChildren(source).forEach(checkName);
      }
    }
    checkName(source);
  }
  const additions: [number, string][] = [];
  function identifier(node: ts.Node | undefined, label: string) {
    return node && ts.isIdentifier(node) && node.text === label;
  }
  function typeReference(
    node: ts.TypeNode | undefined,
    label: string,
  ): node is ts.TypeReferenceNode {
    return !!node && ts.isTypeReferenceNode(node) && !!identifier(node.typeName, label);
  }
  function unparenthesized(expression: ts.Expression) {
    while (ts.isParenthesizedExpression(expression)) {
      expression = expression.expression;
    }
    return expression;
  }
  function one<T>(nodes: readonly T[], label: string): T {
    return nodes.length === 1 ? nodes[0]! : unexpected(file, `one ${label}, found ${nodes.length}`);
  }
  function alias(label: string) {
    return one(
      source.statements.filter(ts.isTypeAliasDeclaration).filter((d) => d.name.text === label),
      label,
    ).type;
  }
  function namedFunction(label: string) {
    return one(
      source.statements.filter(ts.isFunctionDeclaration).filter((d) => identifier(d.name, label)),
      label,
    );
  }
  function variable(statements: readonly ts.Statement[], label: string) {
    return one(
      statements
        .filter(ts.isVariableStatement)
        .flatMap((s) => [...s.declarationList.declarations])
        .filter((d) => identifier(d.name, label)),
      label,
    );
  }
  function afterTrailingComments(pos: number) {
    return ts.getTrailingCommentRanges(text, pos)?.at(-1)?.end ?? pos;
  }
  function appendProperty(object: ts.ObjectLiteralExpression, property: string) {
    if (object.properties.length && !object.properties.hasTrailingComma) {
      additions.push([object.properties.end, ',']);
    }
    additions.push([object.end - 1, ` ${property} `]);
  }

  if (file === BOOTSTRAP || file === SITE_DEPENDENCIES) {
    const typeOnly = file === SITE_DEPENDENCIES;
    const last = source.statements
      .filter(ts.isImportDeclaration)
      .findLast(
        (d) =>
          ts.isStringLiteral(d.moduleSpecifier) &&
          d.moduleSpecifier.text.startsWith('../shared/') &&
          d.importClause?.isTypeOnly === typeOnly,
      );
    if (!last) {
      unexpected(file, 'a shared import');
    }
    additions.push([
      afterTrailingComments(last.end),
      `\nimport ${typeOnly ? 'type ' : ''}{ ${typeOnly ? pascal : camel} } from '../shared/${name}';`,
    ]);
  }

  if (file === BOOTSTRAP) {
    // The generated start call uses this binding at runtime. A type import,
    // a local alias or a different export with this local name will not do.
    const loggerImports = source.statements.filter(ts.isImportDeclaration).flatMap((d) => {
      const bindings = d.importClause?.namedBindings;
      if (
        !ts.isStringLiteral(d.moduleSpecifier) ||
        d.moduleSpecifier.text !== './logging' ||
        d.importClause?.isTypeOnly ||
        !bindings ||
        !ts.isNamedImports(bindings)
      ) {
        return [];
      }
      return bindings.elements.filter(
        (e) =>
          !e.isTypeOnly &&
          identifier(e.name, 'provideLogger') &&
          identifier(e.propertyName ?? e.name, 'provideLogger'),
      );
    });
    one(loggerImports, 'provideLogger value import from ./logging');
    const slot = alias('ModulesSlot');
    if (!ts.isTypeLiteralNode(slot)) {
      unexpected(file, 'ModulesSlot type literal');
    }
    const member = one(
      slot.members
        .filter(ts.isPropertySignature)
        .filter(
          (p) => ts.isComputedPropertyName(p.name) && identifier(p.name.expression, 'modulesKey'),
        ),
      '[modulesKey] property',
    );
    if (!member.type || !ts.isTypeLiteralNode(member.type)) {
      unexpected(file, '[modulesKey] type literal');
    }
    additions.push([
      afterTrailingComments(member.type.members.end),
      `\nreadonly ${camel}: typeof ${camel};`,
    ]);

    const startShared = namedFunction('startShared');
    if (
      startShared.parameters.length ||
      !startShared.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
    ) {
      unexpected(file, 'async startShared() without parameters');
    }
    if (
      startShared.type &&
      !(
        typeReference(startShared.type, 'Promise') &&
        typeReference(startShared.type.typeArguments?.[0], 'SharedDependencies')
      )
    ) {
      unexpected(file, 'startShared to return Promise<SharedDependencies>');
    }
    const start = startShared.body ?? unexpected(file, 'startShared body');
    const local = variable(start.statements, 'modules');
    if (local.type || !local.initializer) {
      unexpected(file, 'modules to infer its type from the modulesKey slot');
    }
    const modules = unparenthesized(local.initializer);
    if (
      !ts.isBinaryExpression(modules) ||
      modules.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionEqualsToken ||
      !ts.isElementAccessExpression(modules.left) ||
      !identifier(modules.left.argumentExpression, 'modulesKey') ||
      !ts.isObjectLiteralExpression(modules.right)
    ) {
      unexpected(file, 'modules initialized from the modulesKey slot');
    }
    const receiver = unparenthesized(modules.left.expression);
    if (
      !ts.isAsExpression(receiver) ||
      !typeReference(receiver.type, 'ModulesSlot') ||
      !identifier(unparenthesized(receiver.expression), 'globalThis')
    ) {
      unexpected(file, 'the modulesKey slot on globalThis as ModulesSlot');
    }
    appendProperty(modules.right, camel);
    const returns: ts.ReturnStatement[] = [];
    function visit(node: ts.Node) {
      if (
        (ts.isVariableDeclaration(node) ||
          ts.isBindingElement(node) ||
          ts.isFunctionDeclaration(node) ||
          ts.isClassDeclaration(node)) &&
        identifier(node.name, 'provideLogger')
      ) {
        unexpected(file, 'provideLogger from ./logging without a local binding in startShared');
      }
      if (ts.isReturnStatement(node)) {
        returns.push(node);
      } else if (!ts.isFunctionLike(node)) {
        ts.forEachChild(node, visit);
      }
    }
    visit(start);
    const ret = one(returns, 'startShared return');
    if (
      ret !== start.statements.at(-1) ||
      !ret.expression ||
      !ts.isObjectLiteralExpression(ret.expression)
    ) {
      unexpected(file, 'a final object return in startShared');
    }
    additions.push([
      afterTrailingComments(ret.pos),
      `\n\nconst ${camel}Interface = await modules.${camel}.start({ logging: provideLogger() });`,
    ]);
    appendProperty(ret.expression, `${camel}: ${camel}Interface`);
  }

  if (file === SITE_DEPENDENCIES || file === LEGACY_REGISTRY) {
    const type = alias(file === SITE_DEPENDENCIES ? 'SharedDependencies' : 'Registered');
    const pick = one(
      (ts.isIntersectionTypeNode(type) ? [...type.types] : [type])
        .filter(ts.isTypeReferenceNode)
        .filter(
          (t) =>
            identifier(t.typeName, 'Pick') &&
            t.typeArguments?.length === 2 &&
            typeReference(t.typeArguments[0], 'SiteDependencies'),
        ),
      'Pick of SiteDependencies',
    );
    const keys = pick.typeArguments![1]!;
    if (
      !(ts.isUnionTypeNode(keys) ? keys.types : [keys]).every(
        (t) => ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal),
      )
    ) {
      unexpected(file, 'literal shared keys');
    }
    additions.push([keys.end, ` | '${camel}'`]);
    if (file === SITE_DEPENDENCIES) {
      const site = alias('SiteDependencies');
      if (!ts.isTypeLiteralNode(site)) {
        unexpected(file, 'SiteDependencies type literal');
      }
      additions.push([
        afterTrailingComments(site.members.end),
        `\n/** Ghost's ${name} module's public interface. Added in the shared phase. */\nreadonly ${camel}: ${pascal};`,
      ]);
    } else {
      const register = namedFunction('registerShared');
      const parameter = register.parameters[0];
      if (
        register.parameters.length !== 1 ||
        !parameter ||
        !typeReference(parameter.type, 'SharedDependencies') ||
        !identifier(parameter.name, 'shared') ||
        !register.body?.statements.length ||
        !register.body.statements.every(
          (s) =>
            ts.isExpressionStatement(s) &&
            ts.isCallExpression(s.expression) &&
            identifier(s.expression.expression, 'register'),
        )
      ) {
        unexpected(file, 'register calls in registerShared(shared)');
      }
      additions.push([
        afterTrailingComments(register.body.statements.end),
        `\nregister('${camel}', shared.${camel});`,
      ]);
    }
  }

  if (file === PACK) {
    const required = variable(source.statements, 'requiredFiles').initializer;
    if (!required || !ts.isArrayLiteralExpression(required)) {
      unexpected(file, 'requiredFiles array');
    }
    const last = required.elements.findLastIndex(
      (e) => ts.isStringLiteral(e) && /^shared\/[^/]+\/index\.js$/.test(e.text),
    );
    if (last < 0) {
      unexpected(file, 'a compiled shared entry in requiredFiles');
    }
    const next = required.elements[last + 1];
    if (!next && !required.elements.hasTrailingComma) {
      additions.push([required.elements[last]!.end, ',']);
    }
    additions.push([
      next ? afterTrailingComments(next.pos) : required.end - 1,
      `\n  // tsc's output: bootstrap builds Ghost's ${name} module from it, and the prune drops its source.\n  'shared/${name}/index.js',`,
    ]);
  }
  // Keep source positions valid as we insert, without reprinting unrelated declarations.
  for (const [pos, addition] of additions.reverse().sort(([a], [b]) => b - a)) {
    text = text.slice(0, pos) + addition + text.slice(pos);
  }
  return text;
}

function wire(name: string, read: (file: string) => string) {
  return Object.fromEntries(
    wiredFiles.map((file) => {
      const text = read(file);
      if (file !== INDEX) {
        return [file, wireTypeScript(file, text, name)];
      }
      const tables = [
        ...text.matchAll(/\| Module +\| Provides +\|\n\| -+ \| -+ \|\n(?:\| [^\n]+\|\n)+/g),
      ];
      if (tables.length !== 1) {
        unexpected(file, 'one module index');
      }
      const end = tables[0]!.index + tables[0]![0].length;
      return [
        file,
        text.slice(0, end) + `| [\`${name}\`](${name}/README.md) | |\n` + text.slice(end),
      ];
    }),
  );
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
  // The legacy registry keeps instances on a plain object, where an inherited key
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
  for (const dir of [`${SHARED}/${name}`, `${TESTS}/${name}`]) {
    if (lstatSync(path.join(rootDir, dir), { throwIfNoEntry: false })) {
      throw new Error(`Shared module or test path already exists: ${dir}`);
    }
  }
  const inputs = Object.fromEntries(
    wiredFiles.map((file) => {
      const target = path.join(rootDir, file);
      const original = lstatSync(target);
      // A rename would silently detach this path from its other link or symlink target.
      if (!original.isFile() || original.nlink !== 1) {
        throw new Error(`Cannot replace ${file}: expected a regular file without other links.`);
      }
      return [file, { source: readFileSync(target, 'utf8'), mode: original.mode & 0o7777 }];
    }),
  );
  const read = (file: string) => inputs[file]!.source;
  // Work out and format every file before writing, so a failure leaves the checkout untouched.
  const files = templates(name);
  const ignored = spawnSync('git', ['check-ignore', '--', ...Object.keys(files)], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  if (ignored.status === 0) {
    throw new Error(`Git ignores these generated files:\n${ignored.stdout.trimEnd()}`);
  }
  // Only status 1 means Git checked every path and none was ignored.
  if (ignored.status !== 1) {
    throw new Error(
      `Cannot run git check-ignore: ${ignored.error?.message || ignored.stderr?.trim() || ignored.signal}`,
    );
  }
  const created = Object.fromEntries(
    Object.entries(files).map(([file, content]) => [file, formatSource(rootDir, file, content)]),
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
      const { mode } = inputs[file]!;
      // A write that fails, such as at a file size limit, leaves a partial copy to remove,
      // unless the copy belongs to someone else.
      staged.push(`${target}.gx-new`);
      try {
        writeFileSync(`${target}.gx-new`, content, { flag: 'wx', mode });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          staged.pop();
        }
        throw error;
      }
      // Creation applies the process umask; restore the target's exact mode before renaming.
      chmodSync(`${target}.gx-new`, mode);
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
