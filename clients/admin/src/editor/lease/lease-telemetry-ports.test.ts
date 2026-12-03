import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TITLE, type SaveCompletion } from '@/editor/engine/save-engine';
import type { EditorRecord } from '@/editor/session/projection';
import type { EditorSessionHandle } from '@/editor/session/use-editor-session';
import { LeaseTelemetry } from './lease-telemetry';
import { leaseTelemetryPorts } from './lease-telemetry-ports';

vi.mock('@sentry/react', () => ({
  addBreadcrumb: vi.fn(),
  captureMessage: vi.fn(),
  setContext: vi.fn(),
  setTags: vi.fn(),
}));

const BODY = JSON.stringify({
  root: {
    type: 'root',
    children: [{ type: 'paragraph', children: [{ type: 'text', text: 'Loaded body' }] }],
  },
});

type Session = Parameters<typeof leaseTelemetryPorts>[0];

function fakeSession(overrides: Partial<Session> = {}): Session {
  return {
    contentText: () => 'Typed title\n\nLoaded body',
    loadedRecord: { title: 'Loaded title', lexical: BODY } as EditorRecord,
    unsavedFor: () => null,
    getSaveSnapshot: (() => ({
      status: 'draft',
    })) as unknown as EditorSessionHandle['getSaveSnapshot'],
    saveField: () => Promise.resolve({ kind: 'dropped', reason: 'clean' } as SaveCompletion),
    ...overrides,
  };
}

const LENGTHS = {
  before: 'Typed title\n\nLoaded body'.length,
  after: 'Loaded title\n\nLoaded body'.length,
};

describe('leaseTelemetryPorts', () => {
  it('measures a discard against the loaded copy', () => {
    const { discardedLengths } = leaseTelemetryPorts(fakeSession(), new LeaseTelemetry(true));

    expect(discardedLengths()).toEqual(LENGTHS);
  });

  it('counts a loaded copy with the default title as having no title, as the writer sees it', () => {
    const session = fakeSession({
      contentText: () => 'Loaded body',
      loadedRecord: { title: DEFAULT_TITLE, lexical: BODY } as EditorRecord,
    });
    const { discardedLengths } = leaseTelemetryPorts(session, new LeaseTelemetry(true));

    expect(discardedLengths()).toEqual({ before: 11, after: 11 });
  });

  it('has no loaded copy to measure before the first load', () => {
    const { discardedLengths } = leaseTelemetryPorts(
      fakeSession({ loadedRecord: undefined }),
      new LeaseTelemetry(true),
    );

    expect(discardedLengths().after).toBeNull();
  });

  it('reads the document facts from the session when asked', () => {
    let unsaved: number | null = 1_500;
    const session = fakeSession({
      unsavedFor: () => unsaved,
      getSaveSnapshot: (() => ({
        status: 'published',
      })) as unknown as EditorSessionHandle['getSaveSnapshot'],
    });
    const { documentFacts } = leaseTelemetryPorts(session, new LeaseTelemetry(true));

    expect(documentFacts()).toEqual({ unsavedMs: 1_500, postStatus: 'published' });
    unsaved = null;
    expect(documentFacts()).toEqual({ unsavedMs: null, postStatus: 'published' });
  });

  it('hands each flush result to the telemetry under the number that flush started with', async () => {
    const telemetry = new LeaseTelemetry(true);
    const flushed = vi.spyOn(telemetry, 'flushed');
    const settle: ((completion: SaveCompletion) => void)[] = [];
    const session = fakeSession({
      saveField: () =>
        new Promise<SaveCompletion>((resolve) => {
          settle.push(resolve);
        }),
    });
    const { flush } = leaseTelemetryPorts(session, telemetry);

    flush();
    flush();
    const blocked = { kind: 'blocked' } as SaveCompletion;
    const dropped = { kind: 'dropped', reason: 'clean' } as SaveCompletion;
    settle[1](dropped);
    settle[0](blocked);
    await Promise.resolve();
    await Promise.resolve();

    expect(flushed.mock.calls).toEqual([
      [dropped, 2],
      [blocked, 1],
    ]);
  });

  it('ages a lost race’s discard by the session, falling back to the lease’s window', () => {
    const telemetry = new LeaseTelemetry(true);
    const discardingTyping = vi.spyOn(telemetry, 'discardingTyping');
    let unsaved: number | null = 1_200;
    const { onDiscardingTyping } = leaseTelemetryPorts(
      fakeSession({ unsavedFor: () => unsaved }),
      telemetry,
    );

    onDiscardingTyping('race_revert', 8_000);
    unsaved = null;
    onDiscardingTyping('race_revert', 8_000);

    expect(discardingTyping.mock.calls).toEqual([
      ['race_revert', 1_200, LENGTHS],
      ['race_revert', 8_000, LENGTHS],
    ]);
  });
});
