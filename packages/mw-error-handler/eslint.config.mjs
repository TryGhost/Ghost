import { nodeLibConfig } from '@internal/cfg-eslint';

export default nodeLibConfig({
  typescript: false,
  commonjs: true,
  srcGlobs: ['index.js', 'lib/**/*.js'],
  testGlobs: ['test/**/*.js'],
  // Express treats a middleware as an error handler only when it takes four arguments, so
  // jsonErrorRenderer keeps an unused `_next`. Ghost's own JavaScript allows `_` arguments too.
  extraSrcRules: {
    'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
  },
});
