import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { z } from 'zod';
import {
  INVENTORY_HEADER,
  assertUniqueStaticEventNames,
  compareLex,
  coreRoot,
  formatInventoryYaml,
  scanGhostCore,
  scanSourceText,
  updateInventoryFile,
} from '../utils/event-inventory-scanner';

const inventoryFilePath = path.join(coreRoot, 'legacy-event-inventory.yaml');

const positiveCount = z.number().int().positive();
const filePathKey = z.string().trim().min(1);

function nonEmptyEntry<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  return schema.strict().refine((value) => Object.keys(value).length > 0, {
    message: 'Entry must have at least one count',
  });
}

const domainEventsEntrySchema = nonEmptyEntry(
  z.object({
    imports: positiveCount.optional(),
    typeImports: positiveCount.optional(),
    dispatch: positiveCount.optional(),
    dispatchRaw: positiveCount.optional(),
    subscribe: positiveCount.optional(),
  }),
);

const commonEventsEntrySchema = nonEmptyEntry(
  z.object({
    imports: positiveCount.optional(),
    typeImports: positiveCount.optional(),
    emit: positiveCount.optional(),
    on: positiveCount.optional(),
    once: positiveCount.optional(),
    addListener: positiveCount.optional(),
    removeListener: positiveCount.optional(),
    off: positiveCount.optional(),
    hasRegisteredListener: positiveCount.optional(),
  }),
);

const modelEventsEntrySchema = z
  .object({
    emitChange: positiveCount,
  })
  .strict();

const routingEventsEntrySchema = nonEmptyEntry(
  z.object({
    imports: positiveCount.optional(),
    typeImports: positiveCount.optional(),
    emit: positiveCount.optional(),
    on: positiveCount.optional(),
    once: positiveCount.optional(),
    addListener: positiveCount.optional(),
    removeListener: positiveCount.optional(),
    off: positiveCount.optional(),
  }),
);

const eventBusAccessorEntrySchema = nonEmptyEntry(
  z.object({
    imports: positiveCount.optional(),
    getInstance: positiveCount.optional(),
  }),
);

const opaqueFieldEntrySchema = z
  .object({
    opaque: positiveCount,
  })
  .strict();

const inventorySchema = z
  .object({
    domainEvents: z.record(filePathKey, domainEventsEntrySchema).optional(),
    commonEvents: z.record(filePathKey, commonEventsEntrySchema).optional(),
    modelEvents: z.record(filePathKey, modelEventsEntrySchema).optional(),
    routingEvents: z.record(filePathKey, routingEventsEntrySchema).optional(),
    eventBusAccessors: z.record(filePathKey, eventBusAccessorEntrySchema),
    opaqueFields: z.record(filePathKey, opaqueFieldEntrySchema),
  })
  .strict();

function assertFileWithin(root: string, relativePosixPath: string): void {
  const resolved = path.resolve(root, relativePosixPath);
  const relative = path.relative(root, resolved);
  assert.ok(
    !path.isAbsolute(relativePosixPath) && !relative.startsWith('..') && relative !== '',
    `Inventory path must be inside ${root}: ${relativePosixPath}`,
  );
  assert.ok(statSync(resolved).isFile(), `Inventory entry does not exist: ${relativePosixPath}`);
}

// Scanning Core takes over a second, so it is done once, while the file loads, and not inside a
// test, where it would count against the test's timeout.
const scanned = scanGhostCore(coreRoot);

