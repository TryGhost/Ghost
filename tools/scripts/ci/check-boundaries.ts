import path from 'node:path';
import {
  dependencyIdentity,
  knownViolationsFile,
  readDependencyBoundaries,
} from '../lib/dependency-boundaries.ts';

// With no arguments this scans everything. The commit hook passes the staged
// files after `--`, so the same known violations apply there as in CI.
const files = process.argv.slice(2).filter((argument) => argument !== '--');

try {
  const { graph, newViolations, stale, deferred, buildOutput, missingEntries, symlinks, cycles } =
    readDependencyBoundaries(path.resolve(import.meta.dirname, '../../..'), files);
  for (const violation of newViolations) {
    const { rule, from, to } = dependencyIdentity(violation);
    console.error(`error ${rule}: ${from} → ${to}`);
  }
  for (const name of new Set(newViolations.map(({ rule }) => rule.name))) {
    const advice = graph.summary.ruleSetUsed?.forbidden?.find(
      (rule) => rule.name === name,
    )?.comment;
    if (advice) {
      console.error(`  ${name}: ${advice}`);
    }
  }
  for (const { rule, from, to } of stale) {
    console.error(
      `error stale known violation: ${from} → ${to} [${rule}]. Remove it from ${knownViolationsFile}.`,
    );
  }
  for (const { file, source } of buildOutput) {
    console.error(
      `error committed build output: ${file} sits beside ${source}. Node loads the JavaScript file and this scan reads only the TypeScript. Remove one.`,
    );
  }
  for (const folder of missingEntries) {
    console.error(
      `error shared-module-entry: ${folder}/ has no index.ts file. A shared module exports its defineModule module from ${folder}/index.ts.`,
    );
  }
  for (const link of symlinks) {
    console.error(
      `error shared-module-symlink: ${link} is a symlink. The scan checks a linked file at its real path, outside ghost/shared/. Move the files into ghost/shared/ instead.`,
    );
  }
  for (const group of cycles) {
    console.error(
      group.length === 1
        ? `error shared-modules-no-runtime-cycles: ${group[0]} imports itself at runtime. Remove the import.`
        : `error shared-modules-no-runtime-cycles: ${group.join(', ')} import each other at runtime. Move what both sides need into one of them, or have one receive it from bootstrap.`,
    );
  }
  if (
    newViolations.length ||
    stale.length ||
    buildOutput.length ||
    missingEntries.length ||
    symlinks.length ||
    cycles.length
  ) {
    process.exitCode = 1;
  } else {
    console.log(
      `No new dependency violations (${graph.modules.length} modules, ${graph.summary.violations.length - deferred.length} known violations, ${deferred.length} in services with deferred enforcement).`,
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
