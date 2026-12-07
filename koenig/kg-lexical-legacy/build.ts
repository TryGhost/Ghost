import { build } from 'esbuild';

const lazyJsdom = new URL('./src/lazy-jsdom.ts', import.meta.url).pathname;

// One file, Lexical 0.13.1 and the published Koenig packages inlined, so nothing
// in it resolves a Koenig package name at runtime. The release archive points
// those names at the workspace packages, which are on the current Lexical.
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'build/index.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  logLevel: 'info',
  plugins: [
    {
      name: 'lazy-jsdom',
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /^jsdom$/ }, ({ importer }) =>
          importer === lazyJsdom ? { path: 'jsdom', external: true } : { path: lazyJsdom },
        );
      },
    },
  ],
});
