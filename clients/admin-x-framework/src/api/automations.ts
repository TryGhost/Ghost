import type { InfiniteData } from '@tanstack/react-query';
import ObjectId from 'bson-objectid';
import { useMemo } from 'react';
import { z } from 'zod';
import { apiUrl } from '../utils/api/fetch-api';
import {
  Meta,
  createInfiniteQuery,
  createMutation,
  createQuery,
  createQueryWithId,
} from '../utils/api/hooks';
import type { ReadonlyDeep } from 'type-fest';

export type AutomationStatus = 'active' | 'inactive' | 'archived';
export const MAX_AUTOMATION_ACTIONS = 50;
export const MAX_AUTOMATION_NAME_LENGTH = 191;

export type Automation = {
  id: string;
  name: string;
  description: string;
  /** @deprecated `slug` will be removed in the future. */
  slug?: null | string;
  status: AutomationStatus;
};

export type AutomationStats = {
  last_run_created_at: string | null;
  total_run_count: number;
  in_progress_run_count: number;
};

export type AutomationBrowseItem = Automation & {
  stats?: AutomationStats;
};

export type AutomationWaitAction = {
  id: string;
  type: 'wait';
  data: {
    wait_hours: number;
  };
};

export type AutomationEmailStats = {
  email_clicked_count: number;
  email_sent_count: number;
  email_opened_count: number;
  opened_rate: number | null;
  clicked_rate: number | null;
};

export type AutomationSendEmailAction = {
  id: string;
  type: 'send_email';
  data: {
    email_subject: string;
    email_lexical: string;
    email_design_setting_id: string;
  };
  stats?: AutomationEmailStats;
};

export type AutomationAction = AutomationWaitAction | AutomationSendEmailAction;

export type AutomationEdge = {
  source_action_id: string;
  target_action_id: string;
};

export type AutomationTriggerRule =
  | { trigger_type: 'free_signup'; scope: null; product_id: null; direction: null }
  | {
      trigger_type: 'paid_subscription_started';
      scope: 'any_paid_tier';
      product_id: null;
      direction: null;
    }
  | {
      trigger_type: 'paid_subscription_started';
      scope: 'specific_paid_tier';
      product_id: string;
      direction: null;
    }
  | {
      trigger_type: 'paid_subscription_changed';
      scope: 'any_paid_tier';
      product_id: null;
      direction: 'from';
    }
  | { trigger_type: 'paid_subscription_changed'; scope: 'free'; product_id: null; direction: 'to' }
  | {
      trigger_type: 'paid_subscription_changed';
      scope: 'specific_paid_tier';
      product_id: string;
      direction: 'from' | 'to';
    }
  | {
      trigger_type: 'label_added';
      label_id: string | null;
      scope: null;
      product_id: null;
      direction: null;
    }
  | {
      trigger_type: 'segment_entered';
      segment_id: string;
      scope: null;
      product_id: null;
      direction: null;
    };

export type AutomationTrigger = { trigger_rules: readonly AutomationTriggerRule[] };

export type AutomationDetail = Automation &
  AutomationTrigger & {
    created_at: string;
    updated_at: string;
    actions: AutomationAction[];
    edges: AutomationEdge[];
  };

export type EditAutomationPayload = AutomationTrigger & {
  id: string;
  name: string;
  description: string;
  status: AutomationStatus;
  actions: AutomationAction[];
  edges: AutomationEdge[];
};

type AutomationStatusPayload = Pick<EditAutomationPayload, 'id' | 'status'>;

export interface AutomationsResponseType {
  meta?: Meta;
  automations: AutomationBrowseItem[];
}

export interface AutomationDetailResponseType {
  automations: AutomationDetail[];
}

const AutomationReferenceSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  status: z.enum(['active', 'inactive', 'archived']),
});

export const AutomationReferencesResponseSchema = z.object({
  automations: z.array(AutomationReferenceSchema),
});

const AutomationTriggerReferenceSchema = z.object({
  trigger_type: z.string().min(1),
  label_id: z.string().min(1).nullish(),
});

export const AutomationTriggerReferencesResponseSchema = z.object({
  automations: z.array(
    AutomationReferenceSchema.extend({
      trigger_rules: z.array(AutomationTriggerReferenceSchema),
    }).refine(
      (automation) =>
        automation.status !== 'active' ||
        automation.trigger_rules.every(
          (rule) => rule.trigger_type !== 'label_added' || typeof rule.label_id === 'string',
        ),
      {
        message: 'Active label triggers require a label ID',
        path: ['trigger_rules'],
      },
    ),
  ),
});

