import type { Frame } from '@tryghost/api-framework';
import errors from '@tryghost/errors';
// @ts-expect-error This module lacks type definitions.
import labs from '../../../../../../shared/labs';
import {
  type AddAutomationData,
  addAutomationDataSchema,
  type EditAutomationData,
  editAutomationDataSchema,
  editAutomationStatusOnlySchema,
} from '../../../../../services/automations/automations-schemas';
import type { AutomationTriggerRuleDefinition } from '../../../../../services/automations/trigger-rules';
import { buildInvalidAutomationPayloadMessage } from '../../../../../services/automations/util/build-invalid-automation-payload-message';

const messages = {
  invalidAutomationCreationPayload: 'Invalid automation payload.',
  invalidAutomationEditPayload: 'Invalid automation edit payload.',
  invalidAutomationStatus: 'Automation status must be one of: active, inactive, archived.',
  invalidStatusOnlyEdit:
    'Status-only automation edits can only set status to inactive or archived.',
};

function parseAddAutomation(data: unknown): AddAutomationData {
  const result = addAutomationDataSchema.safeParse(data);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new errors.ValidationError({
      message: buildInvalidAutomationPayloadMessage(
        result.error.issues,
        messages.invalidAutomationCreationPayload,
      ),
      property: String(issue.path[0] ?? 'automations'),
    });
  }
  return result.data;
}

function parseEditAutomation(data: unknown): EditAutomationData {
  // We use two separate schemas to preserve field-level errors, which Zod loses
  // if we use its union types.
  const hasGraphField =
    typeof data === 'object' && data !== null && ('actions' in data || 'edges' in data);
  const schema = hasGraphField ? editAutomationDataSchema : editAutomationStatusOnlySchema;
  const result = schema.safeParse(data);

  if (!result.success) {
    if (result.error.issues.some((issue) => issue.path[0] === 'status')) {
      throw new errors.ValidationError({
        message: hasGraphField ? messages.invalidAutomationStatus : messages.invalidStatusOnlyEdit,
        property: 'status',
      });
    }

    throw new errors.ValidationError({
      message: buildInvalidAutomationPayloadMessage(
        result.error.issues,
        messages.invalidAutomationEditPayload,
      ),
    });
  }

  return result.data;
}

const triggerFlags: Partial<
  Record<AutomationTriggerRuleDefinition['trigger_type'], { flag: string; message: string }>
> = {
  label_added: {
    flag: 'automationsLeadMagnets',
    message: 'Label added triggers require automationsLeadMagnets to be enabled.',
  },
  segment_entered: {
    flag: 'automationsSegments',
    message: 'Segment entered triggers require automationsSegments to be enabled.',
  },
};

function validateTriggerFlags(data: Pick<EditAutomationData, 'trigger_rules'>) {
  for (const rule of data.trigger_rules ?? []) {
    const gate = triggerFlags[rule.trigger_type];
    if (gate && !labs.isSet(gate.flag)) {
      throw new errors.ValidationError({ message: gate.message, property: 'trigger_rules' });
    }
  }
}

export function add(_apiConfig: unknown, frame: Frame) {
  const automations = frame.data.automations;
  const data = parseAddAutomation(Array.isArray(automations) ? automations[0] : undefined);
  validateTriggerFlags(data);
  frame.data = data;
}

export function edit(_apiConfig: unknown, frame: Frame) {
  const automations = frame.data.automations;
  const data = parseEditAutomation(Array.isArray(automations) ? automations[0] : undefined);
  validateTriggerFlags(data);
  frame.data = data;
}
