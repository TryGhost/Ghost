const path = require('path');
const fs = require('fs');

const ROOT = process.cwd();

function shellQuote(args) {
  // lint-staged parses arguments without a shell, so backslash-escaped dollar
  // signs become literal backslashes. Quote paths instead where possible.
  return args.map((arg) => (arg.includes("'") ? quoteWithApostrophe(arg) : `'${arg}'`)).join(' ');
}

// An apostrophe can't appear inside single quotes, so double-quote the path
// and escape what the shell would expand there. With a `!`, which history
// expansion reads even inside double quotes, close and reopen the single quotes.
function quoteWithApostrophe(arg) {
  if (arg.includes('!')) {
    return `'${arg.replaceAll("'", `'"'"'`)}'`;
  }
  return `"${arg.replace(/(["\\$`])/g, '\\$1')}"`;
}

function normalize(p) {
  return p.split(path.sep).join('/');
}

// Parse the `packages:` list from pnpm-workspace.yaml. We only need the simple
// glob shapes pnpm allows here (`clients/*`, `ghost`, `e2e`); anything fancier
// would warrant a real YAML parser.
function loadWorkspacePatterns() {
  const yaml = fs.readFileSync(path.join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
  const lines = yaml.split('\n');
  const start = lines.findIndex((line) => /^packages:\s*$/.test(line));
  if (start === -1) {
    return [];
  }
  const patterns = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s+-\s+/.test(line)) {
      const match = line.match(/^\s+-\s+['"]?([^'"\s]+)['"]?\s*$/);
      if (match) {
        patterns.push(match[1]);
      }
    } else if (line.trim() !== '' && !/^\s/.test(line)) {
      break;
    }
  }
  return patterns;
}

function expandPattern(pattern) {
  const segments = pattern.split('/');
  let candidates = [''];
  for (const segment of segments) {
    const next = [];
    for (const base of candidates) {
      const dir = base ? path.join(ROOT, base) : ROOT;
      if (segment === '*') {
        if (!fs.existsSync(dir)) {
          continue;
        }
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            next.push(base ? `${base}/${entry.name}` : entry.name);
          }
        }
      } else {
        const candidate = base ? `${base}/${segment}` : segment;
        if (fs.existsSync(path.join(ROOT, candidate))) {
          next.push(candidate);
        }
      }
    }
    candidates = next;
  }
  return candidates;
}

const WORKSPACE_PATTERNS = loadWorkspacePatterns();
// `!` patterns exclude a directory, such as a template, from the workspace.
const EXCLUDED = new Set(
  WORKSPACE_PATTERNS.filter((p) => p.startsWith('!')).map((p) => p.slice(1)),
);
const WORKSPACES = new Set(
  WORKSPACE_PATTERNS.filter((p) => !p.startsWith('!'))
    .flatMap(expandPattern)
    .filter((workspace) => !EXCLUDED.has(workspace)),
);

function findWorkspace(file) {
  let dir = path.dirname(path.resolve(file));
  while (dir.startsWith(ROOT) && dir !== ROOT) {
    const rel = normalize(path.relative(ROOT, dir));
    if (WORKSPACES.has(rel)) {
      return rel;
    }
    dir = path.dirname(dir);
  }
  return null;
}

function buildCommand(workspace, files) {
  const base = workspace ? path.join(ROOT, workspace) : ROOT;
  const relativeFiles = files.map((file) => normalize(path.relative(base, file)));
  const dirArg = workspace ? `--dir ${shellQuote([workspace])} ` : '';
  return `pnpm ${dirArg}exec eslint --cache -- ${shellQuote(relativeFiles)}`;
}

function buildOxfmtCommand(files) {
  const relativeFiles = files.map((file) => normalize(path.relative(ROOT, file)));
  // --no-error-on-unmatched-pattern: a staged set may consist entirely of
  // files the formatter config ignores, which is otherwise an error.
  return `node tools/scripts/format.ts --no-error-on-unmatched-pattern -- ${shellQuote(relativeFiles)}`;
}

