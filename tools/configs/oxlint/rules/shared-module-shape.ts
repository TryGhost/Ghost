import type { CreateRule, ESTree, Scope } from '@oxlint/plugins';

const helperImport = '#support/module';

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
    // `exports.x = ...` or `module.exports = ...` in a file compiled to CommonJS.
    function isCommonJsExport(node: ESTree.Node): boolean {
      if (node.type !== 'MemberExpression') {
        return false;
      }
      const object = node.object;
      if (object.type === 'Identifier') {
        return (
          (object.name === 'exports' ||
            (object.name === 'module' &&
              (node.computed
                ? node.property.type === 'Literal' && node.property.value === 'exports'
                : node.property.type === 'Identifier' && node.property.name === 'exports'))) &&
          isUndeclared(object)
        );
      }
      return isCommonJsExport(object);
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
        if (isCommonJsExport(node.left)) {
          exports.push(node);
        }
      },
      'Program:exit'(program) {
        const isModule = (node: ESTree.Node) =>
          node.type === 'ExportNamedDeclaration' &&
          node.declaration?.type === 'VariableDeclaration' &&
          node.declaration.kind === 'const' &&
          node.declaration.declarations.length === 1 &&
          node.declaration.declarations[0]!.id.type === 'Identifier' &&
          node.declaration.declarations[0]!.init?.type === 'CallExpression' &&
          node.declaration.declarations[0]!.init.callee.type === 'Identifier' &&
          helpers.has(node.declaration.declarations[0]!.init.callee.name);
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