describe('legacy event inventory', function () {
  const raw = yaml.load(readFileSync(inventoryFilePath, 'utf8'));
  const inventory = inventorySchema.parse(raw);

  it('validates schema, non-empty legacy bus sections, sorted paths, and existing files', function () {
    const legacySections = [
      'domainEvents',
      'commonEvents',
      'modelEvents',
      'routingEvents',
    ] as const;
    for (const sectionName of legacySections) {
      const section = inventory[sectionName];
      if (section !== undefined) {
        assert.ok(
          Object.keys(section).length > 0,
          `Delete empty legacy bus section "${sectionName}" once its last site is ported`,
        );
      }
    }

    const allSections = [
      ['domainEvents', inventory.domainEvents],
      ['commonEvents', inventory.commonEvents],
      ['modelEvents', inventory.modelEvents],
      ['routingEvents', inventory.routingEvents],
      ['eventBusAccessors', inventory.eventBusAccessors],
      ['opaqueFields', inventory.opaqueFields],
    ] as const;

    for (const [sectionName, section] of allSections) {
      if (!section) {
        continue;
      }
      const keys = Object.keys(section);
      assert.deepEqual(
        keys,
        [...keys].sort(compareLex),
        `Paths in ${sectionName} must be sorted lexicographically`,
      );
      for (const relPosix of keys) {
        assertFileWithin(coreRoot, relPosix);
      }
    }
  });

  it('matches every DomainEvents site in ghost/core', function () {
    assert.deepEqual(
      scanned.domainEvents,
      inventory.domainEvents ?? {},
      'Update ghost/core/legacy-event-inventory.yaml only when removing ported DomainEvents sites; do not add new legacy sites',
    );
  });

  it('matches every common/events site in ghost/core', function () {
    assert.deepEqual(
      scanned.commonEvents,
      inventory.commonEvents ?? {},
      'Update ghost/core/legacy-event-inventory.yaml only when removing ported common/events sites; do not add new legacy sites',
    );
  });

  it('matches every model emitChange site in ghost/core', function () {
    assert.deepEqual(
      scanned.modelEvents,
      inventory.modelEvents ?? {},
      'Update ghost/core/legacy-event-inventory.yaml only when removing ported model emitChange sites; do not add new legacy sites',
    );
  });

  it('matches every routingEvents site in ghost/core', function () {
    assert.deepEqual(
      scanned.routingEvents,
      inventory.routingEvents ?? {},
      'Update ghost/core/legacy-event-inventory.yaml only when removing ported routingEvents sites; do not add new legacy sites',
    );
  });

  it('lists every shared/event-bus getInstance() accessor caller in ghost/core', function () {
    assert.deepEqual(
      scanned.eventBusAccessors,
      inventory.eventBusAccessors,
      'Every shared/event-bus getInstance() accessor caller outside boot.js and service roots must be recorded under eventBusAccessors',
    );
  });

  it('lists every opaque() field usage in ghost/core', function () {
    assert.deepEqual(
      scanned.opaqueFields,
      inventory.opaqueFields,
      'Every opaque() field usage on typed events must be recorded under opaqueFields',
    );
  });

  it('enforces unique static event names across all defineEvent() definitions in ghost/core', function () {
    assertUniqueStaticEventNames(scanned.definedEvents);
  });
});

