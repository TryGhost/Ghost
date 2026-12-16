import errors from '@tryghost/errors';
import type { AutomationsRepository2 } from './automations-repository-2';
import type { AddAutomationData } from './automations-schemas';
import type { AutomationTriggerRuleDefinition } from './trigger-rules';

const messages = {
  duplicateAutomationActionIdentity: 'Automation action identifiers must be unique.',
  invalidAutomationEdgeEndpoint: 'Automation edges must reference actions in the submitted graph.',
  duplicateAutomationEdge: 'Automation edges must be unique.',
  invalidAutomationEdge: 'Automation edges cannot connect an action to itself.',
  invalidAutomationGraphShape:
    'Automation graph must be a single linear path without branches or cycles.',
  emptyActionsWhenActive: 'Active automations require at least one action.',
  emptyEmailSubjectWhenActive: 'Active automations require a subject line for every email.',
  emptyEmailBodyWhenActive: 'Active automations require a body for every email.',
  invalidEmailLexical: 'Email lexical must be a well-formed Lexical document.',
};

export async function validateAutomationData(
  data: Pick<AddAutomationData, 'status' | 'actions' | 'edges'>,
  validateLexical: (lexical: string) => Promise<boolean>,
) {
  if (data.status === 'active' && data.actions.length === 0) {
    throwValidationError(messages.emptyActionsWhenActive, 'actions');
  }
  validateGraph(data.actions, data.edges);
  await Promise.all(
    data.actions.map(async (action) => {
      if (action.type !== 'send_email') {
        return;
      }

      const lexical = action.data.email_lexical;
      if (!isEmptyLexical(lexical) && !(await validateLexical(lexical))) {
        throwValidationError(messages.invalidEmailLexical, 'actions');
      }
    }),
  );
  validateActiveEmailSteps(data.status, data.actions);
}

function validateActiveEmailSteps(
  status: AddAutomationData['status'],
  actions: AddAutomationData['actions'],
) {
  if (status !== 'active') {
    return;
  }

  for (const action of actions) {
    if (action.type !== 'send_email') {
      continue;
    }

    if (!action.data.email_subject.trim()) {
      throwValidationError(messages.emptyEmailSubjectWhenActive, 'actions');
    }

    if (isEmptyLexical(action.data.email_lexical)) {
      throwValidationError(messages.emptyEmailBodyWhenActive, 'actions');
    }
  }
}

function isEmptyLexical(lexical: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(lexical);
  } catch {
    return false;
  }

  if (!parsed || typeof parsed !== 'object' || !('root' in parsed)) {
    return false;
  }
  const { root } = parsed;
  if (!root || typeof root !== 'object' || !('children' in root) || !Array.isArray(root.children)) {
    return false;
  }

  const children: unknown[] = root.children;
  if (children.length === 0) {
    return true;
  }

  const [paragraph] = children;
  if (
    children.length !== 1 ||
    !paragraph ||
    typeof paragraph !== 'object' ||
    !('type' in paragraph) ||
    paragraph.type !== 'paragraph'
  ) {
    return false;
  }
  if (!('children' in paragraph) || !Array.isArray(paragraph.children)) {
    throwValidationError(messages.invalidEmailLexical, 'actions');
  }
  return paragraph.children.length === 0;
}

function validateGraph(actions: AddAutomationData['actions'], edges: AddAutomationData['edges']) {
  const actionIdentities = new Set<string>();

  for (const action of actions) {
    if (actionIdentities.has(action.id)) {
      throwValidationError(messages.duplicateAutomationActionIdentity, 'actions');
    }
    actionIdentities.add(action.id);
  }

  const edgeIdentities = new Set<string>();
  const outgoing = new Map<string, string>();
  const incoming = new Map<string, string>();

  for (const edge of edges) {
    if (
      !actionIdentities.has(edge.source_action_id) ||
      !actionIdentities.has(edge.target_action_id)
    ) {
      throwValidationError(messages.invalidAutomationEdgeEndpoint, 'edges');
    }

    if (edge.source_action_id === edge.target_action_id) {
      throwValidationError(messages.invalidAutomationEdge, 'edges');
    }

    const edgeIdentity = `${edge.source_action_id}->${edge.target_action_id}`;
    if (edgeIdentities.has(edgeIdentity)) {
      throwValidationError(messages.duplicateAutomationEdge, 'edges');
    }
    edgeIdentities.add(edgeIdentity);

    if (outgoing.has(edge.source_action_id) || incoming.has(edge.target_action_id)) {
      throwValidationError(messages.invalidAutomationGraphShape, 'edges');
    }

    outgoing.set(edge.source_action_id, edge.target_action_id);
    incoming.set(edge.target_action_id, edge.source_action_id);
  }

  validateLinearGraph(actionIdentities, outgoing, incoming);
}

function validateLinearGraph(
  actionIdentities: Set<string>,
  outgoing: Map<string, string>,
  incoming: Map<string, string>,
) {
  if (actionIdentities.size <= 1) {
    if (outgoing.size !== 0 || incoming.size !== 0) {
      throwValidationError(messages.invalidAutomationGraphShape, 'edges');
    }
    return;
  }

  if (outgoing.size !== actionIdentities.size - 1) {
    throwValidationError(messages.invalidAutomationGraphShape, 'edges');
  }

  const heads = [...actionIdentities].filter((identity) => !incoming.has(identity));
  const tails = [...actionIdentities].filter((identity) => !outgoing.has(identity));

  if (heads.length !== 1 || tails.length !== 1) {
    throwValidationError(messages.invalidAutomationGraphShape, 'edges');
  }

  const visited = new Set<string>();
  let cursor: string | undefined = heads[0];

  while (cursor) {
    if (visited.has(cursor)) {
      throwValidationError(messages.invalidAutomationGraphShape, 'edges');
    }

    visited.add(cursor);
    cursor = outgoing.get(cursor);
  }

  if (visited.size !== actionIdentities.size) {
    throwValidationError(messages.invalidAutomationGraphShape, 'edges');
  }
}

export async function validateTriggerReferences<Connection>(
  repository: Pick<AutomationsRepository2<Connection>, 'lockTriggerLabel'>,
  trx: Connection,
  rules: readonly AutomationTriggerRuleDefinition[],
): Promise<void> {
  for (const rule of rules) {
    switch (rule.trigger_type) {
      case 'free_signup':
      case 'paid_subscription_started':
      case 'paid_subscription_changed':
        break;
      case 'label_added':
        if ((await repository.lockTriggerLabel(trx, rule.label_id)) === null) {
          throwValidationError('Trigger label must exist.', 'trigger_rules');
        }
        break;
      default: {
        const _exhaustive: never = rule;
        throw new errors.InternalServerError({
          message: `Unexpected automation trigger rule: ${_exhaustive}`,
        });
      }
    }
  }
}

function throwValidationError(message: string, property: string): never {
  throw new errors.ValidationError({ message, property });
}
