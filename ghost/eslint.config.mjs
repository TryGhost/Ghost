import js from '@eslint/js';
import globals from 'globals';
import ghostPlugin from 'eslint-plugin-ghost';
import tseslint from 'typescript-eslint';

import {
  correctnessRules,
  jsUnusedVarsRule,
  mochaRulesOff,
  nodeLibRules,
  strictLinterOptions,
} from '@internal/cfg-eslint';

// nodeLibRules + jsUnusedVarsRule covers the bulk. Two workspace-specific:
// turn off ghost/filenames/match-regex and no-unused-private-class-members (codebase has
// intentional placeholder private fields; ESLint 9 added this rule to
// recommended without warning).
const ghostBaseRules = {
  ...nodeLibRules,
  ...jsUnusedVarsRule,
  'ghost/filenames/match-regex': 'off',
  'no-unused-private-class-members': 'off',
};

const mochaRulesOffForGhost = mochaRulesOff(ghostPlugin);

// LEGACY: typescript-eslint v8's recommended ruleset is stricter than the old
// plugin:ghost/ts posture. These overrides restore the previous behavior so
// the TS migration isn't blocked. Re-enabling each is its own cleanup PR
// (counts are codebase-wide and large — flipping any would block this PR).
// Applied across 4 file-glob blocks in ghost to ensure they win over
// every tseslint extends in the chain.
const tsLegacyRelaxations = {
  // LEGACY: tseslint v8 default. Switching means cleaning up CommonJS
  // `require()` calls across hundreds of .ts files.
  '@typescript-eslint/no-require-imports': 'off',
  // LEGACY: tseslint v8 default. Codebase uses `expect(x).to.be.true`
  // patterns that read as unused expressions.
  '@typescript-eslint/no-unused-expressions': 'off',
  // LEGACY: tseslint v8 default. `Function` used as a type for callbacks.
  '@typescript-eslint/no-unsafe-function-type': 'off',
  // LEGACY: previous posture from plugin:ghost/ts allowed inferrable types.
  '@typescript-eslint/no-inferrable-types': 'off',
};

// An Express app variable: `app`, or one ending in `App` such as `siteApp`.
const EXPRESS_APP_NAME = '/^(app|[a-zA-Z]+App)$/';
// The settings Express itself reads (expressjs.com app.set), plus `name`, which
// shared/express.js sets for logging.
const EXPRESS_OWN_SETTINGS =
  '/^(case sensitive routing|env|etag|jsonp callback name|json escape|json replacer|json spaces|query parser|strict routing|subdomain offset|trust proxy|views|view cache|view engine|x-powered-by|name)$/';
const EXPRESS_APP_STATE_MESSAGE =
  'Express passes app settings and app.locals to every view, so theme templates can read them. Do not store services or other state there: require frontend services directly, and reach server services through frontend/services/proxy.js.';

const migrationLoopRules = [
  'error',
  { selector: 'ForStatement', message: 'For statements can perform badly in migrations' },
  { selector: 'ForOfStatement', message: 'For statements can perform badly in migrations' },
  { selector: 'ForInStatement', message: 'For statements can perform badly in migrations' },
  { selector: 'WhileStatement', message: 'While statements can perform badly in migrations' },
  {
    selector: "CallExpression[callee.property.name='forEach']",
    message: 'Loop constructs like forEach can perform badly in migrations',
  },
  {
    selector: "CallExpression[callee.object.name='_'][callee.property.name='each']",
    message: 'Loop constructs like _.each can perform badly in migrations',
  },
  {
    selector:
      "CallExpression[callee.property.name=/join|innerJoin|leftJoin/] CallExpression[callee.property.name=/join|innerJoin|leftJoin/] CallExpression[callee.name='knex']",
    message: 'Use of multiple join statements in a single knex block',
  },
];