function buildOxlintCommand(files) {
  const relativeFiles = files.map((file) => normalize(path.relative(ROOT, file)));
  return `pnpm lint:oxlint --no-error-on-unmatched-pattern -- ${shellQuote(relativeFiles)}`;
}

function buildBoundaryCommand(files) {
  const relativeFiles = files.map((file) => normalize(path.relative(ROOT, file)));
  // Not depcruise directly: the checker applies the known violations, so a
  // file in a legacy service can be committed without adding a new one. Run it
  // through pnpm, as CI does, so the scan reads TypeScript the same way.
  return `pnpm lint:boundaries -- ${shellQuote(relativeFiles)}`;
}

function buildMarkdownCommands(files) {
  const relativeFiles = files
    .map((file) => normalize(path.relative(ROOT, file)))
    .filter((file) => !file.startsWith('.changeset/'))
    .filter((file) => !file.split('/').some((part) => part === 'fixture' || part === 'fixtures'));

  if (relativeFiles.length === 0) {
    return [];
  }

  const quotedFiles = shellQuote(relativeFiles);
  return [
    `pnpm exec markdownlint-cli2 --config .markdownlint-cli2.jsonc ${quotedFiles}`,
    `pnpm exec remark --use remark-validate-links --frail --quiet --no-stdout ${quotedFiles}`,
  ];
}

module.exports = {
  '*.{js,ts,tsx,jsx,cjs}': (files) => {
    const groups = new Map();
    for (const file of files) {
      const workspace = findWorkspace(file);
      const key = workspace ?? '';
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(file);
    }
    return [
      buildOxfmtCommand(files),
      buildOxlintCommand(files),
      ...[...groups.entries()].map(([workspace, wsFiles]) =>
        buildCommand(workspace || null, wsFiles),
      ),
    ];
  },
  'ghost/core/{server,shared,frontend}/**/*.{js,ts}': (files) => buildBoundaryCommand(files),
  'ghost/{bootstrap,bin}/**/*.ts': (files) => buildBoundaryCommand(files),
  'ghost/shared/**/*.{js,ts}': (files) => buildBoundaryCommand(files),
  'framework/**/*.{js,ts}': (files) => buildBoundaryCommand(files),
  'contracts/*/{src,test}/**/*.ts': (files) => buildBoundaryCommand(files),
  'clients/{admin,shade,admin-x-framework,activitypub,portal,comments-ui,signup-form,sodo-search,announcement-bar,admin-toolbar}/src/**/*.{js,ts,tsx,jsx}':
    (files) => buildBoundaryCommand(files),
  '*.{mjs,mts,cts}': (files) => [buildOxfmtCommand(files), buildOxlintCommand(files)],
  '*.{json,jsonc,json5,yml,yaml,css,mdx}': (files) => buildOxfmtCommand(files),
  '**/*.md': (files) => [buildOxfmtCommand(files), ...buildMarkdownCommands(files)],
  '{**/AGENTS.md,tools/scripts/ci/check-agent-guidance.ts}': () => 'pnpm lint:agent-guidance',
  '{.agents/skills/**,.claude/skills/**,tools/scripts/ci/check-agent-skill-links.ts}': () =>
    'pnpm lint:agent-skills',
  '{framework/**,ghost/package.json,tools/scripts/ci/check-framework.ts}': () =>
    'pnpm lint:framework',
  '{package.json,pnpm-workspace.yaml,packages/**/package.json,packages/_template/**,tools/scripts/ci/check-internal-packages.ts,tools/gx/**,tools/scripts/lib/constants.ts}':
    () => 'pnpm lint:packages',
  // The same paths as the contract-standards filter in CI.
  '{contracts/**,package.json,pnpm-workspace.yaml,tools/scripts/lib/**,tools/scripts/ci/check-contracts.ts,tools/scripts/ci/check-versioning-ignore.ts,tools/scripts/test/check-contracts.test.ts}':
    () => 'pnpm lint:contracts',
};