describe('legacy event inventory scanner', function () {
  it('detects shared/event-bus getInstance() across import styles while ignoring boot init, service roots, and type imports', function () {
    const cjs = scanSourceText(
      'server/models/foo.js',
      `const eventBus = require('../../shared/event-bus');\neventBus.getInstance().emit(Ev, payload);\n`,
    );
    assert.deepEqual(cjs.eventBusAccessors, {
      'server/models/foo.js': { imports: 1, getInstance: 1 },
    });

    const esmNamed = scanSourceText(
      'server/api/endpoints/bar.ts',
      `import { getInstance as getEventBus } from '../../../shared/event-bus';\ngetEventBus().emit(Ev, payload);\n`,
    );
    assert.deepEqual(esmNamed.eventBusAccessors, {
      'server/api/endpoints/bar.ts': { imports: 1, getInstance: 1 },
    });

    const inlineReq = scanSourceText(
      'frontend/web/site.js',
      `function track() { require('../../shared/event-bus').getInstance().emit(Ev, payload); }\n`,
    );
    assert.deepEqual(inlineReq.eventBusAccessors, {
      'frontend/web/site.js': { imports: 1, getInstance: 1 },
    });

    const serviceRoot = scanSourceText(
      'server/services/comments/index.ts',
      `const eventBus = require('../../../shared/event-bus').getInstance();\n`,
    );
    assert.deepEqual(serviceRoot.eventBusAccessors, {});

    const serviceImpl = scanSourceText(
      'server/services/comments/comments-service.js',
      `const eventBus = require('../../../shared/event-bus').getInstance();\n`,
    );
    assert.deepEqual(serviceImpl.eventBusAccessors, {
      'server/services/comments/comments-service.js': { imports: 1, getInstance: 1 },
    });

    const nestedServiceIndex = scanSourceText(
      'server/services/comments/nested/index.ts',
      `import { getInstance } from '../../../../shared/event-bus';\ngetInstance().emit(Ev, payload);\n`,
    );
    assert.deepEqual(nestedServiceIndex.eventBusAccessors, {
      'server/services/comments/nested/index.ts': { imports: 1, getInstance: 1 },
    });

    const bootAndTypes = scanSourceText(
      'boot.js',
      `const eventBus = require('./shared/event-bus').init({ logger, afterCommit });\n`,
    );
    assert.deepEqual(bootAndTypes.eventBusAccessors, {});

    const typeOnly = scanSourceText(
      'server/services/foo/service.ts',
      `import type { EventBusInitOptions } from '../../../shared/event-bus';\n`,
    );
    assert.deepEqual(typeOnly.eventBusAccessors, {});
  });

  it('detects opaque() field usage from #support/events', function () {
    const namedAndAliased = scanSourceText(
      'shared/events/tier-created.ts',
      `import { defineEvent, opaque as opaqueField } from '#support/events';\n` +
        `import * as eventsSupport from '#support/events';\n` +
        `export const TierCreated = defineEvent({ name: 'tier.created', schema: z.object({ tier: opaqueField(), meta: eventsSupport.opaque() }) });\n`,
    );
    assert.deepEqual(namedAndAliased.opaqueFields, {
      'shared/events/tier-created.ts': { opaque: 2 },
    });
    assert.equal(namedAndAliased.definedEvents.length, 1);
    assert.equal(namedAndAliased.definedEvents[0]?.name, 'tier.created');
  });

  it('rejects duplicate event names and non-static defineEvent names while accepting distinct static names', function () {
    const a = scanSourceText(
      'shared/events/member-comment.ts',
      `import { defineEvent } from '#support/events';\nexport const MemberComment = defineEvent({ name: 'member.commented', schema: s });\n`,
    );
    const b = scanSourceText(
      'shared/events/other-comment.ts',
      `import { defineEvent } from '#support/events';\nexport const OtherComment = defineEvent({ name: 'member.commented', schema: s });\n`,
    );
    assert.throws(
      () => assertUniqueStaticEventNames([...a.definedEvents, ...b.definedEvents]),
      /Duplicate event name "member\.commented"/,
    );

    const dynamicName = scanSourceText(
      'shared/events/dynamic.ts',
      `import { defineEvent } from '#support/events';\nconst n = 'x';\nexport const Dyn = defineEvent({ name: n, schema: s });\n`,
    );
    assert.throws(
      () => assertUniqueStaticEventNames(dynamicName.definedEvents),
      /must pass a static non-empty string literal name/,
    );

    const c = scanSourceText(
      'shared/events/member-created.ts',
      `import { defineEvent } from '#support/events';\nexport const MemberCreated = defineEvent({ name: 'member.created', schema: s });\n`,
    );
    assert.doesNotThrow(() =>
      assertUniqueStaticEventNames([...a.definedEvents, ...c.definedEvents]),
    );
  });

  it('ignores comments, strings, knex join.on, express res.on, and jobsService.dispatch while tracking chained calls and aliases', function () {
    const result = scanSourceText(
      'server/services/example/service.ts',
      `
      // DomainEvents.dispatch(Fake.create());
      // events.on('fake', () => {});
      const s = "events.emit('fake'); DomainEvents.subscribe(X, fn);";
      join.on('a.id', 'b.id');
      res.on('finish', () => {});
      jobsService.dispatch(new Job());
      const events = require('../../lib/common/events');
      function register(eventEmitter = events) {
        eventEmitter.removeListener('post.published', fn).on('post.published', fn);
      }
      `,
    );
    assert.deepEqual(result.domainEvents, {});
    assert.deepEqual(result.commonEvents, {
      'server/services/example/service.ts': {
        imports: 1,
        on: 1,
        removeListener: 1,
      },
    });
  });

  it('extracts static transactional flags and rejects non-literal values', function () {
    const omitted = scanSourceText(
      'shared/events/plain.ts',
      `import { defineEvent } from '#support/events';\nexport const Plain = defineEvent({ name: 'plain.event', schema: s });\n`,
    );
    assert.equal(omitted.definedEvents[0]?.transactional, false);

    const explicitFalse = scanSourceText(
      'shared/events/explicit-false.ts',
      `import { defineEvent } from '#support/events';\nexport const ExplicitFalse = defineEvent({ name: 'explicit.false', transactional: false, schema: s });\n`,
    );
    assert.equal(explicitFalse.definedEvents[0]?.transactional, false);

    const explicitTrue = scanSourceText(
      'shared/events/explicit-true.ts',
      `import { defineEvent } from '#support/events';\nexport const ExplicitTrue = defineEvent({ name: 'explicit.true', transactional: true, schema: s });\n`,
    );
    assert.equal(explicitTrue.definedEvents[0]?.transactional, true);
    assert.doesNotThrow(() => assertUniqueStaticEventNames(explicitTrue.definedEvents));

    const dynamicFlag = scanSourceText(
      'shared/events/dynamic-tx.ts',
      `import { defineEvent } from '#support/events';\nconst tx = true;\nexport const DynTx = defineEvent({ name: 'dynamic.tx', transactional: tx, schema: s });\n`,
    );
    assert.equal(dynamicFlag.definedEvents[0]?.transactional, null);
    assert.throws(
      () => assertUniqueStaticEventNames(dynamicFlag.definedEvents),
      /must pass a static boolean literal for transactional/,
    );

    // A spread after an option can replace it, so the scanner cannot know the value.
    const spreadAfter = scanSourceText(
      'shared/events/spread-after.ts',
      `import { defineEvent } from '#support/events';\nexport const Spread = defineEvent({ name: 'sample.created', schema: s, ...options });\n`,
    );
    assert.equal(spreadAfter.definedEvents[0]?.name, null);
    assert.equal(spreadAfter.definedEvents[0]?.transactional, null);
    assert.throws(
      () => assertUniqueStaticEventNames(spreadAfter.definedEvents),
      /must pass a static non-empty string literal name/,
    );

    // A literal written after a spread is the value that counts.
    const spreadBefore = scanSourceText(
      'shared/events/spread-before.ts',
      `import { defineEvent } from '#support/events';\nexport const Spread = defineEvent({ ...options, name: 'sample.created', transactional: true, schema: s });\n`,
    );
    assert.equal(spreadBefore.definedEvents[0]?.name, 'sample.created');
    assert.equal(spreadBefore.definedEvents[0]?.transactional, true);
  });

  it('scans a TypeScript file once when build:tsc has written its JavaScript beside it', function () {
    const scratchDir = mkdtempSync(path.join(tmpdir(), 'ghost-inventory-build-'));
    try {
      const serviceDir = path.join(scratchDir, 'server/services/example');
      mkdirSync(serviceDir, { recursive: true });
      const source = `const events = require('../../lib/common/events');\nevents.on('site.changed', fn);\n`;
      writeFileSync(path.join(serviceDir, 'compiled.ts'), source);
      writeFileSync(path.join(serviceDir, 'compiled.js'), source);
      writeFileSync(path.join(serviceDir, 'legacy.js'), source);

      assert.deepEqual(scanGhostCore(scratchDir).commonEvents, {
        'server/services/example/compiled.ts': { imports: 1, on: 1 },
        'server/services/example/legacy.js': { imports: 1, on: 1 },
      });
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  });

  it('formats inventory YAML deterministically, omits empty legacy sections, and updates files in place', function () {
    const formatted = formatInventoryYaml(scanned);
    assert.ok(formatted.startsWith(INVENTORY_HEADER));
    assert.equal(formatted, readFileSync(inventoryFilePath, 'utf8'));

    const emptyScanFormatted = formatInventoryYaml({
      domainEvents: {},
      commonEvents: {},
      modelEvents: {},
      routingEvents: {},
      eventBusAccessors: {},
      opaqueFields: {},
      definedEvents: [],
    });
    const parsedEmpty = inventorySchema.parse(yaml.load(emptyScanFormatted));
    assert.deepEqual(parsedEmpty, {
      eventBusAccessors: {},
      opaqueFields: {},
    });

    const scratchDir = mkdtempSync(path.join(tmpdir(), 'ghost-inventory-'));
    try {
      const scanRoot = path.join(scratchDir, 'core');
      const sharedEventsDir = path.join(scanRoot, 'shared', 'events');
      const modelsDir = path.join(scanRoot, 'server', 'models');
      const outPath = path.join(scratchDir, 'legacy-event-inventory.yaml');
      mkdirSync(sharedEventsDir, { recursive: true });
      mkdirSync(modelsDir, { recursive: true });
      writeFileSync(
        path.join(sharedEventsDir, 'sample.ts'),
        `import { defineEvent, opaque } from '#support/events';\nexport const E = defineEvent({ name: 'sample.happened', schema: { item: opaque() } });\n`,
      );
      writeFileSync(path.join(modelsDir, 'sample.js'), `this.emitChange('sample.added');\n`);

      const written = updateInventoryFile(outPath, scanRoot);
      assert.equal(readFileSync(outPath, 'utf8'), written);
      const parsed = inventorySchema.parse(yaml.load(written));
      assert.deepEqual(parsed, {
        modelEvents: { 'server/models/sample.js': { emitChange: 1 } },
        eventBusAccessors: {},
        opaqueFields: { 'shared/events/sample.ts': { opaque: 1 } },
      });
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  });
});