export const AutomationEnrollmentsResponseSchema = z.object({
  automation_enrollments: z.array(z.object({ automation_id: z.string().min(1) })),
});

export type AutomationEmailPreview = {
  html: string;
  plaintext: string;
  subject: string;
};

export interface AutomationEmailPreviewResponseType {
  automation_email_previews: AutomationEmailPreview[];
}

export type AutomationActionLink = {
  url: string;
  clicked_count: number;
};

export type AutomationActionLinksResponseType = {
  automation_action_links: AutomationActionLink[];
};

const dataType = 'AutomationsResponseType';

export const useBrowseAutomations = createQuery<AutomationsResponseType>({
  dataType,
  path: '/automations/',
});

export const useReadAutomation = createQueryWithId<AutomationDetailResponseType>({
  dataType,
  path: (id) => `/automations/${id}/`,
});

export const AutomationPerformanceStatsSchema = z.object({
  automation_id: z.string(),
  total_run_count: z.number().int().nonnegative(),
  in_progress_run_count: z.number().int().nonnegative(),
  completed_run_count: z.number().int().nonnegative(),
  exited_early_run_count: z.number().int().nonnegative(),
  entries: z
    .array(
      z.object({
        date: z.union([z.iso.date(), z.iso.datetime()]),
        count: z.number().int().nonnegative(),
      }),
    )
    .min(1),
  entry_window: z.object({
    date_from: z.iso.date(),
    date_to: z.iso.date(),
    bucket: z.enum(['day', 'hour']),
    timezone: z.string().min(1),
  }),
});

const AutomationPerformanceStatsResponseSchema = z.object({
  automation_performance_stats: z.array(AutomationPerformanceStatsSchema).length(1),
});

export type AutomationPerformanceStats = z.infer<typeof AutomationPerformanceStatsSchema>;

export const useReadAutomationPerformanceStats = (
  id: string,
  options?: Parameters<
    ReturnType<typeof createQuery<z.infer<typeof AutomationPerformanceStatsResponseSchema>>>
  >[0],
  queryScope = '',
) => {
  const useQuery = createQuery<z.infer<typeof AutomationPerformanceStatsResponseSchema>>({
    dataType: `AutomationPerformanceStatsResponseType:${queryScope}`,
    path: `/automations/${id}/performance-stats/`,
    parseResponse: (data) =>
      AutomationPerformanceStatsResponseSchema.refine(
        (response) => response.automation_performance_stats[0].automation_id === id,
        { message: 'Performance statistics do not match the requested automation.' },
      )
        .refine(
          (response) => {
            const window = response.automation_performance_stats[0].entry_window;
            const params = options?.searchParams;
            const exclusiveEnd = params?.date_to
              ? new Date(Date.parse(params.date_to) + 86400000).toISOString().slice(0, 10)
              : undefined;
            return (
              (!params?.timezone || window.timezone === params.timezone) &&
              (!params?.date_from || window.date_from === params.date_from) &&
              (!exclusiveEnd || window.date_to === exclusiveEnd)
            );
          },
          { message: 'Performance statistics do not match the requested date range.' },
        )
        .parse(data),
  });
  return useQuery(options);
};

export const AutomationRunSchema = z.object({
  id: z.string().min(1),
  created_at: z.iso.datetime(),
  status: z.enum(['in_progress', 'completed', 'exited_early']),
  failed: z.boolean(),
  member: z
    .object({
      id: z.string().min(1),
      name: z.string().nullable(),
      email: z.string(),
    })
    .nullable(),
});

export const AutomationRunsResponseSchema = z.object({
  automation_runs: z
    .array(AutomationRunSchema)
    .max(50)
    .refine(
      (runs) => new Set(runs.map((run) => run.id)).size === runs.length,
      'Run IDs must be unique',
    ),
  meta: z.object({
    pagination: z
      .object({
        state: z.enum(['scanning', 'more', 'exhausted']).optional(),
        limit: z.number().int().positive(),
        next_cursor: z.string().min(1).nullable(),
      })
      .refine((pagination) => pagination.state !== 'scanning' || pagination.next_cursor !== null, {
        message: 'Scanning requires a continuation cursor',
      }),
  }),
});

