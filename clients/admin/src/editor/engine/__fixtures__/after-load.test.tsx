import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { koenigFileUploadTypes } from '@tryghost/admin-x-framework/hooks';
import { KoenigComposer, KoenigEditor } from '@tryghost/koenig-lexical';
import { OLD_SCHEMA_CORPUS } from '@/editor/engine/__fixtures__';
import { stripInferredFields, type LexicalDocument } from '@/editor/engine/lexical-compare';

interface EditorApi {
  editorInstance: {
    update(fn: () => void, options: { discrete: boolean }): void;
    getEditorState(): { toJSON(): LexicalDocument };
  };
}

const fileUploader = {
  useFileUpload: () => ({
    progress: 0,
    isLoading: false,
    errors: [],
    filesNumber: 0,
    upload: () => Promise.resolve(null),
  }),
  fileTypes: koenigFileUploadTypes,
};

const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

// Render the same hidden Koenig instance that supplies the change tracker's normalization baseline.
async function loadThroughKoenig(before: LexicalDocument): Promise<LexicalDocument> {
  let api: EditorApi | undefined;

  render(
    <KoenigComposer
      cardConfig={{}}
      fileUploader={fileUploader}
      initialEditorState={JSON.stringify(before)}
      isTKEnabled={true}
    >
      <KoenigEditor
        registerAPI={(registered: EditorApi) => {
          api = registered;
        }}
      />
    </KoenigComposer>,
  );

  await act(tick);
  if (!api) {
    throw new Error('Koenig did not register its API');
  }
  const { editorInstance } = api;
  await act(async () => {
    editorInstance.update(() => {}, { discrete: true });
    await tick();
  });

  return editorInstance.getEditorState().toJSON();
}

// Lexical 0.49 loads stored `text`, `heading` and `quote` nodes as its own
// classes instead of the replacements Koenig registers for them, so they keep
// their old types. Lexical 0.50 applies replacements on load again
// (facebook/lexical#9061); remove this then.
const LEXICAL_0_49_REPLACED_TYPES: Record<string, string> = {
  text: 'extended-text',
  heading: 'extended-heading',
  quote: 'extended-quote',
};

function withReplacedTypes(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withReplacedTypes);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, field]) => [
      key,
      key === 'type' && typeof field === 'string'
        ? (LEXICAL_0_49_REPLACED_TYPES[field] ?? field)
        : withReplacedTypes(field),
    ]),
  );
}

// `direction`, `textFormat` and `textStyle` are inferred by the reconciler and
// differ between jsdom, a real browser, and a headless parse; the comparator
// strips them, so this does too.
describe('old-schema corpus freshness', () => {
  afterEach(cleanup);

  it.each(OLD_SCHEMA_CORPUS)(
    '$name loads to its recorded after state',
    async ({ before, after }) => {
      const loaded = await loadThroughKoenig(before);

      expect(withReplacedTypes(stripInferredFields(loaded.root))).toEqual(
        stripInferredFields(after.root),
      );
    },
  );
});
