import type { CreateRule, ESTree, Scope } from '@oxlint/plugins';

const helperImport = '#support/module';
// Calls that write properties onto their first argument.
const exportWriters: Record<string, string[]> = {
  Object: ['assign', 'defineProperty', 'defineProperties'],
  Reflect: ['set', 'defineProperty'],
};

/**
 * Enforces the public source shape of every shared module entry point
 * (`ghost/shared/<name>/index.ts`): one `export const <name> = defineModule(...)`
 * and no other runtime export. Type exports are allowed.
 */
export const sharedModuleShape: CreateRule = {
  meta: {
    type: 'problem',
    docs: {
      description: 'Keep shared module entry points limited to one defineModule export',
    },
    schema: [],
    messages: {
      missing: `Export the module inline as \`export const <name> = defineModule(...)\`, with defineModule imported from '${helperImport}'.`,
      runtimeExport:
        'A shared module exports only its defineModule result; type-only exports are allowed.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    const helpers = new Set<string>();
    const exports: ESTree.Node[] = [];

    function isUndeclared(identifier: Extract<ESTree.Node, { type: 'Identifier' }>) {
      for (let scope: Scope | null = sourceCode.getScope(identifier); scope; scope = scope.upper) {
        const found = scope.set.get(identifier.name);
        if (found) {
          return found.defs.length === 0;
        }
      }
      return true;
    }
    // Type-only wrappers such as `satisfies` and `as` have no runtime effect.
    function unwrap(node: ESTree.Node): ESTree.Node {
      while (
        node.type === 'TSSatisfiesExpression' ||
        node.type === 'TSAsExpression' ||
        node.type === 'TSTypeAssertion' ||
        node.type === 'TSNonNullExpression'
      ) {
        node = node.expression;
      }
      return node;
    }
    function isProperty(node: ESTree.MemberExpression, name: string) {
      return node.computed
        ? node.property.type === 'Literal' && node.property.value === name
        : node.property.type === 'Identifier' && node.property.name === name;
    }
    // `exports` or `module.exports` in a file compiled to CommonJS, or a member of either.
    function isCommonJsExport(node: ESTree.Node): boolean {
      node = unwrap(node);
      if (node.type === 'Identifier') {
        return node.name === 'exports' && isUndeclared(node);
      }
      if (node.type !== 'MemberExpression') {
        return false;
      }
      const object = unwrap(node.object);
      if (
        object.type === 'Identifier' &&
        object.name === 'module' &&
        isProperty(node, 'exports') &&
        isUndeclared(object)
      ) {
        return true;
      }
      return isCommonJsExport(object);
    }

    // An assignment target, including every target inside a destructuring pattern.
    function writesCommonJsExport(target: ESTree.Node): boolean {
      switch (target.type) {
        case 'ObjectPattern':
          return target.properties.some((property) =>
            writesCommonJsExport(
              property.type === 'RestElement' ? property.argument : property.value,
            ),
          );
        case 'ArrayPattern':
          return target.elements.some(
            (element) => element !== null && writesCommonJsExport(element),
          );
        case 'AssignmentPattern':
          return writesCommonJsExport(target.left);
        case 'RestElement':
          return writesCommonJsExport(target.argument);
        default:
          return isCommonJsExport(target);
      }
    }

    return {
      ImportDeclaration(node) {
        if (node.source.value !== helperImport || node.importKind === 'type') {
          return;
        }
        for (const specifier of node.specifiers) {
          if (
            specifier.type === 'ImportSpecifier' &&
            specifier.importKind !== 'type' &&
            specifier.imported.type === 'Identifier' &&
            specifier.imported.name === 'defineModule'
          ) {
            helpers.add(specifier.local.name);
          }
        }
      },
      ExportNamedDeclaration(node) {
        if (node.exportKind === 'type') {
          return;
        }
        if (node.declaration) {
          // Interfaces, type aliases and declare statements are type-only.
          if (
            node.declaration.type === 'TSInterfaceDeclaration' ||
            node.declaration.type === 'TSTypeAliasDeclaration' ||
            ('declare' in node.declaration && node.declaration.declare)
          ) {
            return;
          }
          exports.push(node);
          return;
        }
        if (node.specifiers.some((specifier) => specifier.exportKind !== 'type')) {
          exports.push(node);
        }
      },
      ExportDefaultDeclaration(node) {
        exports.push(node);
      },
      ExportAllDeclaration(node) {
        if (node.exportKind !== 'type') {
          exports.push(node);
        }
      },
      TSExportAssignment(node) {
        exports.push(node);
      },
      AssignmentExpression(node) {
        if (writesCommonJsExport(node.left)) {
          exports.push(node);
        }
      },
      // Object.assign(exports, ...), Reflect.set(module.exports, ...) and the like.
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          isUndeclared(callee.object) &&
          (exportWriters[callee.object.name] ?? []).some((name) => isProperty(callee, name)) &&
          node.arguments[0] &&
          isCommonJsExport(node.arguments[0])
        ) {
          exports.push(node);
        }
      },
      'Program:exit'(program) {
        const isModule = (node: ESTree.Node) => {
          if (
            node.type !== 'ExportNamedDeclaration' ||
            node.declaration?.type !== 'VariableDeclaration' ||
            node.declaration.kind !== 'const' ||
            node.declaration.declarations.length !== 1
          ) {
            return false;
          }
          const [declarator] = node.declaration.declarations;
          const init = declarator!.init && unwrap(declarator!.init);
          return (
            declarator!.id.type === 'Identifier' &&
            init?.type === 'CallExpression' &&
            init.callee.type === 'Identifier' &&
            helpers.has(init.callee.name)
          );
        };
        const module = exports.find(isModule);
        if (!module) {
          context.report({ node: program, messageId: 'missing' });
        }
        for (const node of exports) {
          if (node !== module) {
            context.report({ node, messageId: 'runtimeExport' });
          }
        }
      },
    };
  },
};
