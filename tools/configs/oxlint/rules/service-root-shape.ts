import type { CreateRule, ESTree, Scope, Variable } from '@oxlint/plugins';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readLegacyServices, servicesRoot } from '../legacy-services.ts';

const ALLOWED_EXTRA_VALUE_TYPES = new Set([
  'Identifier',
  'ArrowFunctionExpression',
  'FunctionExpression',
  'Literal',
]);

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const serviceRoot = new RegExp(`^${servicesRoot}/([^/]+)/index\\.ts$`);
// Read once per process, so every root in a run is checked against one list.
let legacyServices: ReturnType<typeof readLegacyServices> | undefined;

/**
 * Enforces the public source shape of every service root, unless the service
 * is listed in the legacy service inventory. That includes what its `create`
 * takes: nothing, or one destructured `Pick` of the `SiteDependencies` boot
 * hands every root, so the type check rejects a name that type does not hold.
 * `create` must be a function the rule can prove runs: written in the call, a
 * local function declaration or const function, or the one `create` of a
 * lifecycle object written in the call with plain keys. Anything else could take
 * anything, since nothing type-checks boot's call.
 */
export const serviceRootShape: CreateRule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Keep service roots limited to init, stop, service and declared extras',
    },
    schema: [
      {
        type: 'object',
        properties: {
          helperImport: { type: 'string' },
          siteDependenciesImport: { type: 'string' },
        },
        required: ['helperImport', 'siteDependenciesImport'],
        additionalProperties: false,
      },
    ],
    messages: {
      runtimeExport: 'Named runtime exports belong in extras; type-only exports are allowed.',
      defaultExport: 'Export a default initializer created by the Support defineService helper.',
      alias: 'Initializer and extras aliases must resolve to local const declarations.',
      arguments: 'Use defineService(name, create or { create, start?, stop? }, extras?).',
      explicitExtras: 'Extras must be an explicit object so every member can be catalogued.',
      property: 'List extras explicitly with static names; no spreads or accessors.',
      duplicate: 'List each extra once.',
      value: 'Pass helper references instead of invoking or constructing extras on import.',
      mutation:
        'Do not add, override or remove initializer properties, extras or CommonJS exports.',
      escape:
        'Do not pass the initializer or extras to another function; declare helpers through extras.',
      unresolvedCreate:
        "Pass create as a function written in the call, a local function declaration or a local const function, or inside a lifecycle object written in the call, so its dependencies can be checked against SiteDependencies. To delegate to an imported factory, wrap it: ({ logging }: Pick<SiteDependencies, 'logging'>) => createExample({ logging }).",
      lifecycle:
        'Write the lifecycle object in the defineService call with plain keys and one create: no spreads, computed keys or accessors, so the create that runs is the one checked.',
      argumentsObject:
        'create may not read arguments; name what it uses in its Pick of SiteDependencies.',
      dependencies:
        "create takes nothing, or one destructured Pick of SiteDependencies, such as ({ logging }: Pick<SiteDependencies, 'logging'>). Name what the root uses and pass its components single values.",
    },
  },
  create(context) {
    const filename = path.relative(root, context.filename).split(path.sep).join('/');
    const service = serviceRoot.exec(filename)?.[1];
    if (!service) {
      return {};
    }
    // Transitional: exists until every legacy root migrates.
    // Delete when the inventory's services list is empty.
    legacyServices ??= readLegacyServices(root);
    if (legacyServices.has(service)) {
      return {};
    }
    const sourceCode = context.sourceCode;
    const option = context.options[0];
    const options = option && typeof option === 'object' && !Array.isArray(option) ? option : {};
    const helperImport = options.helperImport;
    const siteDependenciesImport = options.siteDependenciesImport;
    // Bindings of the SiteDependencies type imported from siteDependenciesImport.
    const siteDependencies = new Set<Variable | undefined>();
    const factories = new Set<Variable | undefined>();
    const constants = new Map<Variable | undefined, ESTree.Node>();
    const aliases: [Variable | undefined, ESTree.Node][] = [];
    const managed = new Set<Variable | undefined>();
    const calls: ESTree.CallExpression[] = [];
    const argumentReads: Extract<ESTree.Node, { type: 'Identifier' }>[] = [];
    const mutations: { node: ESTree.Node; target: ESTree.Node }[] = [];
    let defaultExport: ESTree.ExportDefaultDeclaration | undefined;

    function variable(
      identifier: Extract<ESTree.Node, { type: 'Identifier' }>,
    ): Variable | undefined {
      for (let scope: Scope | null = sourceCode.getScope(identifier); scope; scope = scope.upper) {
        const found = scope.set.get(identifier.name);
        if (found) {
          return found;
        }
      }
      return undefined;
    }
    function unwrap(node: ESTree.Node) {
      while (
        node.type === 'TSAsExpression' ||
        node.type === 'TSTypeAssertion' ||
        node.type === 'TSNonNullExpression' ||
        node.type === 'TSSatisfiesExpression' ||
        node.type === 'ChainExpression'
      ) {
        node = node.expression;
      }
      return node;
    }
    function report(node: ESTree.Node, messageId: string) {
      context.report({ node, messageId });
    }
    function resolve(
      node: ESTree.Node,
      bindings: Set<Variable | undefined>,
      seen = new Set<Variable | undefined>(),
    ): ESTree.Node | undefined {
      node = unwrap(node);
      if (node.type !== 'Identifier') {
        return node;
      }
      const binding = variable(node);
      const value = constants.get(binding);
      if (!value || seen.has(binding)) {
        report(node, 'alias');
        return;
      }
      seen.add(binding);
      bindings.add(binding);
      return resolve(value, bindings, seen);
    }
    function propertyName(node: ESTree.Node) {
      if (node.type !== 'MemberExpression') {
        return;
      }
      if (!node.computed && node.property.type === 'Identifier') {
        return node.property.name;
      }
      if (node.computed && node.property.type === 'Literal') {
        return node.property.value;
      }
      return undefined;
    }
    function referencesManaged(node: ESTree.Node): boolean {
      node = unwrap(node);
      if (node.type === 'Identifier') {
        const binding = variable(node);
        return (
          managed.has(binding) ||
          (node.name === 'exports' && (!binding || binding.defs.length === 0))
        );
      }
      if (
        node.type === 'MemberExpression' &&
        propertyName(node) === 'extras' &&
        referencesManaged(node.object)
      ) {
        return true;
      }
      return (
        node.type === 'MemberExpression' &&
        propertyName(node) === 'exports' &&
        node.object.type === 'Identifier' &&
        node.object.name === 'module' &&
        (!variable(node.object) || variable(node.object)?.defs.length === 0)
      );
    }
    function managedMember(node: ESTree.Node) {
      node = unwrap(node);
      return (
        referencesManaged(node) ||
        (node.type === 'MemberExpression' && referencesManaged(node.object))
      );
    }
    // The rule accepts only a create it can prove is the one that runs: a function
    // written inline, a function declaration, or a const bound to a function
    // expression. A function's binding cannot be swapped without a type error, but
    // an object's properties can, so a lifecycle object must be written inline.
    function localFunction(
      node: ESTree.Node,
    ): ESTree.Function | ESTree.ArrowFunctionExpression | undefined {
      node = unwrap(node);
      if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
        return node;
      }
      if (node.type !== 'Identifier') {
        return undefined;
      }
      const binding = variable(node);
      if (binding?.defs.length !== 1) {
        return undefined;
      }
      const declaration = binding.defs[0]!.node;
      if (declaration.type === 'FunctionDeclaration') {
        return declaration;
      }
      const value = constants.get(binding);
      const fn = value && unwrap(value);
      return fn?.type === 'ArrowFunctionExpression' || fn?.type === 'FunctionExpression'
        ? fn
        : undefined;
    }
    // The create of an inline lifecycle object. Any property the rule cannot read
    // statically, such as a spread, a computed key or an accessor, could replace
    // create, so it is reported and no create is returned.
    function lifecycleCreate(object: ESTree.ObjectExpression) {
      let create: ESTree.Node | undefined;
      for (const property of object.properties) {
        if (
          property.type !== 'Property' ||
          property.computed ||
          property.kind !== 'init' ||
          (property.key.type !== 'Identifier' &&
            (property.key.type !== 'Literal' || typeof property.key.value !== 'string'))
        ) {
          report(property, 'lifecycle');
          return null;
        }
        const name = property.key.type === 'Identifier' ? property.key.name : property.key.value;
        if (name === 'create') {
          if (create) {
            report(property, 'lifecycle');
            return null;
          }
          create = property.value;
        }
      }
      return create && localFunction(create);
    }
    // A create that reads its own `arguments` can pass boot's object on unchecked.
    const runtimeWrappers = new Set([
      'TSAsExpression',
      'TSSatisfiesExpression',
      'TSNonNullExpression',
      'TSTypeAssertion',
      'TSInstantiationExpression',
    ]);
    function readsArguments(create: ESTree.Function | ESTree.ArrowFunctionExpression) {
      return argumentReads.find((identifier) => {
        const parent = identifier.parent;
        if (
          (parent.type === 'MemberExpression' &&
            parent.property === identifier &&
            !parent.computed) ||
          ((parent.type === 'Property' ||
            parent.type === 'MethodDefinition' ||
            parent.type === 'PropertyDefinition' ||
            parent.type === 'TSPropertySignature' ||
            parent.type === 'TSMethodSignature') &&
            parent.key === identifier &&
            !parent.computed &&
            !(parent.type === 'Property' && parent.shorthand))
        ) {
          return false;
        }
        // An arrow function has no arguments of its own; any other function does.
        for (let node: ESTree.Node | null = parent; node; node = node.parent) {
          if (node === create) {
            return true;
          }
          if (node.type === 'FunctionExpression' || node.type === 'FunctionDeclaration') {
            return false;
          }
          // A type, such as `typeof arguments`, reads nothing at runtime. The
          // expression inside a cast or non-null assertion still runs.
          if (node.type.startsWith('TS') && !runtimeWrappers.has(node.type)) {
            return false;
          }
        }
        return false;
      });
    }
    function isSitePick(parameter: ESTree.Node) {
      if (parameter.type !== 'ObjectPattern') {
        return false;
      }
      const type = parameter.typeAnnotation?.typeAnnotation;
      if (
        type?.type !== 'TSTypeReference' ||
        type.typeName.type !== 'Identifier' ||
        type.typeName.name !== 'Pick' ||
        // Only TypeScript's own Pick: a Pick the file declares or imports could add keys.
        variable(type.typeName) !== undefined ||
        parameter.properties.some((property) => property.type === 'RestElement')
      ) {
        return false;
      }
      const [picked, keys] = type.typeArguments?.params ?? [];
      // Resolved by binding, so a SiteDependencies declared in the file, even
      // one shadowing the import in an inner scope, is not the site's.
      return (
        picked?.type === 'TSTypeReference' &&
        picked.typeName.type === 'Identifier' &&
        siteDependencies.has(variable(picked.typeName)) &&
        keys !== undefined
      );
    }
    function inspectCreate(definition: ESTree.Node) {
      const node = unwrap(definition);
      const create = node.type === 'ObjectExpression' ? lifecycleCreate(node) : localFunction(node);
      if (create === null) {
        return;
      }
      // defineService infers its dependencies from create, and boot.js is not
      // type-checked, so a create this rule cannot see could take anything.
      if (!create) {
        report(definition, 'unresolvedCreate');
        return;
      }
      const read = readsArguments(create);
      if (read) {
        report(read, 'argumentsObject');
        return;
      }
      if (create.params.length === 0) {
        return;
      }
      if (create.params.length > 1 || !isSitePick(create.params[0]!)) {
        report(create.params[0]!, 'dependencies');
      }
    }
    function inspectExtras(object: ESTree.Node) {
      if (object.type !== 'ObjectExpression') {
        report(object, 'explicitExtras');
        return;
      }
      const names = new Set<string>();
      for (const property of object.properties) {
        if (
          property.type !== 'Property' ||
          property.computed ||
          property.kind !== 'init' ||
          (property.key.type !== 'Identifier' && property.key.type !== 'Literal') ||
          (property.key.type === 'Literal' && typeof property.key.value !== 'string')
        ) {
          report(property, 'property');
          continue;
        }
        const name = property.key.type === 'Identifier' ? property.key.name : property.key.value;
        if (names.has(name)) {
          report(property, 'duplicate');
        }
        names.add(name);
        const value = unwrap(property.value);
        if (!ALLOWED_EXTRA_VALUE_TYPES.has(value.type)) {
          report(property.value, 'value');
        }
      }
    }

    return {
      ImportDeclaration(node) {
        if (node.source.value === siteDependenciesImport) {
          for (const specifier of node.specifiers) {
            if (
              specifier.type === 'ImportSpecifier' &&
              specifier.imported.type === 'Identifier' &&
              specifier.imported.name === 'SiteDependencies'
            ) {
              siteDependencies.add(variable(specifier.local));
            }
          }
        }
        if (node.source.value === helperImport && node.importKind !== 'type') {
          for (const specifier of node.specifiers) {
            if (
              specifier.type === 'ImportSpecifier' &&
              specifier.importKind !== 'type' &&
              specifier.imported.type === 'Identifier' &&
              specifier.imported.name === 'defineService'
            ) {
              factories.add(variable(specifier.local));
            }
          }
        }
      },
      VariableDeclarator(node) {
        if (node.id.type === 'Identifier' && node.init) {
          const binding = variable(node.id);
          aliases.push([binding, node.init]);
          if (node.parent.type === 'VariableDeclaration' && node.parent.kind === 'const') {
            constants.set(binding, node.init);
          }
        }
      },
      ExportDefaultDeclaration(node) {
        defaultExport = node;
      },
      ExportNamedDeclaration(node) {
        if (
          node.exportKind !== 'type' &&
          (node.declaration || node.specifiers.some((specifier) => specifier.exportKind !== 'type'))
        ) {
          report(node, 'runtimeExport');
        }
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== 'type') {
          report(node, 'runtimeExport');
        }
      },
      TSExportAssignment(node) {
        report(node, 'runtimeExport');
      },
      CallExpression(node) {
        calls.push(node);
      },
      Identifier(node) {
        if (node.name === 'arguments') {
          argumentReads.push(node);
        }
      },
      AssignmentExpression(node) {
        if (node.operator === '=' && node.left.type === 'Identifier') {
          aliases.push([variable(node.left), node.right]);
        }
        mutations.push({ node, target: node.left });
      },
      UpdateExpression(node) {
        mutations.push({ node, target: node.argument });
      },
      UnaryExpression(node) {
        if (node.operator === 'delete') {
          mutations.push({ node, target: node.argument });
        }
      },
      'Program:exit'(program) {
        if (!defaultExport) {
          report(program, 'defaultExport');
          return;
        }
        const initializer = resolve(defaultExport.declaration, managed);
        if (!initializer) {
          return;
        }
        if (
          initializer.type !== 'CallExpression' ||
          initializer.callee.type !== 'Identifier' ||
          !factories.has(variable(initializer.callee))
        ) {
          report(defaultExport, 'defaultExport');
          return;
        }
        if (
          ![2, 3].includes(initializer.arguments.length) ||
          initializer.arguments.some((argument) => argument.type === 'SpreadElement')
        ) {
          report(initializer, 'arguments');
          return;
        }
        inspectCreate(initializer.arguments[1]!);
        if (initializer.arguments[2]) {
          // Transitional: exists until callers stop using signing-keys and link-redirection extras.
          // Delete when neither root exposes extras and defineService drops the argument.
          const extras = resolve(initializer.arguments[2], managed);
          if (extras) {
            inspectExtras(extras);
          }
        }
        // Follow aliases in every lexical scope using bindings, not identifier spellings.
        let changed = true;
        while (changed) {
          changed = false;
          for (const [binding, value] of aliases) {
            if (!managed.has(binding) && referencesManaged(value)) {
              managed.add(binding);
              changed = true;
            }
          }
        }
        for (const call of calls) {
          if (call !== initializer && call.arguments.some(referencesManaged)) {
            report(call, 'escape');
          }
        }
        for (const { node, target } of mutations) {
          if (
            managedMember(target) &&
            !(
              node.type === 'AssignmentExpression' &&
              target.type === 'Identifier' &&
              node.operator === '=' &&
              referencesManaged(node.right)
            )
          ) {
            report(node, 'mutation');
          }
        }
      },
    };
  },
};
