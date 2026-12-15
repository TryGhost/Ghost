import { DbDate } from '#support/database';
import { z } from 'zod';
import { AUTOMATION_STEP_TERMINAL_STATUSES } from './automation-step-status';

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

export const recordedRunStepRowSchema = recordedRunStepBaseSchema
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
