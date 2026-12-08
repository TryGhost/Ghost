import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const ghostRoot = path.resolve(__dirname, '../..');
export const coreRoot = path.join(ghostRoot, 'core');

const SUPPORT_EVENTS_PKG = '#support/events';

/** One `defineEvent()` call. `name` is null when it is not a string literal. */
export interface DefinedEventSite {
  readonly name: string | null;
  readonly file: string;
  readonly line: number;
}

function compareLex(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function normalizePosix(p: string): string {
  return p.split(path.sep).join('/');
}

function unwrapTypeAndParenExpressions(expr: ts.Expression): ts.Expression {
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isTypeAssertionExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isNonNullExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

function isDirectRequireOf(expr: ts.Expression, expected: string): boolean {
  return (
    ts.isCallExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'require' &&
    expr.arguments.length === 1 &&
    ts.isStringLiteral(expr.arguments[0]) &&
    expr.arguments[0].text === expected
  );
}

/**
 * Finds the `defineEvent()` calls in one source file: those on a binding imported or required
 * from `#support/events`, on a namespace of it, and any bare call named `defineEvent`.
 */
export function scanSourceText(
  relPosix: string,
  sourceText: string,
  definedEvents: DefinedEventSite[] = [],
): DefinedEventSite[] {
  const scriptKind = relPosix.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(
    relPosix,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );

  const defineEventBindings = new Set<string>();
  const supportEventsNamespaces = new Set<string>();

  function recordBindingPattern(bindingName: ts.BindingName): void {
    if (ts.isIdentifier(bindingName)) {
      supportEventsNamespaces.add(bindingName.text);
      return;
    }
    if (ts.isObjectBindingPattern(bindingName)) {
      for (const el of bindingName.elements) {
        const orig = el.propertyName
          ? ts.isIdentifier(el.propertyName)
            ? el.propertyName.text
            : null
          : ts.isIdentifier(el.name)
            ? el.name.text
            : null;
        const local = ts.isIdentifier(el.name) ? el.name.text : null;
        if (local && orig === 'defineEvent') {
          defineEventBindings.add(local);
        }
      }
    }
  }

  // Pass 1: imports, requires, dynamic imports
  function pass1(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (node.moduleSpecifier.text === SUPPORT_EVENTS_PKG && clause && !clause.isTypeOnly) {
        if (clause.name) {
          supportEventsNamespaces.add(clause.name.text);
        }
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            supportEventsNamespaces.add(clause.namedBindings.name.text);
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              if (el.isTypeOnly) {
                continue;
              }
              const orig = el.propertyName ? el.propertyName.text : el.name.text;
              if (orig === 'defineEvent') {
                defineEventBindings.add(el.name.text);
              }
            }
          }
        }
      }
    } else if (
      ts.isCallExpression(node) &&
      ((ts.isIdentifier(node.expression) && node.expression.text === 'require') ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword) &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === SUPPORT_EVENTS_PKG
    ) {
      let maybeParent: ts.Node | undefined = node.parent;
      if (maybeParent && ts.isAwaitExpression(maybeParent)) {
        maybeParent = maybeParent.parent;
      }
      if (
        maybeParent &&
        ts.isVariableDeclaration(maybeParent) &&
        (maybeParent.initializer === node ||
          (ts.isAwaitExpression(maybeParent.initializer!) &&
            maybeParent.initializer.expression === node))
      ) {
        recordBindingPattern(maybeParent.name);
      }
    }
    ts.forEachChild(node, pass1);
  }
  pass1(sourceFile);

  // A later property overrides an earlier one, and a spread or a computed key can set any
  // property, so the value that counts is the last one written, and a spread or computed key
  // after it makes it unknown. A computed key that is a string literal is an ordinary key.
  function staticKeyOf(prop: ts.ObjectLiteralElementLike): string | null {
    const name = prop.name;
    if (!name) {
      return null;
    }
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
      return name.text;
    }
    if (ts.isComputedPropertyName(name)) {
      const expression = unwrapTypeAndParenExpressions(name.expression);
      if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
        return expression.text;
      }
    }
    return null;
  }

  function mayOverride(prop: ts.ObjectLiteralElementLike): boolean {
    return ts.isSpreadAssignment(prop) || (prop.name !== undefined && staticKeyOf(prop) === null);
  }

  function isOptionNamed(prop: ts.ObjectLiteralElementLike, option: string): boolean {
    return (
      (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
      staticKeyOf(prop) === option
    );
  }

  function extractDefineEventName(call: ts.CallExpression): string | null {
    const firstArg = call.arguments[0];
    if (!firstArg) {
      return null;
    }
    const unwrapped = unwrapTypeAndParenExpressions(firstArg);
    if (!ts.isObjectLiteralExpression(unwrapped)) {
      return null;
    }
    let name: string | null = null;
    for (const prop of unwrapped.properties) {
      if (mayOverride(prop)) {
        name = null;
      } else if (isOptionNamed(prop, 'name')) {
        const init = ts.isPropertyAssignment(prop)
          ? unwrapTypeAndParenExpressions(prop.initializer)
          : null;
        name =
          init && (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init))
            ? init.text
            : null;
      }
    }
    return name;
  }

  // Pass 2: the calls
  function pass2(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      let isDefineEvent = false;
      if (ts.isPropertyAccessExpression(node.expression)) {
        const receiver = node.expression.expression;
        isDefineEvent =
          node.expression.name.text === 'defineEvent' &&
          ((ts.isIdentifier(receiver) && supportEventsNamespaces.has(receiver.text)) ||
            isDirectRequireOf(receiver, SUPPORT_EVENTS_PKG));
      } else if (ts.isIdentifier(node.expression)) {
        const callee = node.expression.text;
        isDefineEvent = defineEventBindings.has(callee) || callee === 'defineEvent';
      }
      if (isDefineEvent) {
        definedEvents.push({
          name: extractDefineEventName(node),
          file: relPosix,
          line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
        });
      }
    }
    ts.forEachChild(node, pass2);
  }
  pass2(sourceFile);

  return definedEvents;
}

