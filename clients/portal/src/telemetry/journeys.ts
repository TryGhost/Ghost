export type Step = 'started' | 'submitted' | 'handed_off' | 'returned' | 'ended';
export type Result = 'success' | 'failure' | 'abandoned';
export type Owner = 'ghost' | 'buyer' | 'site' | 'network';
export type Handoff = 'stripe' | 'email';
export const entries = ['portal', 'theme_form', 'theme_button', 'link'] as const;
export type Entry = (typeof entries)[number];

type JourneyDefinition = {
  steps: readonly Step[];
  handoffs: readonly Handoff[];
  results: readonly Result[];
  owners: readonly Owner[];
};

export const journeys = {
  sign_up_free: {
    steps: ['started', 'submitted', 'handed_off', 'returned', 'ended'],
    handoffs: ['email'],
    results: ['success', 'failure', 'abandoned'],
    owners: ['ghost', 'buyer', 'site', 'network'],
  },
  sign_in: {
    steps: ['started', 'submitted', 'handed_off', 'returned', 'ended'],
    handoffs: ['email'],
    results: ['success', 'failure', 'abandoned'],
    owners: ['ghost', 'buyer', 'site', 'network'],
  },
  sign_up_paid: {
    steps: ['started', 'submitted', 'handed_off', 'returned', 'ended'],
    handoffs: ['stripe', 'email'],
    results: ['success', 'failure', 'abandoned'],
    owners: ['ghost', 'buyer', 'site', 'network'],
  },
  upgrade: {
    steps: ['started', 'submitted', 'handed_off', 'returned', 'ended'],
    handoffs: ['stripe'],
    results: ['success', 'failure', 'abandoned'],
    owners: ['ghost', 'buyer', 'site', 'network'],
  },
  change_tier: {
    steps: ['started', 'submitted', 'ended'],
    handoffs: [],
    results: ['success', 'failure', 'abandoned'],
    owners: ['ghost', 'buyer', 'site', 'network'],
  },
} as const satisfies Record<string, JourneyDefinition>;

export type JourneyName = keyof typeof journeys;

export type JourneyWith<S extends Step> = {
  [J in JourneyName]: S extends (typeof journeys)[J]['steps'][number] ? J : never;
}[JourneyName];

export type HandoffOf<J extends JourneyName> = (typeof journeys)[J]['handoffs'][number];
type ResultOf<J extends JourneyName> = (typeof journeys)[J]['results'][number];
type OwnerOf<J extends JourneyName> = (typeof journeys)[J]['owners'][number];

export type Outcome<J extends JourneyName> =
  | { result: Exclude<ResultOf<J>, 'failure'> }
  | { result: Extract<ResultOf<J>, 'failure'>; owner: OwnerOf<J>; errorType?: string | undefined };

export function allows(journey: JourneyName, step: Step): boolean {
  const steps: readonly Step[] = journeys[journey].steps;
  return steps.includes(step);
}

function isJourney(value: string): value is JourneyName {
  return Object.keys(journeys).includes(value);
}

export function canReturn(value: string): value is JourneyWith<'returned'> {
  return isJourney(value) && allows(value, 'returned');
}

export function isEntry(value: string): value is Entry {
  return entries.some((entry) => entry === value);
}

export function handsOffTo(journey: JourneyName, handoff: Handoff): boolean {
  const handoffs: readonly Handoff[] = journeys[journey].handoffs;
  return handoffs.includes(handoff);
}