export type AutomationRun = z.infer<typeof AutomationRunSchema>;
export type AutomationRunStatusFilter = AutomationRun['status'];
export type AutomationRunsResponseType = z.infer<typeof AutomationRunsResponseSchema>;

type AutomationRunsResult = { runs: AutomationRun[]; scanning: boolean };

export const useBrowseAutomationRuns = (
  id: string,
  queryScope: string,
  options: Parameters<
    ReturnType<typeof createInfiniteQuery<AutomationRunsResult, AutomationRunsResponseType>>
  >[0],
) => {
  const path = `/automations/${id}/runs/`;
  const url = apiUrl(path, options?.searchParams);
  const seenCursors = useMemo(() => new Set<string>(), [queryScope, url]);
  // A new list interaction fetches fresh data even if an earlier request is still pending.
  const useQuery = createInfiniteQuery<AutomationRunsResult, AutomationRunsResponseType>({
    dataType: `AutomationRunsResponseType:${queryScope}`,
    path,
    parseResponse: (data, params) => {
      const response = AutomationRunsResponseSchema.parse(data);
      // Refetch starts a new traversal; retrying a failed later page keeps its history.
      if (!params.cursor) {
        seenCursors.clear();
      } else {
        seenCursors.add(params.cursor);
      }
      const cursor = response.meta.pagination.next_cursor;
      if (cursor) {
        if (seenCursors.has(cursor)) {
          throw new Error('Automation run pagination repeated a cursor');
        }
        seenCursors.add(cursor);
      }
      return response;
    },
    returnData: (originalData) => {
      const { pages } = originalData as InfiniteData<AutomationRunsResponseType>;
      // Pages are live reads, not a snapshot; show a run once if a later page repeats it.
      const seen = new Set<string>();
      const runs = pages
        .flatMap((page) => page.automation_runs)
        .filter((run) => {
          if (seen.has(run.id)) {
            return false;
          }
          seen.add(run.id);
          return true;
        });
      return {
        runs,
        scanning: pages.at(-1)?.meta.pagination.state === 'scanning',
      };
    },
    defaultNextPageParams: (page, params) => {
      const cursor = page.meta.pagination.next_cursor;
      return cursor ? { ...params, cursor } : undefined;
    },
  });
  return useQuery(options);
};

const useBrowseAutomationActionLinksQuery = createQueryWithId<AutomationActionLinksResponseType>({
  dataType: 'AutomationActionLinksResponseType',
  path: (id) => `/automations/${id}/links/`,
});

export const useBrowseAutomationActionLinks = (
  automationId: string,
  actionId: string,
  options: Parameters<typeof useBrowseAutomationActionLinksQuery>[1] = {},
) => useBrowseAutomationActionLinksQuery(`${automationId}/actions/${actionId}`, options);

const serializeEditableAction = (action: AutomationAction): AutomationAction => {
  switch (action.type) {
    case 'wait':
      return action;
    case 'send_email':
      return { id: action.id, type: action.type, data: action.data };
    default: {
      const _exhaustive: never = action;
      throw new Error(`Unknown automation action type: ${_exhaustive}`);
    }
  }
};

const serializeEditableAutomation = ({
  name,
  description,
  trigger_rules: triggerRules,
  status,
  actions,
  edges,
}: Partial<Omit<EditAutomationPayload, 'id'>> & Pick<EditAutomationPayload, 'status'>) => ({
  automations: [
    {
      name,
      description,
      trigger_rules: triggerRules,
      status,
      actions: actions?.map(serializeEditableAction),
      edges,
    },
  ],
});

export const useAddAutomation = createMutation<
  AutomationDetailResponseType,
  Omit<EditAutomationPayload, 'id'>
>({
  method: 'POST',
  path: () => '/automations/',
  body: serializeEditableAutomation,
  invalidateQueries: { dataType },
});

export const useEditAutomation = createMutation<
  AutomationDetailResponseType,
  EditAutomationPayload
>({
  method: 'PUT',
  path: ({ id }) => `/automations/${id}/`,
  body: serializeEditableAutomation,
  invalidateQueries: { dataType },
});

export const useSetAutomationStatus = createMutation<
  AutomationDetailResponseType,
  AutomationStatusPayload
>({
  method: 'PUT',
  path: ({ id }) => `/automations/${id}/`,
  body: serializeEditableAutomation,
  invalidateQueries: { dataType },
});

export const usePreviewAutomationEmail = createMutation<
  AutomationEmailPreviewResponseType,
  { id: string; subject: string; lexical: string }
