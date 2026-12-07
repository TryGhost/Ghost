import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import ts from 'typescript';

const ghostRoot = path.resolve(__dirname, '../..');
export const coreRoot = path.join(ghostRoot, 'core');

const DOMAIN_EVENTS_PKG = '@tryghost/domain-events';
const SUPPORT_EVENTS_PKG = '#support/events';
const COMMON_EVENTS_TARGET = 'server/lib/common/events';
const ROUTING_EVENTS_TARGET = 'frontend/services/routing/events';
const EVENT_BUS_TARGET = 'shared/event-bus';
const SERVICE_ROOT_PATTERN = /^server\/services\/[^/]+\/index\.(?:js|ts)$/;

const DOMAIN_METHODS = new Set(['dispatch', 'dispatchRaw', 'subscribe']);
const ROUTING_METHODS = new Set(['emit', 'on', 'once', 'addListener', 'removeListener', 'off']);
const EMITTER_METHODS = new Set([
  'emit',
  'on',
  'once',
  'addListener',
  'removeListener',
  'off',
  'hasRegisteredListener',
]);

const METRIC_ORDER = [
  'imports',
  'typeImports',
  'dispatch',
  'dispatchRaw',
  'subscribe',
  'emit',
  'on',
  'once',
  'addListener',
  'removeListener',
  'off',
  'hasRegisteredListener',
  'emitChange',
  'getInstance',
  'opaque',
] as const;

export type MetricKey = (typeof METRIC_ORDER)[number];
export type FileMetrics = Partial<Record<MetricKey, number>>;
export type SectionMap = Record<string, FileMetrics>;

export interface DefinedEventSite {
  readonly name: string | null;
  readonly transactional: boolean | null;
  readonly file: string;
  readonly line: number;
}

export interface ScanResult {
  readonly domainEvents: SectionMap;
  readonly commonEvents: SectionMap;
  readonly modelEvents: SectionMap;
  readonly routingEvents: SectionMap;
  readonly eventBusAccessors: SectionMap;
  readonly opaqueFields: SectionMap;
  readonly definedEvents: DefinedEventSite[];
}

export function compareLex(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

export function normalizePosix(p: string): string {
  return p.split(path.sep).join('/');
}

function normalizeRelativeTarget(fromRelPosix: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) {
    return null;
  }
  const fromDir = path.posix.dirname(fromRelPosix);
  let resolved = path.posix.normalize(path.posix.join(fromDir, specifier));
  if (resolved.startsWith('..')) {
    return null;
  }
  resolved = resolved.replace(/\.(js|ts)$/, '').replace(/\/index$/, '');
  return resolved;
}

function isExcludedEventBusAccessorFile(relPosix: string): boolean {
  return relPosix === 'boot.js' || SERVICE_ROOT_PATTERN.test(relPosix);
}

function stripLeadingPrefix(name: string): string {
  return name.replace(/^[_#]+/, '');
}

function terminalName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) {
    return expr.text;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text;
  }
  return null;
}

function unwrapChainReceiver(expr: ts.Expression, chainMethods: Set<string>): ts.Expression {
  let cur = expr;
  while (
    ts.isCallExpression(cur) &&
    ts.isPropertyAccessExpression(cur.expression) &&
    chainMethods.has(cur.expression.name.text)
  ) {
    cur = cur.expression.expression;
  }
  return cur;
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

function isDirectRequireCall(node: ts.Expression): string | null {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'require' &&
    node.arguments.length === 1 &&
    ts.isStringLiteral(node.arguments[0])
  ) {
    return node.arguments[0].text;
  }
  return null;
}

function isDirectRequireOf(expr: ts.Expression, fromRelPosix: string, expected: string): boolean {
  const spec = isDirectRequireCall(expr);
  if (!spec) {
    return false;
  }
  if (spec === expected) {
    return true;
  }
  return normalizeRelativeTarget(fromRelPosix, spec) === expected;
}

function incrementMetric(section: SectionMap, relPosix: string, key: MetricKey): void {
  let entry = section[relPosix];
  if (!entry) {
    entry = {};
    section[relPosix] = entry;
  }
  entry[key] = (entry[key] ?? 0) + 1;
}

