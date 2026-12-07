import type { Frame } from '@tryghost/api-framework';
import debugFactory from '@tryghost/debug';

const debug = debugFactory('api:endpoints:utils:serializers:input:webhooks');

type WebhooksFrame = Frame<{
  data: { webhooks: { integration_id?: string }[] };
  options: { context?: { integration?: { id?: string } } };
}>;

module.exports = {
  add(apiConfig: unknown, frame: WebhooksFrame) {
    debug('add');

    if (frame.options?.context?.integration?.id) {
      frame.data.webhooks[0].integration_id = frame.options.context.integration.id;
    }
  },
};
