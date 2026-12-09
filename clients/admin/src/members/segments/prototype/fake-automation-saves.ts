import type { AutomationRunHistory } from '@tryghost/admin-x-framework/api/automation-run-history';
import type {
  AutomationBrowseItem,
  AutomationDetail,
} from '@tryghost/admin-x-framework/api/automations';
import { getGhostPaths } from '@tryghost/admin-x-framework/helpers';
import { useSyncExternalStore } from 'react';

/**
 * Prototype only: Core can't store a segment trigger yet, so automations with one are kept in this
 * browser instead. Admin's requests for them are answered here, and every other automation still
 * goes to Core.
 */

const STORE_KEY = 'ghost-prototype:segment-automations';
const ENABLED_KEY = 'ghost-prototype:fake-segment-saves';
const RUNS_KEY = 'ghost-prototype:segment-automation-runs';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const readStore = (): AutomationDetail[] => {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORE_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as AutomationDetail[]) : [];
  } catch {
    return [];
  }
};

let store = readStore();

type RunsByAutomation = Record<string, AutomationRunHistory[]>;
const readRuns = (): RunsByAutomation => {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RUNS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as RunsByAutomation) : {};
  } catch {
    return {};
  }
};
let runs = readRuns();
const writeRuns = (next: RunsByAutomation) => {
  runs = next;
  window.localStorage.setItem(RUNS_KEY, JSON.stringify(next));
};
let enabled = window.localStorage.getItem(ENABLED_KEY) !== 'off';

const writeStore = (next: AutomationDetail[]) => {
  store = next;
  window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
  notify();
};

export const setFakeSegmentSaves = (on: boolean) => {
  enabled = on;
  window.localStorage.setItem(ENABLED_KEY, on ? 'on' : 'off');
  notify();
};

/** Deletes every automation kept in this browser, and their runs. */
export const clearFakeSegmentAutomations = () => {
  writeRuns({});
  writeStore([]);
};

export const useFakeSegmentSaves = () => useSyncExternalStore(subscribe, () => enabled);
export const useFakeSegmentAutomationCount = () =>
  useSyncExternalStore(subscribe, () => store.length);

/** Whether an automation is one kept in this browser, while the fake is on. */
export const useIsFakeSegmentAutomation = (id: string | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => enabled && id !== undefined && store.some((automation) => automation.id === id),
  );

// --- Requests ---

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const hex = (length: number) =>
  Array.from({ length }, () => Math.floor(Math.random() * 16).toString(16)).join('');

// Shaped like Core's ids, so routes and schemas take it.
const newId = () => Math.floor(Date.now() / 1000).toString(16) + hex(16);

const isSegmentAutomation = (automation: { trigger_rules?: readonly { trigger_type: string }[] }) =>
  automation.trigger_rules?.some((rule) => rule.trigger_type === 'segment_entered') ?? false;

const toBrowseItem = ({ id, name, description, slug, status }: AutomationDetail) => {
  const own = runs[id] ?? [];
  return {
    id,
    name,
    description,
    slug: slug ?? null,
    status,
    stats: {
      last_run_created_at: own.reduce<string | null>(
        (latest, run) => (latest === null || run.created_at > latest ? run.created_at : latest),
        null,
      ),
      total_run_count: own.length,
      in_progress_run_count: own.filter((run) => run.status === 'in_progress').length,
    },
  } satisfies AutomationBrowseItem;
};

// --- Demo automation, with runs to show ---

