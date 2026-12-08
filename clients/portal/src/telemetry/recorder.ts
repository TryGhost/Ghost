import { classifyFailure } from './failures';
import { allows, canReturn, handsOffTo, isEntry } from './journeys';
import type { Entry, HandoffOf, JourneyName, JourneyWith, Outcome, Step } from './journeys';

export type JourneyRecord = {
  traceId: string;
  spanId: string;
  time: number;
  attributes: Record<string, string | number>;
};

export type Emitter = {
  emit(record: JourneyRecord): void;
  flush(): void;
  close(): Promise<void>;
};

type OpenJourney = {
  name: JourneyName;
  traceId: string;
  spanId: string;
  entry: Entry;
  startedAt: number;
  couldBe: readonly JourneyName[];
  announced: boolean;
  submitted: boolean;
};

export const RETURN_PARAM = 'portal_journey';

const LONGEST_JOURNEY_MS = 7 * 24 * 60 * 60 * 1000;

export type Returning = {
  traceId: string;
  name: JourneyWith<'returned'>;
  entry: Entry;
  startedAt: number;
};

export function returning(value: string | null): Returning | undefined {
  const [, traceId, name, entry, startedAt] =
    /^([0-9a-f]{32})\.([a-z_]{1,32})\.([a-z_]{1,32})\.([0-9]{1,15})$/.exec(value ?? '') ?? [];
  if (!traceId || !name || !entry || !startedAt || !canReturn(name) || !isEntry(entry)) {
    return undefined;
  }
  return { traceId, name, entry, startedAt: Number(startedAt) };
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function sameOrigin(url: URL): boolean {
  return url.origin === window.location.origin;
}

export function createRecorder() {
  let emitter: Emitter | undefined;
  let open: OpenJourney | undefined;
  let arrival: Entry | undefined;
  let closed: Promise<void> = Promise.resolve();

  function report(step: Step, attributes: Record<string, string | number | undefined> = {}) {
    if (!emitter || !open || !allows(open.name, step)) {
      return;
    }
    const time = step === 'started' ? open.startedAt : Date.now();
    const duration = time - open.startedAt;
    const sent: Record<string, string | number> = {
      'portal.journey.name': open.name,
      'portal.journey.step': step,
      'portal.journey.entry': open.entry,
    };
    if (duration >= 0 && duration <= LONGEST_JOURNEY_MS) {
      sent['portal.journey.duration_ms'] = duration;
    }
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined) {
        sent[key] = value;
      }
    }
    try {
      emitter.emit({ traceId: open.traceId, spanId: open.spanId, time, attributes: sent });
      if (step === 'handed_off' || step === 'ended') {
        emitter.flush();
      }
    } catch {
      return;
    }
  }

  function begin(
    name: JourneyName,
    { entry, couldBe = [] }: { entry?: Entry | undefined; couldBe?: readonly JourneyName[] },
  ): OpenJourney {
    const arrivedBy = entry ?? arrival ?? 'portal';
    leave();
    const journey: OpenJourney = {
      name,
      traceId: randomHex(16),
      spanId: randomHex(8),
      entry: arrivedBy,
      startedAt: Date.now(),
      couldBe,
      announced: false,
      submitted: false,
    };
    open = journey;
    return journey;
  }

  function announce(journey: OpenJourney) {
    if (!journey.announced) {
      journey.announced = true;
      report('started');
    }
  }

  function leave() {
    arrival = undefined;
    if (open && !open.submitted) {
      announce(open);
      report('ended', { 'portal.journey.result': 'abandoned' });
    }
    open = undefined;
  }

  function end<J extends JourneyName>(name: J, outcome: Outcome<J>) {
    if (open?.name !== name) {
      return;
    }
    report('ended', {
      'portal.journey.result': outcome.result,
      ...('owner' in outcome
        ? { 'portal.journey.owner': outcome.owner, 'error.type': outcome.errorType }
        : {}),
    });
    open = undefined;
  }

  return {
    connect(to: Emitter | undefined): Promise<void> {
      const previous = emitter;
      open = undefined;
      arrival = undefined;
      if (to && !previous) {
        window.addEventListener('pagehide', leave);
      }
      if (!to && previous) {
        window.removeEventListener('pagehide', leave);
      }
      emitter = to;
      if (previous) {
        closed = closed.then(() => previous.close()).catch(() => undefined);
      }
      return closed;
    },

    arrivingBy(entry: Entry) {
      if (emitter) {
        arrival = entry;
      }
    },

    start(name: JourneyName, { couldBe = [] }: { couldBe?: readonly JourneyName[] } = {}) {
      if (!emitter || (open?.name === name && !open.submitted)) {
        return;
      }
      const journey = begin(name, { couldBe });
      if (couldBe.length === 0) {
        announce(journey);
      }
    },

    submit(name: JourneyName, entry?: Entry) {
      if (!emitter) {
        return;
      }
      if (open && !open.submitted && open.couldBe.includes(name)) {
        open.name = name;
      }
      const journey = open?.name === name && !open.submitted ? open : begin(name, { entry });
      announce(journey);
      journey.submitted = true;
      report('submitted');
    },

    handOff<J extends JourneyWith<'handed_off'>>(name: J, to: HandoffOf<J>) {
      if (open?.name === name && handsOffTo(name, to)) {
        report('handed_off', { 'portal.journey.handoff': to });
      }
    },

    resume({ traceId, name, entry, startedAt }: Returning) {
      if (!emitter) {
        return;
      }
      leave();
      open = {
        name,
        traceId,
        spanId: randomHex(8),
        entry,
        startedAt,
        couldBe: [],
        announced: true,
        submitted: true,
      };
      report('returned');
    },

    end,

    fail(name: JourneyName, error: unknown) {
      end(name, { result: 'failure', ...classifyFailure(error) });
    },

    leave,

    traceHeaders(url: string): { traceparent?: string; tracestate?: string } {
      try {
        if (!open || !sameOrigin(new URL(url, window.location.href))) {
          return {};
        }
        return {
          traceparent: `00-${open.traceId}-${open.spanId}-01`,
          tracestate: `ghost=${open.name}.${open.entry}.${open.startedAt}`,
        };
      } catch {
        return {};
      }
    },

    returnUrl(url: string): string {
      try {
        const target = new URL(url, window.location.href);
        if (!open || !sameOrigin(target)) {
          return url;
        }
        target.searchParams.set(
          RETURN_PARAM,
          `${open.traceId}.${open.name}.${open.entry}.${open.startedAt}`,
        );
        return target.href;
      } catch {
        return url;
      }
    },
  };
}

export type Recorder = ReturnType<typeof createRecorder>;