function sortSection(section: SectionMap): SectionMap {
  const sorted: SectionMap = {};
  for (const fileKey of Object.keys(section).sort(compareLex)) {
    const rawMetrics = section[fileKey]!;
    const orderedMetrics: FileMetrics = {};
    for (const metricKey of METRIC_ORDER) {
      const value = rawMetrics[metricKey];
      if (value !== undefined) {
        orderedMetrics[metricKey] = value;
      }
    }
    sorted[fileKey] = orderedMetrics;
  }
  return sorted;
}

export function scanSourceText(
  relPosix: string,
  sourceText: string,
  target: ScanResult = {
    domainEvents: {},
    commonEvents: {},
    modelEvents: {},
    routingEvents: {},
    eventBusAccessors: {},
    opaqueFields: {},
    definedEvents: [],
  },
): ScanResult {
  const scriptKind = relPosix.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(
    relPosix,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );

  const domainBindings = new Set<string>();
  const commonBindings = new Set<string>();
  const routingBindings = new Set<string>();
  const eventBusBindings = new Set<string>();
  const eventBusGetInstanceBindings = new Set<string>();
  const defineEventBindings = new Set<string>();
  const opaqueBindings = new Set<string>();
  const supportEventsNamespaces = new Set<string>();

  function recordBindingPattern(
    bindingName: ts.BindingName,
    defaultSet: Set<string>,
    namedMap?: Record<string, Set<string>>,
    fallbackNamedSet?: Set<string>,
  ): void {
    if (ts.isIdentifier(bindingName)) {
      defaultSet.add(bindingName.text);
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
        if (!local) {
          continue;
        }
        if (namedMap && orig && namedMap[orig]) {
          namedMap[orig]!.add(local);
        } else if (fallbackNamedSet) {
          fallbackNamedSet.add(local);
        }
      }
    }
  }

  function recordModuleSpec(
    spec: string,
    isTypeOnly: boolean,
  ): 'domain' | 'common' | 'routing' | 'eventBus' | 'supportEvents' | null {
    if (spec === DOMAIN_EVENTS_PKG) {
      incrementMetric(target.domainEvents, relPosix, isTypeOnly ? 'typeImports' : 'imports');
      return 'domain';
    }
    if (spec === SUPPORT_EVENTS_PKG) {
      return 'supportEvents';
    }
    const resolved = normalizeRelativeTarget(relPosix, spec);
    if (!resolved) {
      return null;
    }
    if (resolved === COMMON_EVENTS_TARGET && relPosix !== 'server/lib/common/events.js') {
      incrementMetric(target.commonEvents, relPosix, isTypeOnly ? 'typeImports' : 'imports');
      return 'common';
    }
    if (resolved === ROUTING_EVENTS_TARGET && relPosix !== 'frontend/services/routing/events.ts') {
      incrementMetric(target.routingEvents, relPosix, isTypeOnly ? 'typeImports' : 'imports');
      return 'routing';
    }
    if (resolved === EVENT_BUS_TARGET && relPosix !== 'shared/event-bus.ts') {
      if (!isTypeOnly && !isExcludedEventBusAccessorFile(relPosix)) {
        incrementMetric(target.eventBusAccessors, relPosix, 'imports');
      }
      return 'eventBus';
    }
    return null;
  }

  // Pass 1: imports, requires, dynamic imports
  function pass1(node: ts.Node): void {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const spec = node.moduleSpecifier.text;
      const clause = node.importClause;
      const isNamedOnlyTypeImport =
        clause !== undefined &&
        !clause.name &&
        clause.namedBindings !== undefined &&
        ts.isNamedImports(clause.namedBindings) &&
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((el) => el.isTypeOnly);
      const isAllTypeOnly = Boolean(clause?.isTypeOnly) || isNamedOnlyTypeImport;

      const kind = recordModuleSpec(spec, isAllTypeOnly);
      if (kind && clause && !isAllTypeOnly) {
        if (clause.name) {
          if (kind === 'domain') {
            domainBindings.add(clause.name.text);
          } else if (kind === 'common') {
            commonBindings.add(clause.name.text);
          } else if (kind === 'routing') {
            routingBindings.add(clause.name.text);
          } else if (kind === 'eventBus') {
            eventBusBindings.add(clause.name.text);
          } else if (kind === 'supportEvents') {
            supportEventsNamespaces.add(clause.name.text);
          }
        }
        if (clause.namedBindings) {
          if (ts.isNamespaceImport(clause.namedBindings)) {
            const local = clause.namedBindings.name.text;
            if (kind === 'domain') {
              domainBindings.add(local);
            } else if (kind === 'common') {
              commonBindings.add(local);
            } else if (kind === 'routing') {
              routingBindings.add(local);
            } else if (kind === 'eventBus') {
              eventBusBindings.add(local);
            } else if (kind === 'supportEvents') {
              supportEventsNamespaces.add(local);
            }
          } else if (ts.isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              if (el.isTypeOnly) {
                continue;
              }
              const orig = el.propertyName ? el.propertyName.text : el.name.text;
              const local = el.name.text;
              if (kind === 'domain') {
                domainBindings.add(local);
              } else if (kind === 'common') {
                commonBindings.add(local);
              } else if (kind === 'routing' && orig === 'routingEvents') {
                routingBindings.add(local);
              } else if (kind === 'eventBus' && orig === 'getInstance') {
                eventBusGetInstanceBindings.add(local);
              } else if (kind === 'supportEvents') {
                if (orig === 'defineEvent') {
                  defineEventBindings.add(local);
                } else if (orig === 'opaque') {
                  opaqueBindings.add(local);
                }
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
      ts.isStringLiteral(node.arguments[0])
    ) {
      const spec = node.arguments[0].text;
      const kind = recordModuleSpec(spec, false);
      if (kind) {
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
          if (kind === 'domain') {
            recordBindingPattern(maybeParent.name, domainBindings, undefined, domainBindings);
          } else if (kind === 'common') {
            recordBindingPattern(maybeParent.name, commonBindings, undefined, commonBindings);
          } else if (kind === 'routing') {
            recordBindingPattern(maybeParent.name, routingBindings, {
              routingEvents: routingBindings,
            });
          } else if (kind === 'eventBus') {
            recordBindingPattern(maybeParent.name, eventBusBindings, {
              getInstance: eventBusGetInstanceBindings,
            });
          } else if (kind === 'supportEvents') {
            recordBindingPattern(maybeParent.name, supportEventsNamespaces, {
              defineEvent: defineEventBindings,
              opaque: opaqueBindings,
            });
          }
        }
      }
    }
    ts.forEachChild(node, pass1);
  }
  pass1(sourceFile);

  // Pass 1b: default-parameter aliases (e.g. `eventEmitter = events`)
  function pass1b(node: ts.Node): void {
    if (
      ts.isParameter(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isIdentifier(node.initializer)
    ) {
      const initName = node.initializer.text;
      if (commonBindings.has(initName)) {
        commonBindings.add(node.name.text);
      }
      if (domainBindings.has(initName)) {
        domainBindings.add(node.name.text);
      }
      if (routingBindings.has(initName)) {
        routingBindings.add(node.name.text);
      }
    }
    ts.forEachChild(node, pass1b);
  }
  pass1b(sourceFile);

  // A later property overrides an earlier one, and a spread can set any property, so the
  // value that counts is the last one written, and a spread after it makes it unknown.
  function isOptionNamed(prop: ts.ObjectLiteralElementLike, option: string): boolean {
    return (
      (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) &&
      (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) &&
      prop.name.text === option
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
      if (ts.isSpreadAssignment(prop)) {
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

  function extractDefineEventTransactional(call: ts.CallExpression): boolean | null {
    const firstArg = call.arguments[0];
    if (!firstArg) {
      return null;
    }
    const unwrapped = unwrapTypeAndParenExpressions(firstArg);
    if (!ts.isObjectLiteralExpression(unwrapped)) {
      return null;
    }
    let transactional: boolean | null = false;
    for (const prop of unwrapped.properties) {
      if (ts.isSpreadAssignment(prop)) {
        transactional = null;
      } else if (isOptionNamed(prop, 'transactional')) {
        const init = ts.isPropertyAssignment(prop)
          ? unwrapTypeAndParenExpressions(prop.initializer)
          : null;
        if (init?.kind === ts.SyntaxKind.TrueKeyword) {
          transactional = true;
        } else if (init?.kind === ts.SyntaxKind.FalseKeyword) {
          transactional = false;
        } else {
          transactional = null;
        }
      }
    }
    return transactional;
  }

  // Pass 2: call sites
  function pass2(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      if (ts.isPropertyAccessExpression(node.expression)) {
        const method = node.expression.name.text;
        const receiver = node.expression.expression;

        if (method === 'emitChange') {
          incrementMetric(target.modelEvents, relPosix, 'emitChange');
        }

        if (DOMAIN_METHODS.has(method)) {
          const recv = unwrapChainReceiver(receiver, DOMAIN_METHODS);
          const term = terminalName(recv);
          const stripped = term ? stripLeadingPrefix(term) : '';
          if (
            (ts.isIdentifier(recv) && domainBindings.has(recv.text)) ||
            isDirectRequireOf(recv, relPosix, DOMAIN_EVENTS_PKG) ||
            /^domainEvents$/i.test(stripped)
          ) {
            incrementMetric(target.domainEvents, relPosix, method as MetricKey);
          }
        }

        const isRoutingMatched = (() => {
          if (relPosix === 'frontend/services/routing/events.ts' || !ROUTING_METHODS.has(method)) {
            return false;
          }
          const recv = unwrapChainReceiver(receiver, ROUTING_METHODS);
          const term = terminalName(recv);
          const stripped = term ? stripLeadingPrefix(term) : '';
          return (
            (ts.isIdentifier(recv) && routingBindings.has(recv.text)) ||
            isDirectRequireOf(recv, relPosix, ROUTING_EVENTS_TARGET) ||
            /^routingEvents$/i.test(stripped)
          );
        })();

        if (isRoutingMatched) {
          incrementMetric(target.routingEvents, relPosix, method as MetricKey);
        } else if (relPosix !== 'server/lib/common/events.js' && EMITTER_METHODS.has(method)) {
          const recv = unwrapChainReceiver(receiver, EMITTER_METHODS);
          const term = terminalName(recv);
          const stripped = term ? stripLeadingPrefix(term) : '';
          if (
            (ts.isIdentifier(recv) && commonBindings.has(recv.text)) ||
            isDirectRequireOf(recv, relPosix, COMMON_EVENTS_TARGET) ||
            /^(events|eventRegistry|eventEmitter|serverEvents|serverEventBus)$/i.test(stripped)
          ) {
            incrementMetric(target.commonEvents, relPosix, method as MetricKey);
          }
        }

        if (
          relPosix !== 'shared/event-bus.ts' &&
          !isExcludedEventBusAccessorFile(relPosix) &&
          method === 'getInstance'
        ) {
          if (
            (ts.isIdentifier(receiver) && eventBusBindings.has(receiver.text)) ||
            isDirectRequireOf(receiver, relPosix, EVENT_BUS_TARGET)
          ) {
            incrementMetric(target.eventBusAccessors, relPosix, 'getInstance');
          }
        }

        if (
          method === 'opaque' &&
          ((ts.isIdentifier(receiver) && supportEventsNamespaces.has(receiver.text)) ||
            isDirectRequireOf(receiver, relPosix, SUPPORT_EVENTS_PKG))
        ) {
          incrementMetric(target.opaqueFields, relPosix, 'opaque');
        }

        if (
          method === 'defineEvent' &&
          ((ts.isIdentifier(receiver) && supportEventsNamespaces.has(receiver.text)) ||
            isDirectRequireOf(receiver, relPosix, SUPPORT_EVENTS_PKG))
        ) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          target.definedEvents.push({
            name: extractDefineEventName(node),
            transactional: extractDefineEventTransactional(node),
            file: relPosix,
            line,
          });
        }
      } else if (ts.isIdentifier(node.expression)) {
        const callee = node.expression.text;
        if (
          relPosix !== 'shared/event-bus.ts' &&
          !isExcludedEventBusAccessorFile(relPosix) &&
          eventBusGetInstanceBindings.has(callee)
        ) {
          incrementMetric(target.eventBusAccessors, relPosix, 'getInstance');
        }
        if (opaqueBindings.has(callee)) {
          incrementMetric(target.opaqueFields, relPosix, 'opaque');
        }
        if (defineEventBindings.has(callee) || callee === 'defineEvent') {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
          target.definedEvents.push({
            name: extractDefineEventName(node),
            transactional: extractDefineEventTransactional(node),
            file: relPosix,
            line,
          });
        }
      }
    }
    ts.forEachChild(node, pass2);
  }
  pass2(sourceFile);

  return target;
}

export function scanGhostCore(rootDir: string = coreRoot): ScanResult {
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

  const acc: ScanResult = {
    domainEvents: {},
    commonEvents: {},
    modelEvents: {},
    routingEvents: {},
    eventBusAccessors: {},
    opaqueFields: {},
    definedEvents: [],
  };

  for (const fullPath of sourceFiles) {
    const relPosix = normalizePosix(path.relative(rootDir, fullPath));
    scanSourceText(relPosix, readFileSync(fullPath, 'utf8'), acc);
  }

  return {
    domainEvents: sortSection(acc.domainEvents),
    commonEvents: sortSection(acc.commonEvents),
    modelEvents: sortSection(acc.modelEvents),
    routingEvents: sortSection(acc.routingEvents),
    eventBusAccessors: sortSection(acc.eventBusAccessors),
    opaqueFields: sortSection(acc.opaqueFields),
    definedEvents: acc.definedEvents,
  };
}

export function assertUniqueStaticEventNames(definedEvents: DefinedEventSite[]): void {
  const seen = new Map<string, DefinedEventSite>();
  for (const def of definedEvents) {
    assert.ok(
      def.name !== null && def.name.length > 0,
      `defineEvent() at ${def.file}:${def.line} must pass a static non-empty string literal name`,
    );
    assert.ok(
      def.transactional !== null,
      `defineEvent() at ${def.file}:${def.line} must pass a static boolean literal for transactional when set`,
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

export const INVENTORY_HEADER = [
  '# Legacy event inventory. Update with `pnpm --filter ghost event-inventory:update`',
  '# (scans ghost/core/ server/, shared/, frontend/, and root wiring files).',
  '# Paths are relative to ghost/core/.',
  '# Legacy bus sections (domainEvents, commonEvents, modelEvents, routingEvents)',
  '# list what is left to port. A test keeps them in step with the code, so a new',
  '# use of a legacy mechanism shows here as an addition. A section is deleted once empty.',
  '# eventBusAccessors tracks shared/event-bus getInstance() callers outside boot.js and service roots.',
  '# opaqueFields tracks opaque<T>() fields on typed event definitions.',
].join('\n');

export function formatInventoryYaml(scanned: ScanResult): string {
  const doc: Record<string, SectionMap> = {};
  for (const sectionName of [
    'domainEvents',
    'commonEvents',
    'modelEvents',
    'routingEvents',
  ] as const) {
    const section = scanned[sectionName];
    if (Object.keys(section).length > 0) {
      doc[sectionName] = section;
    }
  }
  doc.eventBusAccessors = scanned.eventBusAccessors;
  doc.opaqueFields = scanned.opaqueFields;

  const dumped = yaml.dump(doc, {
    indent: 2,
    lineWidth: -1,
    noRefs: true,
    quotingType: "'",
  });
  return `${INVENTORY_HEADER}\n${dumped.trimEnd()}\n`;
}

export function updateInventoryFile(
  inventoryPath: string = path.join(coreRoot, 'legacy-event-inventory.yaml'),
  rootDir: string = coreRoot,
): string {
  const formatted = formatInventoryYaml(scanGhostCore(rootDir));
  writeFileSync(inventoryPath, formatted, 'utf8');
  return formatted;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--update') {
    updateInventoryFile();
    process.stdout.write('Updated ghost/core/legacy-event-inventory.yaml\n');
  } else {
    process.stderr.write(
      'Usage: pnpm --filter ghost event-inventory:update (pass --update to regenerate ghost/core/legacy-event-inventory.yaml)\n',
    );
    process.exitCode = 1;
  }
}
