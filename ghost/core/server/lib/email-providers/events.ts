import type { EmailStream } from './provider';

export type ProviderEmailEventType =
  | 'delivered'
  | 'opened'
  | 'failed'
  | 'unsubscribed'
  | 'complained';

/** A delivery event, normalized; the email analytics processors consume this shape */
export type ProviderEmailEvent = {
  /** The provider's id for the event */
  readonly id: string;
  readonly type: ProviderEmailEventType;
  /** Set on `failed` events */
  readonly severity?: 'permanent' | 'temporary';
  readonly recipientEmail: string;
  /** The newsletter's email id, when the message carried one */
  readonly emailId?: string;
  /**
   * The message id the send returned, without angle brackets. Null when the provider reported
   * none; a newsletter event can still be matched by `emailId` and the recipient
   */
  readonly providerId: string | null;
  readonly timestamp: Date;
  readonly error: {
    readonly code: number;
    readonly message: string;
    readonly enhancedCode: string | null;
  } | null;
  /** The provider dropped the message because the address is on its suppression list */
  readonly suppressed: boolean;
};

export type FetchEventsOptions = {
  readonly stream: EmailStream;
  /** Events at or after this time */
  readonly begin: Date;
  /** Events at or before this time */
  readonly end: Date;
  readonly types: ReadonlyArray<ProviderEmailEventType>;
  /**
   * A soft limit: the source stops once it has handed over at least this many events, at the end
   * of a batch, and only after handing over one later than `begin`, so a fetch resumed from its
   * cursor always moves on
   */
  readonly maxEvents: number;
  /** Stops fetching at the next batch boundary */
  readonly signal?: AbortSignal;
  readonly batchHandler: (events: ProviderEmailEvent[]) => Promise<void>;
};

export type FetchEventsResult = {
  /**
   * Set when the source stopped before `end`, at `maxEvents` or on the signal. Fetching again from
   * here misses nothing that the stopped fetch didn't hand over
   */
  readonly safeCursor: Date | null;
  /** The signal stopped the fetch */
  readonly interrupted: boolean;
};

export type EmailEventSource = {
  /** Hands over events in batches. An unconfigured provider hands over none */
  fetchEvents(options: FetchEventsOptions): Promise<FetchEventsResult>;
};
