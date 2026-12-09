import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

// The CLI exposes full resolver options through its webpackConfig hook. Its
// config loader needs a JS entrypoint; a .ts entrypoint would require ts-node.
// Prefer authored source even when Core's build:tsc has emitted adjacent JS.
export default {
  resolve: {
    extensions: [
      '.ts',
      '.tsx',
      '.mts',
      '.cts',
      '.js',
      '.jsx',
      '.mjs',
      '.cjs',
      '.json',
      '.node',
      '.d.ts',
      '.d.mts',
      '.d.cts',
    ],
    extensionAlias: {
      '.js': ['.ts', '.tsx', '.js'],
      '.jsx': ['.tsx', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
      '.cjs': ['.cts', '.cjs'],
    },
  },
};

const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function sourceExclusions(root) {
  // Declarations are skipped, except the authored ones where a boundary rule
  // looks at them: clients, shared modules and bootstrap. Ghost emits none.
  const exclusions = ['^(?!clients/|ghost/shared/|ghost/bootstrap/).*\\.d\\.[cm]?ts$'];
  // Ghost's tsconfig compiles these scanned roots in place, so JavaScript
  // emitted beside their TypeScript is skipped. MigratorConfig.mts also
  // compiles in place, but ghost/ itself is not scanned. A checkout without
  // one of these roots, such as a test fixture, has nothing there to skip.
  const roots = ['ghost/core', 'ghost/bootstrap', 'ghost/shared', 'ghost/bin']
    .map((directory) => path.join(root, directory))
    .filter((directory) => existsSync(directory));
  const entries = roots.flatMap((directory) =>
    readdirSync(directory, { recursive: true, withFileTypes: true }),
  );
  for (const entry of entries) {
    if (
      !entry.isFile() ||
      !/\.(?:[cm]?ts|tsx)$/.test(entry.name) ||
      /\.d\.[cm]?ts$/.test(entry.name)
    ) {
      continue;
    }
    const output = path.join(entry.parentPath, entry.name.replace(/\.([cm]?)tsx?$/, '.$1js'));
    if (existsSync(output)) {
      // Only a matching TypeScript source establishes an emitted companion;
      // authored JavaScript elsewhere remains part of the graph.
      exclusions.push(`^${escape(path.relative(root, output).split(path.sep).join('/'))}$`);
    }
  }
  return exclusions;
}
