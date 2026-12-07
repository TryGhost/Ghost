import type { Frame } from '@tryghost/api-framework';
import { type Condition, narrow, parseCondition, refine } from '../../../../../lib/filters';

type MentionsFrame = Frame<{ options: { filter?: Condition } }>;

const notBridgy = parseCondition(`source:-~^'https://brid.gy/'`);

module.exports = {
  browse(_apiConfig: unknown, frame: MentionsFrame) {
    frame.options.filter = refine(frame.options.filter, narrow(notBridgy));
  },
};