>({
  method: 'POST',
  path: ({ id }) => `/automations/${id}/email_preview`,
  body: ({ subject, lexical }) => ({ subject, lexical }),
});

export const useSendTestAutomationEmail = createMutation<
  unknown,
  { id: string; email: string; subject: string; lexical: string }
>({
  method: 'POST',
  path: ({ id }) => `/automations/${id}/email_test`,
  body: ({ email, subject, lexical }) => ({ email, subject, lexical }),
});

const generateActionId = (): string => ObjectId().toHexString();

export function buildAutomationCopy(source: AutomationDetail): Omit<EditAutomationPayload, 'id'> {
  const ids = new Map(source.actions.map(({ id }) => [id, generateActionId()]));
  const copyId = (id: string) => {
    const newId = ids.get(id);
    if (!newId) {
      throw new Error('Cannot duplicate an automation with a missing step');
    }
    return newId;
  };

  return {
    name: `Copy of ${source.name}`
      .slice(0, MAX_AUTOMATION_NAME_LENGTH)
      .replace(/[\uD800-\uDBFF]$/, ''),
    description: source.description,
    status: 'inactive',
    trigger_rules: source.trigger_rules,
    actions: source.actions.map((action) => ({
      ...serializeEditableAction(action),
      id: copyId(action.id),
    })),
    edges: source.edges.map((edge) => ({
      source_action_id: copyId(edge.source_action_id),
      target_action_id: copyId(edge.target_action_id),
    })),
  };
}

const DEFAULT_EMAIL_DESIGN_SETTING_SLUG = 'default-automated-email';

const EMPTY_EMAIL_LEXICAL = JSON.stringify({
  root: {
    children: [],
    direction: null,
    format: '',
    indent: 0,
    type: 'root',
    version: 1,
  },
});

const buildWaitAction = (): AutomationWaitAction => ({
  id: generateActionId(),
  type: 'wait',
  data: { wait_hours: 24 },
});

const buildSendEmailAction = (): AutomationSendEmailAction => ({
  id: generateActionId(),
  type: 'send_email',
  data: {
    email_subject: '',
    email_lexical: EMPTY_EMAIL_LEXICAL,
    email_design_setting_id: DEFAULT_EMAIL_DESIGN_SETTING_SLUG,
  },
});

// Anchor for where to splice a new action into the chain. `undefined` on either side means "no
// real action there" — i.e. inserting at the head (no previousActionId) or the tail (no
// nextActionId). When both are defined, we're inserting between two existing actions and the
// direct edge between them is replaced.
export type InsertActionAnchor = {
  previousActionId?: string;
  nextActionId?: string;
};

type SpliceActionArgs = ReadonlyDeep<{
  detail: AutomationDetail;
  action: AutomationAction;
  anchor: InsertActionAnchor;
}>;

type InsertActionArgs = ReadonlyDeep<{
  detail: AutomationDetail;
  anchor: InsertActionAnchor;
}>;

const assertActionExists = (detail: ReadonlyDeep<AutomationDetail>, id: string): void => {
  if (!detail.actions.some((action) => action.id === id)) {
    throw new Error(`spliceAction: anchor references unknown action id "${id}"`);
  }
};

const hasEdge = (
  detail: ReadonlyDeep<AutomationDetail>,
  sourceActionId: string,
  targetActionId: string,
): boolean =>
  detail.edges.some(
    (edge) => edge.source_action_id === sourceActionId && edge.target_action_id === targetActionId,
  );

