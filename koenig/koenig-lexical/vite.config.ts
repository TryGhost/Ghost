import 'dotenv/config';
import mdx from '@mdx-js/rollup';
import pkg from './package.json';
import react from '@vitejs/plugin-react';
import svgr from 'vite-plugin-svgr';
import {defineConfig, esmExternalRequirePlugin, loadEnv} from 'vite';
import {resolve, dirname} from 'path';
import {fileURLToPath} from 'url';
import {createRequire} from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const outputFileName = pkg.name[0] === '@' ? pkg.name.slice(pkg.name.indexOf('/') + 1) : pkg.name;

// https://vitejs.dev/config/
export default (function viteConfig({mode}) {
    const env = loadEnv(mode, process.cwd());
    process.env = {...process.env, ...env};

    const plugins = [
        svgr(),
        react(),
        mdx(),
        // Convert CJS require("react")/require("react-dom") calls inside
        // bundled dependencies to ESM imports so the ESM build has no
        // runtime require() shims that break in browsers
        esmExternalRequirePlugin({
            external: [/^react($|\/)/, /^react-dom($|\/)/],
            skipDuplicateCheck: true
        })
    ];

    return defineConfig({
        plugins,
        server: {
            // Allow access from Ghost's Docker dev environment (host.docker.internal)
            allowedHosts: true
        },
        define: {
            'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV),
            'process.env.VITEST_SEGFAULT_RETRY': 3,
            __APP_VERSION__: JSON.stringify(pkg.version)
        },
        resolve: {
            alias: {
                // required to prevent double-bundling of yjs due to cjs/esm mismatch
                // (see https://github.com/facebook/lexical/issues/2153)
                yjs: require.resolve('yjs/src/index.js')
            }
        },
        optimizeDeps: {
            include: [
                '@tryghost/kg-clean-basic-html',
                '@tryghost/kg-default-transforms',
                '@tryghost/kg-markdown-html-renderer',
                '@tryghost/kg-simplemde'
            ]
        },
        build: {
            minify: true,
            sourcemap: true,
            cssCodeSplit: true,
            lib: {
                entry: resolve(__dirname, 'src/index.ts'),
                formats: ['es'],
                fileName: () => `${outputFileName}.js`
            },
            rolldownOptions: {
                output: {
                    assetFileNames: (assetInfo) => {
                        // Vite 6 changed CSS output naming in lib mode from
                        // 'style.css' to deriving from the entry filename.
                        // Preserve 'style.css' for backwards compatibility.
                        if (assetInfo.names?.[0]?.endsWith('.css')) {
                            return 'style.css';
                        }
                        return assetInfo.names?.[0] ?? '[name][extname]';
                    }
                }
            }
        },
        test: {
            globals: true, // required for @testing-library/jest-dom extensions
            environment: 'jsdom',
            setupFiles: './test/test-setup.ts',
            include: ['./test/unit/**/*.test.{js,jsx,ts,tsx}'],
            testTimeout: process.env.TIMEOUT ? parseInt(process.env.TIMEOUT) : 10000,
            // Everything that imports Yjs has to get the one copy the `yjs`
            // alias above points at, as it does in the built editor. Vitest
            // would otherwise load these straight from node_modules with a
            // second copy.
            server: {deps: {inline: [/@hocuspocus\//, 'y-protocols']}},
            ...(process.env.CI && { // https://github.com/vitest-dev/vitest/issues/1674
                minThreads: 1,
                maxThreads: 2
            })
        }
    });
});