/** Finds every `defineEvent()` call in the `.ts` and `.js` files under `rootDir`. */
export function scanGhostCore(rootDir: string = coreRoot): DefinedEventSite[] {
  const sourceFiles: string[] = [];

  function walk(dir: string): void {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        sourceFiles.push(fullPath);
      } else if (
        entry.name.endsWith('.js') &&
        // `build:tsc` writes a `.js` beside each `.ts`; scan the source once.
        !existsSync(path.join(dir, `${entry.name.slice(0, -'.js'.length)}.ts`))
      ) {
        sourceFiles.push(fullPath);
      }
    }
  }

  walk(rootDir);
  sourceFiles.sort((a, b) => compareLex(normalizePosix(a), normalizePosix(b)));

  const definedEvents: DefinedEventSite[] = [];
  for (const fullPath of sourceFiles) {
    const relPosix = normalizePosix(path.relative(rootDir, fullPath));
    scanSourceText(relPosix, readFileSync(fullPath, 'utf8'), definedEvents);
  }
  return definedEvents;
}

export function assertUniqueStaticEventNames(definedEvents: DefinedEventSite[]): void {
  const seen = new Map<string, DefinedEventSite>();
  for (const def of definedEvents) {
    assert.ok(
      def.name !== null && def.name.length > 0,
      `defineEvent() at ${def.file}:${def.line} must pass a static non-empty string literal name`,
    );
    const previous = seen.get(def.name);
    assert.equal(
      previous,
      undefined,
      `Duplicate event name "${def.name}" defined at ${def.file}:${def.line} (already defined at ${previous?.file}:${previous?.line})`,
    );
    seen.set(def.name, def);
  }
}
