import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  assertUniqueStaticEventNames,
  scanGhostCore,
  scanSourceText,
} from '../utils/event-definition-scanner';

describe('event definition scanner', function () {
  it('finds defineEvent() calls on named, aliased, namespace and required bindings', function () {
    const found = scanSourceText(
      'shared/events/forms.ts',
      `import { defineEvent, defineEvent as define } from '#support/events';\n` +
        `import * as eventsSupport from '#support/events';\n` +
        `const required = require('#support/events');\n` +
        `export const A = defineEvent({ name: 'a.happened', schema: s });\n` +
        `export const B = define({ name: 'b.happened', schema: s });\n` +
        `export const C = eventsSupport.defineEvent({ name: 'c.happened', schema: s });\n` +
        `export const D = required.defineEvent({ name: 'd.happened', schema: s });\n` +
        `export const E = require('#support/events').defineEvent({ name: 'e.happened', schema: s });\n` +
        `// defineEvent({ name: 'commented.out', schema: s });\n` +
        `other.defineEvent({ name: 'not.ours', schema: s });\n`,
    );
    assert.deepEqual(
      found.map((def) => def.name),
      ['a.happened', 'b.happened', 'c.happened', 'd.happened', 'e.happened'],
    );
    assert.deepEqual(found[0], { name: 'a.happened', file: 'shared/events/forms.ts', line: 4 });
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
      () => assertUniqueStaticEventNames([...a, ...b]),
      /Duplicate event name "member\.commented"/,
    );

    const dynamicName = scanSourceText(
      'shared/events/dynamic.ts',
      `import { defineEvent } from '#support/events';\nconst n = 'x';\nexport const Dyn = defineEvent({ name: n, schema: s });\n`,
    );
    assert.throws(
      () => assertUniqueStaticEventNames(dynamicName),
      /must pass a static non-empty string literal name/,
    );

    const c = scanSourceText(
      'shared/events/member-created.ts',
      `import { defineEvent } from '#support/events';\nexport const MemberCreated = defineEvent({ name: 'member.created', schema: s });\n`,
    );
    assert.doesNotThrow(() => assertUniqueStaticEventNames([...a, ...c]));
  });

  it('reads the name that counts when a spread or a computed key could replace it', function () {
    // A spread after the name can replace it, so the scanner cannot know the value.
    const spreadAfter = scanSourceText(
      'shared/events/spread-after.ts',
      `import { defineEvent } from '#support/events';\nexport const Spread = defineEvent({ name: 'sample.created', schema: s, ...options });\n`,
    );
    assert.equal(spreadAfter[0]?.name, null);
    assert.throws(
      () => assertUniqueStaticEventNames(spreadAfter),
      /must pass a static non-empty string literal name/,
    );

    // A literal written after a spread is the value that counts.
    const spreadBefore = scanSourceText(
      'shared/events/spread-before.ts',
      `import { defineEvent } from '#support/events';\nexport const Spread = defineEvent({ ...options, name: 'sample.created', schema: s });\n`,
    );
    assert.equal(spreadBefore[0]?.name, 'sample.created');

    // A computed key can name any option, unless it is a string literal.
    const computed = scanSourceText(
      'shared/events/computed.ts',
      `import { defineEvent } from '#support/events';\nexport const Computed = defineEvent({ name: 'first.event', [key]: 'second.event', schema: s });\n`,
    );
    assert.equal(computed[0]?.name, null);

    const literalComputed = scanSourceText(
      'shared/events/literal-computed.ts',
      `import { defineEvent } from '#support/events';\nexport const Literal = defineEvent({ name: 'first.event', ['name']: 'second.event', schema: s });\n`,
    );
    assert.equal(literalComputed[0]?.name, 'second.event');
  });

  it('scans a TypeScript file once when build:tsc has written its JavaScript beside it', function () {
    const scratchDir = mkdtempSync(path.join(tmpdir(), 'ghost-event-definitions-'));
    try {
      const eventsDir = path.join(scratchDir, 'shared/events');
      mkdirSync(eventsDir, { recursive: true });
      const source = (name: string) =>
        `const { defineEvent } = require('#support/events');\nexports.E = defineEvent({ name: '${name}', schema: s });\n`;
      writeFileSync(path.join(eventsDir, 'compiled.ts'), source('compiled.happened'));
      writeFileSync(path.join(eventsDir, 'compiled.js'), source('compiled.happened'));
      writeFileSync(path.join(eventsDir, 'compiled.d.ts'), source('declared.happened'));
      writeFileSync(path.join(eventsDir, 'plain.js'), source('plain.happened'));

      assert.deepEqual(
        scanGhostCore(scratchDir).map(({ name, file }) => ({ name, file })),
        [
          { name: 'compiled.happened', file: 'shared/events/compiled.ts' },
          { name: 'plain.happened', file: 'shared/events/plain.js' },
        ],
      );
    } finally {
      rmSync(scratchDir, { recursive: true, force: true });
    }
  });
});
