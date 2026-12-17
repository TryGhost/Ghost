import { DbDate } from '#support/database';
import { areTriggerRulesValid } from './util/are-trigger-rules-valid';
import errors from '@tryghost/errors';
import ObjectId from 'bson-objectid';
import { z } from 'zod';
import { AUTOMATION_STEP_TERMINAL_STATUSES } from './automation-step-status';
import { automationTriggerRuleInputSchema } from './trigger-rules';

const MAX_AUTOMATION_ACTIONS = 50;
const MAX_TRIGGER_RULES = 100;
const MAX_WAIT_HOURS = 720; // 30 days

const objectIdSchema = z.string().refine((value) => ObjectId.isValid(value));

const waitActionSchema = z.object({
  id: objectIdSchema,
  type: z.literal('wait'),
  data: z.object({
    wait_hours: z.number().int().positive().max(MAX_WAIT_HOURS),
  }),
});

const sendEmailActionSchema = z.object({
  id: objectIdSchema,
  type: z.literal('send_email'),
  data: z.object({
    email_subject: z.string(),
    email_lexical: z.string(),
    email_design_setting_id: z.string().min(1),
  }),
});

const edgeSchema = z.object({
  source_action_id: objectIdSchema,
  target_action_id: objectIdSchema,
});

const automationShape = {
  name: z.string().trim().min(1).max(191),
  description: z.string().trim().max(2000),
  status: z.enum(['active', 'inactive', 'archived']),
  actions: z
    .array(z.discriminatedUnion('type', [waitActionSchema, sendEmailActionSchema]))
    .max(MAX_AUTOMATION_ACTIONS),
  edges: z.array(edgeSchema),
};

export const editAutomationStatusOnlySchema = z.strictObject({
  // We disallow status-only activations because they could allow activations to
  // happen with an invalid graph (e.g,. an email without a subject). If we
  // change this, we should validate the graph on status-only activations as
  // well.
  status: z.enum(['inactive', 'archived']),
});

const triggerRulesSchema = z
  .array(automationTriggerRuleInputSchema)
  .min(1)
  .max(MAX_TRIGGER_RULES)
  .refine(areTriggerRulesValid, {
    error:
      'Trigger rules must use one trigger type and scope, with unique product IDs for specific paid tiers and exactly one rule otherwise.',
  });

export const addAutomationDataSchema = z.strictObject({
  ...automationShape,
  trigger_rules: triggerRulesSchema,
});

export const editAutomationDataSchema = z.object({
  ...automationShape,
  name: automationShape.name.optional(),
  description: automationShape.description.optional(),
  trigger_rules: triggerRulesSchema.optional(),
});

export type AddAutomationData = z.infer<typeof addAutomationDataSchema>;
export type EditAutomationData = Omit<
  z.infer<typeof editAutomationDataSchema>,
  'actions' | 'edges'
> &
  (Pick<AddAutomationData, 'actions' | 'edges'> | { actions?: never; edges?: never });

const recordedRunStepBaseSchema = z.object({
  id: z.string(),
  automation_action_revision_id: z.string(),
  created_at: DbDate,
  updated_at: DbDate,
  ready_at: DbDate,
  started_at: DbDate.nullable(),
  finished_at: DbDate.nullable(),
  email_sent_at: DbDate.nullable(),
  email_delivered_at: DbDate.nullable(),
  status: z.enum(['pending', ...AUTOMATION_STEP_TERMINAL_STATUSES]),
  action_id: z.string(),
});

const recordedRunStepRowSchema = recordedRunStepBaseSchema
  .extend({
    action_type: z.enum(['wait', 'send_email']),
    revision_id: z.string(),
    wait_hours: z.number().nullable(),
    email_subject: z.string().nullable(),
    email_lexical: z.string().nullable(),
  })
  .refine((step) => step.status === 'pending' || step.finished_at !== null, {
    message: 'Terminal automation steps must have a completion timestamp.',
  });

export const recordedRunStepSchema = z.discriminatedUnion('action_type', [
  recordedRunStepBaseSchema.extend({
    action_type: z.literal('wait'),
    wait_hours: z.number(),
  }),
  recordedRunStepBaseSchema.extend({
    action_type: z.literal('send_email'),
    email_subject: z.string(),
    email_lexical: z.string(),
  }),
]);

export const invalidRunHistoryError = () =>
  new errors.InternalServerError({ message: 'Invalid automation run history.' });

export const parseRecordedRunSteps = (rows: unknown): z.infer<typeof recordedRunStepSchema>[] => {
  const parsed = z.array(recordedRunStepRowSchema).safeParse(rows);
  if (!parsed.success) {
    throw invalidRunHistoryError();
  }
  return parsed.data.map((row) => {
    const step = recordedRunStepSchema.safeParse(row);
    if (step.success) {
      return step.data;
    }
    const field = step.error.issues[0]?.path[0];
    if (field === 'wait_hours' || field === 'email_subject' || field === 'email_lexical') {
      throw new errors.InternalServerError({
        message: `Automation action "${row.action_id}" of type "${row.action_type}" is missing required revision field "${field}".`,
      });
    }
    throw invalidRunHistoryError();
  });
};