const spliceAction = ({ detail, action, anchor }: SpliceActionArgs): AutomationDetail => {
  const { previousActionId, nextActionId } = anchor;
  if (previousActionId !== undefined) {
    assertActionExists(detail, previousActionId);
  }
  if (nextActionId !== undefined) {
    assertActionExists(detail, nextActionId);
  }
  if (previousActionId === undefined && nextActionId === undefined && detail.actions.length > 0) {
    throw new Error('spliceAction: anchor is required when inserting into a non-empty automation');
  }
  if (
    previousActionId !== undefined &&
    nextActionId !== undefined &&
    !hasEdge(detail, previousActionId, nextActionId)
  ) {
    throw new Error(
      `spliceAction: anchor edge "${previousActionId}" -> "${nextActionId}" does not exist`,
    );
  }
  if (
    previousActionId !== undefined &&
    nextActionId === undefined &&
    detail.edges.some((edge) => edge.source_action_id === previousActionId)
  ) {
    throw new Error(
      `spliceAction: anchor previousActionId "${previousActionId}" is not the tail action`,
    );
  }
  if (
    previousActionId === undefined &&
    nextActionId !== undefined &&
    detail.edges.some((edge) => edge.target_action_id === nextActionId)
  ) {
    throw new Error(`spliceAction: anchor nextActionId "${nextActionId}" is not the head action`);
  }
  const actions = [...detail.actions, action];
  const newEdges = detail.edges.filter(
    (edge) =>
      !(edge.source_action_id === previousActionId && edge.target_action_id === nextActionId),
  );
  if (previousActionId !== undefined) {
    newEdges.push({ source_action_id: previousActionId, target_action_id: action.id });
  }
  if (nextActionId !== undefined) {
    newEdges.push({ source_action_id: action.id, target_action_id: nextActionId });
  }
  return { ...detail, actions, edges: newEdges };
};

export const insertWaitAction = ({ detail, anchor }: InsertActionArgs): AutomationDetail =>
  spliceAction({ detail, action: buildWaitAction(), anchor });

export const insertSendEmailAction = ({ detail, anchor }: InsertActionArgs): AutomationDetail =>
  spliceAction({ detail, action: buildSendEmailAction(), anchor });

type RemoveActionArgs = ReadonlyDeep<{
  detail: AutomationDetail;
  actionId: string;
}>;

type UpdateWaitActionArgs = ReadonlyDeep<{
  detail: AutomationDetail;
  actionId: string;
  waitHours: number;
}>;

type UpdateSendEmailActionArgs = ReadonlyDeep<{
  detail: AutomationDetail;
  actionId: string;
  emailSubject: string;
  emailLexical: string;
}>;

export const updateWaitAction = ({
  detail,
  actionId,
  waitHours,
}: UpdateWaitActionArgs): AutomationDetail => {
  if (!Number.isSafeInteger(waitHours) || waitHours <= 0) {
    throw new Error(
      `updateWaitAction: waitHours must be a safe positive integer, received "${waitHours}"`,
    );
  }

  let hasUpdated = false;
  const actions = detail.actions.map((action) => {
    if (action.id === actionId) {
      if (action.type !== 'wait') {
        throw new Error(`updateWaitAction: action "${actionId}" is not a wait action`);
      }
      hasUpdated = true;
      return {
        ...action,
        data: {
          ...action.data,
          wait_hours: waitHours,
        },
      };
    }
    return action;
  });

  if (!hasUpdated) {
    throw new Error(`updateWaitAction: unknown action id "${actionId}"`);
  }

  return { ...detail, actions, edges: [...detail.edges] };
};

export const updateSendEmailAction = ({
  detail,
  actionId,
  emailSubject,
  emailLexical,
}: UpdateSendEmailActionArgs): AutomationDetail => {
  let hasUpdated = false;
  const actions = detail.actions.map((action) => {
    if (action.id === actionId) {
      if (action.type !== 'send_email') {
        throw new Error(`updateSendEmailAction: action "${actionId}" is not a send_email action`);
      }
      hasUpdated = true;
      return {
        ...action,
        data: {
          ...action.data,
          email_subject: emailSubject,
          email_lexical: emailLexical,
        },
      };
    }
    return action;
  });

  if (!hasUpdated) {
    throw new Error(`updateSendEmailAction: unknown action id "${actionId}"`);
  }

  return { ...detail, actions, edges: [...detail.edges] };
};

export const removeAction = ({ detail, actionId }: RemoveActionArgs): AutomationDetail => {
  const remainingActions = detail.actions.filter((action) => action.id !== actionId);

  const wasActionFound = remainingActions.length < detail.actions.length;
  if (!wasActionFound) {
    throw new Error(`removeAction: unknown action id "${actionId}"`);
  }

  const incoming = detail.edges.find((edge) => edge.target_action_id === actionId);
  const outgoing = detail.edges.find((edge) => edge.source_action_id === actionId);

  const remainingEdges = detail.edges.filter(
    (edge) => edge.source_action_id !== actionId && edge.target_action_id !== actionId,
  );
  if (incoming && outgoing) {
    remainingEdges.push({
      source_action_id: incoming.source_action_id,
      target_action_id: outgoing.target_action_id,
    });
  }

  return { ...detail, actions: remainingActions, edges: remainingEdges };
};