const DEMO_DESIGN = 'default-automated-email';
const lexical = (paragraphs: string[]) =>
  JSON.stringify({
    root: {
      children: paragraphs.map((text) => ({
        children: [
          {
            detail: 0,
            format: 0,
            mode: 'normal',
            style: '',
            text,
            type: 'extended-text',
            version: 1,
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'paragraph',
        version: 1,
      })),
      direction: 'ltr',
      format: '',
      indent: 0,
      type: 'root',
      version: 1,
    },
  });

const DEMO_MEMBERS = [
  ['Maya Okafor', 'maya@example.com'],
  ['Liam Chen', 'liam@example.com'],
  ['Sofia Rossi', 'sofia@example.com'],
  ['Noah Patel', 'noah@example.com'],
  ['Amara Diallo', 'amara@example.com'],
  ['Elias Novak', 'elias@example.com'],
  ['Hana Sato', 'hana@example.com'],
  ['Mateo García', 'mateo@example.com'],
  ['Freya Lindqvist', 'freya@example.com'],
  [null, 'reader42@example.com'],
  ['Kofi Mensah', 'kofi@example.com'],
  ['Ines Duarte', 'ines@example.com'],
] as const;

// Days ago each member entered the segment, and how their run went.
type DemoOutcome = 'completed' | 'waiting' | 'left segment' | 'unsubscribed';
const DEMO_RUNS: [number, DemoOutcome][] = [
  [13, 'completed'],
  [12, 'completed'],
  [11, 'left segment'],
  [10, 'completed'],
  [9, 'completed'],
  [8, 'unsubscribed'],
  [6, 'completed'],
  [5, 'left segment'],
  [4, 'completed'],
  [2, 'waiting'],
  [1, 'waiting'],
  [0.2, 'waiting'],
];

const HOUR = 3_600_000;

/**
 * Adds an active automation triggered by the segment, with a dozen members' runs: finished, still
 * waiting, and stopped early by leaving the segment or unsubscribing. Returns its id.
 */
export function addDemoSegmentAutomation(segment: { id: string; name: string }): string {
  const id = newId();
  const welcome = {
    id: `${id}-welcome`,
    type: 'send_email' as const,
    data: {
      email_subject: `Welcome to ${segment.name}`,
      email_lexical: lexical([
        'Thanks for being one of our most engaged readers.',
        'As a thank you, you now get early access to every new issue.',
      ]),
      email_design_setting_id: DEMO_DESIGN,
    },
  };
  const wait = { id: `${id}-wait`, type: 'wait' as const, data: { wait_hours: 72 } };
  const perks = {
    id: `${id}-perks`,
    type: 'send_email' as const,
    data: {
      email_subject: 'Your perks are ready',
      email_lexical: lexical([
        'Here’s everything that comes with being part of the group.',
        'Reply to this email any time, it comes straight to us.',
      ]),
      email_design_setting_id: DEMO_DESIGN,
    },
  };
  const now = Date.now();
  const at = (time: number) => new Date(time).toISOString();
  const created = at(now - 14 * 24 * HOUR);
  const automation = {
    id,
    name: `${segment.name} welcome`,
    description: '',
    slug: null,
    status: 'active',
    created_at: created,
    updated_at: created,
    trigger_rules: [
      {
        trigger_type: 'segment_entered',
        segment_id: segment.id,
        scope: null,
        product_id: null,
        direction: null,
      },
    ],
    actions: [welcome, wait, perks],
    edges: [
      { source_action_id: welcome.id, target_action_id: wait.id },
      { source_action_id: wait.id, target_action_id: perks.id },
    ],
  } satisfies AutomationDetail;

  type Step = AutomationRunHistory['steps'][number];
  const historyFor = (index: number, daysAgo: number, outcome: DemoOutcome) => {
    const [name, email] = DEMO_MEMBERS[index];
    const runId = `${id}-run-${index}`;
    const entered = now - daysAgo * 24 * HOUR;
    const step = (
      key: string,
      action: Step['action'],
      status: Step['status'],
      ready: number,
      finished: number | null,
    ): Step => {
      const sent = action.type === 'send_email' && status === 'finished';
      return {
        id: `${runId}-${key}`,
        automation_action_revision_id: `${action.id}-revision`,
        created_at: at(ready),
        updated_at: at(finished ?? ready),
        ready_at: at(ready),
        started_at: status === 'pending' ? null : at(ready),
        finished_at: finished === null ? null : at(finished),
        email_sent_at: sent ? at(ready + 60_000) : null,
        email_delivered_at: sent ? at(ready + 2 * 60_000) : null,
        status,
        action,
      };
    };
    // History actions carry only what was sent.
    const sentWelcome = {
      id: welcome.id,
      type: 'send_email' as const,
      data: {
        email_subject: welcome.data.email_subject,
        email_lexical: welcome.data.email_lexical,
      },
    };
    const sentPerks = {
      id: perks.id,
      type: 'send_email' as const,
      data: { email_subject: perks.data.email_subject, email_lexical: perks.data.email_lexical },
    };
    const waitEnds = entered + 72 * HOUR;
    const steps: Step[] = [step('welcome', sentWelcome, 'finished', entered, entered + 60_000)];
    let status: AutomationRunHistory['status'] = 'completed';
    if (outcome === 'completed') {
      steps.push(step('wait', wait, 'finished', entered + 60_000, waitEnds));
      steps.push(step('perks', sentPerks, 'finished', waitEnds, waitEnds + 60_000));
    } else if (outcome === 'waiting') {
      status = 'in_progress';
      steps.push(step('wait', wait, 'pending', waitEnds, null));
    } else {
      status = 'exited_early';
      const stoppedAt = entered + 30 * HOUR;
      steps.push(
        step(
          'wait',
          wait,
          outcome === 'left segment' ? 'member left segment' : 'member unsubscribed',
          entered + 60_000,
          stoppedAt,
        ),
      );
    }
    return {
      id: runId,
      automation_id: id,
      created_at: at(entered),
      status,
      failed: false,
      member: { id: `${runId}-member`, name, email },
      steps,
    } satisfies AutomationRunHistory;
  };

  writeRuns({
    ...runs,
    [id]: DEMO_RUNS.map(([daysAgo, outcome], index) => historyFor(index, daysAgo, outcome)),
  });
  writeStore([...store, automation]);
  return id;
}

const DAY = 86_400_000;
const toDate = (iso: string) => iso.slice(0, 10);

/** Runs filtered as the run list asks: by search, or by date range and status. */
const filterRuns = (id: string, params: URLSearchParams) => {
  const search = params.get('search')?.toLowerCase();
  const status = params.get('status');
  const from = params.get('date_from');
  const to = params.get('date_to');
  return (runs[id] ?? [])
    .filter((run) => {
      if (search) {
        const { name, email } = run.member ?? { name: '', email: '' };
        return `${name ?? ''} ${email}`.toLowerCase().includes(search);
      }
      const date = toDate(run.created_at);
      return (!status || run.status === status) && (!from || date >= from) && (!to || date <= to);
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
};

/** Its runs and stats, from the runs kept with it. */
const answerSubPath = (
  id: string,
  subPath: string,
  params: URLSearchParams,
): Response | undefined => {
  if (subPath === 'performance-stats/') {
    const inRange = filterRuns(id, params);
    const today = toDate(new Date().toISOString());
    const earliest = (runs[id] ?? []).reduce(
      (min, run) => (toDate(run.created_at) < min ? toDate(run.created_at) : min),
      today,
    );
    const from = params.get('date_from') ?? earliest;
    const to = params.get('date_to') ?? today;
    const entries = [];
    for (let day = Date.parse(from); day <= Date.parse(to); day += DAY) {
      const date = toDate(new Date(day).toISOString());
      entries.push({
        date,
        count: inRange.filter((run) => toDate(run.created_at) === date).length,
      });
    }
    const counted = (status: AutomationRunHistory['status']) =>
      inRange.filter((run) => run.status === status).length;
    return json({
      automation_performance_stats: [
        {
          automation_id: id,
          total_run_count: inRange.length,
          in_progress_run_count: counted('in_progress'),
          completed_run_count: counted('completed'),
          exited_early_run_count: counted('exited_early'),
          entries: entries.length > 0 ? entries : [{ date: today, count: 0 }],
          entry_window: {
            date_from: from,
            date_to: to,
            bucket: 'day',
            timezone: params.get('timezone') ?? 'Etc/UTC',
          },
        },
      ],
    });
  }
  if (subPath === 'runs/') {
    return json({
      automation_runs: filterRuns(id, params)
        .slice(0, 50)
        .map((run) => ({
          id: run.id,
          created_at: run.created_at,
          status: run.status,
          failed: run.failed,
          member: run.member,
        })),
      meta: { pagination: { limit: 50, next_cursor: null } },
    });
  }
  const runMatch = /^runs\/([^/]+)\/$/.exec(subPath);
  if (runMatch) {
    const history = (runs[id] ?? []).find((run) => run.id === runMatch[1]);
    return history
      ? json({ automation_run_history: [history] })
      : json({ errors: [{ message: 'Not found' }] }, 404);
  }
  if (subPath === 'links/') {
    return json({ automation_action_links: [] });
  }
  if (subPath === 'email_test') {
    return json({}, 200);
  }
  return undefined;
};

const readBody = async (input: RequestInfo | URL, init?: RequestInit): Promise<unknown> => {
  try {
    if (typeof init?.body === 'string') {
      return JSON.parse(init.body);
    }
    if (input instanceof Request) {
      return await input.clone().json();
    }
  } catch {
    // Not JSON, so not ours.
  }
  return undefined;
};

type Payload = { automations?: Partial<AutomationDetail>[] };

async function answer(
  realFetch: typeof fetch,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  method: string,
  path: string,
  params: URLSearchParams,
): Promise<Response | undefined> {
  if (path === '/automations/') {
    if (method === 'GET') {
      // Core's list, with this browser's automations after it.
      const response = await realFetch(input, init);
      if (!response.ok || store.length === 0) {
        return response;
      }
      const data = (await response.json()) as {
        automations: AutomationBrowseItem[];
        meta?: { pagination?: { total?: number } };
      };
      const pagination = data.meta?.pagination;
      if (pagination?.total !== undefined) {
        pagination.total += store.length;
      }
      return json({ ...data, automations: [...data.automations, ...store.map(toBrowseItem)] });
    }
    if (method === 'POST') {
      const payload = ((await readBody(input, init)) ?? {}) as Payload;
      const draft = payload.automations?.[0];
      if (!draft || !isSegmentAutomation(draft)) {
        return undefined;
      }
      const now = new Date().toISOString();
      const created = {
        ...draft,
        id: newId(),
        created_at: now,
        updated_at: now,
      } as AutomationDetail;
      writeStore([...store, created]);
      return json({ automations: [created] }, 201);
    }
    return undefined;
  }

  const match = /^\/automations\/([^/]+)\/(.*)$/.exec(path);
  const saved = match && store.find((automation) => automation.id === match[1]);
  if (!match || !saved) {
    return undefined;
  }
  const [, id, subPath] = match;

  if (subPath === '') {
    if (method === 'GET') {
      return json({ automations: [saved] });
    }
    if (method === 'PUT') {
      const payload = ((await readBody(input, init)) ?? {}) as Payload;
      const edit = payload.automations?.[0] ?? {};
      const updated = {
        ...saved,
        ...edit,
        id,
        updated_at: new Date().toISOString(),
      } as AutomationDetail;
      writeStore(store.map((automation) => (automation.id === id ? updated : automation)));
      return json({ automations: [updated] });
    }
    return undefined;
  }
  if (subPath === 'email_preview') {
    const payload = ((await readBody(input, init)) ?? {}) as { subject?: string };
    const subject = payload.subject ?? '';
    return json({
      automation_email_previews: [
        {
          subject,
          html: '<p style="font-family: sans-serif; padding: 24px">Prototype: previews need Core to store the automation, which it can’t for segment triggers yet.</p>',
          plaintext: 'Prototype: previews need Core to store the automation.',
        },
      ],
    });
  }
  return answerSubPath(id, subPath, params) ?? json({ errors: [{ message: 'Not found' }] }, 404);
}

let installed = false;

/** Answers Admin's requests for segment automations from this browser. Safe to call again. */
export function installFakeSegmentSaves() {
  if (installed) {
    return;
  }
  installed = true;
  const { apiRoot } = getGhostPaths();
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (enabled) {
      const url = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      );
      if (url.pathname.startsWith(apiRoot)) {
        const method = (
          init?.method ?? (input instanceof Request ? input.method : 'GET')
        ).toUpperCase();
        const response = await answer(
          realFetch,
          input,
          init,
          method,
          url.pathname.slice(apiRoot.length),
          url.searchParams,
        );
        if (response) {
          return response;
        }
      }
    }
    return realFetch(input, init);
  };
}