export default tseslint.config(
  {
    ignores: [
      'core/frontend/src/**/*.js',
      'core/frontend/public/**/*.js',
      'core/built/**',
      'test/coverage/**',
      'test/utils/fixtures/themes/casper/assets/**',
      'test/utils/fixtures/themes/source/assets/**',
      // Allow-back: member-attribution is shipped to readers, but is the
      // one src/ subtree we DO lint.
      '!core/frontend/src/member-attribution/**/*.js',
    ],
  },
  {
    files: ['**/*'],
    ...strictLinterOptions,
  },
  // ============================================================
  // Base: server / support / shared / frontend / root JS files
  // ============================================================
  {
    files: [
      'core/server/**/*.js',
      'core/support/**/*.js',
      'core/shared/**/*.js',
      'core/frontend/**/*.js',
      'core/*.js',
      'bin/**/*.js',
      'scripts/**/*.js',
      '*.js',
    ],
    ...js.configs.recommended,
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: globals.node,
    },
    plugins: {
      ghost: ghostPlugin,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...ghostBaseRules,
    },
  },
  // ============================================================
  // TypeScript files
  // ============================================================
  {
    files: ['bootstrap/**/*.ts', 'shared/**/*.ts', 'core/**/*.ts', '*.{ts,mts}'],
    extends: [...tseslint.configs.recommended],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: globals.node,
    },
    plugins: {
      ghost: ghostPlugin,
    },
    rules: {
      ...ghostBaseRules,
      'prefer-const': 'error',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          args: 'after-used',
          argsIgnorePattern: '^_',
          caughtErrors: 'none',
        },
      ],
      'no-undef': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-check': false,
          'ts-expect-error': 'allow-with-description',
          'ts-ignore': true,
          'ts-nocheck': true,
        },
      ],
      ...tsLegacyRelaxations,
    },
  },
  // ============================================================
  // TypeScript override block: must come AFTER tseslint extends to win.
  // ============================================================
  {
    files: ['bootstrap/**/*.ts', 'shared/**/*.ts', 'core/**/*.ts', '*.{ts,mts}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      ...tsLegacyRelaxations,
    },
  },
  // ============================================================
  // Express app state reaches theme templates
  // ============================================================
  // Express hands every view its app settings (as `settings`) and `app.locals`,
  // so anything stored there is readable from an uploaded theme. Keep app
  // settings to Express's own and reach services through the frontend proxy or
  // a direct require. See docs/codebase/runtime-architecture.md.
  // Comes before the migration and schema.ts blocks, whose own
  // no-restricted-syntax lists replace this one for those files.
  {
    files: ['core/**/*.{js,ts}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `CallExpression[callee.property.name="set"]:matches([callee.object.name=${EXPRESS_APP_NAME}], [callee.object.property.name="app"]):not([arguments.0.value=${EXPRESS_OWN_SETTINGS}])`,
          message: EXPRESS_APP_STATE_MESSAGE,
        },
        {
          selector: `AssignmentExpression[left.object.property.name="locals"]:matches([left.object.object.name=${EXPRESS_APP_NAME}], [left.object.object.property.name="app"])`,
          message: EXPRESS_APP_STATE_MESSAGE,
        },
        {
          selector: `AssignmentExpression[left.property.name="locals"]:matches([left.object.name=${EXPRESS_APP_NAME}], [left.object.property.name="app"])`,
          message: EXPRESS_APP_STATE_MESSAGE,
        },
        {
          selector: `CallExpression[callee.object.name="Object"][callee.property.name="assign"][arguments.0.property.name="locals"]:matches([arguments.0.object.name=${EXPRESS_APP_NAME}], [arguments.0.object.property.name="app"])`,
          message: EXPRESS_APP_STATE_MESSAGE,
        },
      ],
    },
  },
  // ============================================================
  // Migrations: ban loops + return-in-loop
  // ============================================================
  {
    files: ['core/server/data/migrations/versions/**'],
    plugins: { ghost: ghostPlugin },
    rules: {
      'no-restricted-syntax': migrationLoopRules,
      'ghost/no-return-in-loop/no-return-in-loop': 'error',
    },
  },
  // ============================================================
  // schema.ts: no created_by/updated_by columns
  // ============================================================
  {
    files: ['core/server/data/schema/schema.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Property[key.name="created_by"]',
          message:
            '`created_by` is not allowed - The action log should be used to record user actions.',
        },
        {
          selector: 'Property[key.name="updated_by"]',
          message:
            '`updated_by` is not allowed - The action log should be used to record user actions.',
        },
      ],
    },
  },
  // ============================================================
  // The metafields core knows neither custom fields nor the members resource
  // ============================================================
  {
    files: ['core/server/services/members-metafields/metafields/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // A sibling of the core folder, such as `../callers` or `../custom-fields/namespace`,
              // rather than a shared library further up.
              regex: '^\\.\\./(?!\\.\\./)',
              message:
                'The metafields core stores and reads fields for any resource and namespace owner. Custom fields and the members resource build on it, not the reverse.',
            },
          ],
        },
      ],
    },
  },
  // ============================================================
  // Browser-only admin-auth bridge scripts
  // ============================================================
  {
    files: ['core/frontend/src/admin-auth/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      'no-console': 'off',
    },
  },
  // ============================================================
  // member-attribution: the one frontend/src/ subtree shipped to readers
  // ============================================================
  {
    files: ['core/frontend/src/member-attribution/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  // ============================================================
  // Test files
  // ============================================================
  {
    files: ['test/**/*.{js,ts}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: {
        ...globals.node,
        ...globals.mocha,
        beforeAll: 'readonly',
        afterAll: 'readonly',
        should: 'readonly',
        sinon: 'readonly',
      },
    },
    plugins: {
      ghost: ghostPlugin,
    },
    rules: {
      ...js.configs.recommended.rules,
      // Tests historically extended ghost/test (= base + test-rules).
      // Base rules come from correctnessRules (minus ghost-filenames); test-rules are the
      // workspace-specific extras after.
      ...correctnessRules,
      'ghost/filenames/match-regex': 'off',
      'no-unused-private-class-members': 'off',
      ...mochaRulesOffForGhost,
      'ghost/mocha/no-skipped-tests': 'error',
      camelcase: 'off',
      'no-prototype-builtins': 'off',
      'no-unused-vars': [
        'error',
        {
          varsIgnorePattern: '^should$',
          argsIgnorePattern: '^_',
          caughtErrors: 'none',
        },
      ],
      'no-useless-escape': 'off',
    },
  },
  {
    files: ['test/**/*.ts'],
    extends: [...tseslint.configs.recommended],
    rules: {
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-inferrable-types': 'off',
    },
  },
  // Final TS relaxation — applies to every .ts in this workspace and must
  // come after every tseslint extends to win.
  {
    files: ['**/*.ts'],
    extends: [...tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      ...tsLegacyRelaxations,
    },
  },
  // Test files override — must come AFTER the final relaxation so the
  // tseslint recommended defaults that extends pulls in don't re-enable
  // no-unused-vars (test files have intentional unused imports for types).
  {
    files: ['test/**/*.ts'],
    extends: [...tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
      ...tsLegacyRelaxations,
    },
  },
  // CLI scripts and build tools intentionally write to console — must come
  // after the base block so the no-console override wins.
  {
    files: ['bin/**/*.js', 'scripts/**/*.js'],
    rules: { 'no-console': 'off' },
  },
);
