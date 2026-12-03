import { DEFAULT_TITLE } from '@/editor/engine/save-engine';
import { contentToText } from '@/editor/session/content-text';
import type { EditorSessionHandle } from '@/editor/session/use-editor-session';
import type { DiscardedLengths, DocumentFacts, LeaseTelemetry } from './lease-telemetry';

type MeasuredSession = Pick<
  EditorSessionHandle,
  'contentText' | 'loadedRecord' | 'unsavedFor' | 'getSaveSnapshot' | 'saveField'
>;

/** What the lease and its telemetry read from the editor session, measured when a report needs it. */
export function leaseTelemetryPorts(session: MeasuredSession, telemetry: LeaseTelemetry) {
  // Measured against the copy the document was loaded at, whichever copy a discard reads.
  const discardedLengths = (): DiscardedLengths => ({
    before: session.contentText().length,
    after: session.loadedRecord
      ? contentToText(
          session.loadedRecord.title === DEFAULT_TITLE ? '' : session.loadedRecord.title,
          session.loadedRecord.lexical ?? null,
        ).length
      : null,
  });
  const documentFacts = (): DocumentFacts => ({
    unsavedMs: session.unsavedFor(),
    postStatus: session.getSaveSnapshot().status,
  });
  return {
    discardedLengths,
    documentFacts,
    /** A lost lease's draft save, numbered so its result reaches the loss that sent it. */
    flush: () => {
      const flushNumber = telemetry.flushStarted();
      void session.saveField().then((flushed) => telemetry.flushed(flushed, flushNumber));
    },
    // The session's age restarts at each save that lands; the lease's window does not.
    onDiscardingTyping: (event: 'race_revert', dirtyMs: number) =>
      telemetry.discardingTyping(event, session.unsavedFor() ?? dirtyMs, discardedLengths()),
  };
}
