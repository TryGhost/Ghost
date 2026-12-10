import { readFile, writeFile } from 'node:fs/promises';

// Reading locale codes straight from the JSON keeps `pnpm translate` build-free.
import LOCALE_DATA from './src/locale-data.json' with { type: 'json' };

// Each `translate:*` script extracts one namespace from its own sources.
const INPUTS = {
  ghost: [
    '../../ghost/core/{frontend,server,shared}/**/*.{js,jsx,ts}',
    '../../ghost/core/server/lib/email-rendering/partials/**/*.hbs',
    '../../ghost/core/server/services/email-service/email-templates/**/*.hbs',
    '../../ghost/core/server/services/comments/email-templates/**/*.hbs',
    '../../ghost/core/server/services/gifts/**/*.{ts,hbs}',
  ],
  portal: ['../../clients/portal/src/**/*.{js,jsx,ts,tsx}'],
  'signup-form': ['../../clients/signup-form/src/**/*.{ts,tsx}'],
  comments: ['../../clients/comments-ui/src/**/*.{ts,tsx}'],
  search: ['../../clients/sodo-search/src/**/*.{js,jsx,ts,tsx}'],
};

const namespace = process.env.NAMESPACE;

// Email templates call the `t` helper as `{{t 'Key'}}` or `(t 'Key')`. i18next-cli
// only parses JS/TS, so hand it each literal key as a `t('Key')` call.
const HANDLEBARS_T = /(?:{{|\()t\s+('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")/g;

// Invisible characters such as U+200C stay escaped in the locale files so they
// show up in review, as i18next-parser wrote them.
const INVISIBLE = /[\p{Z}\p{Cc}\p{Cf}]/gu;
const escapeInvisible = (chr) =>
  chr < '\x80'
    ? chr
    : Array.from(
        chr.split(''),
        (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`,
      ).join('');

// `(opts)`, `opts as T` and similar still pass the variable itself.
const WRAPPERS = new Set([
  'ParenthesisExpression',
  'TsAsExpression',
  'TsSatisfiesExpression',
  'TsNonNullExpression',
  'TsConstAssertion',
  'TsTypeAssertion',
]);

const ghostPlugin = {
  name: 'ghost',
  onLoad(code, filePath) {
    if (!filePath.endsWith('.hbs')) {
      return code;
    }
    return Array.from(code.matchAll(HANDLEBARS_T), ([, key]) => `t(${key});`).join('\n');
  },
  // `t(key, options)` and `t(key, default, options)` pass options from a variable
  // in a few places. Read them only when written inline, as i18next-parser did,
  // so a `count` there does not add plural keys that no translation uses.
  onVisitNode(node) {
    const callee = node.type === 'CallExpression' ? node.callee : undefined;
    const name = callee?.type === 'MemberExpression' ? callee.property.value : callee?.value;
    if (name !== 't') {
      return;
    }
    for (const arg of node.arguments.slice(1, 3)) {
      let expression = arg.expression;
      while (WRAPPERS.has(expression.type)) {
        expression = expression.expression;
      }
      if (expression.type === 'Identifier') {
        expression.value = '';
      }
    }
  },
  async afterSync(results, _config, { isDryRun }) {
    if (isDryRun) {
      return;
    }
    for (const { path, updated } of results) {
      if (updated) {
        const text = await readFile(path, 'utf8');
        await writeFile(path, text.replace(INVISIBLE, escapeInvisible));
      }
    }
  },
};

/** @type {import('i18next-cli').I18nextToolkitConfig} */
export default {
  locales: LOCALE_DATA.map((locale) => locale.code),
  extract: {
    input: INPUTS[namespace],
    // Declaration files hold no `t()` calls, and some fail i18next-cli's parser.
    ignore: ['../../ghost/core/frontend/public/*.min.js', '../../ghost/core/**/*.d.ts'],
    output: 'locales/{{language}}/{{namespace}}.json',
    defaultNS: namespace,
    ignoreNamespaces: Object.keys(INPUTS).filter((ns) => ns !== namespace),
    keySeparator: false,
    nsSeparator: false,
    indentation: 4,
    defaultValue: '',
  },
  plugins: [ghostPlugin],
};
