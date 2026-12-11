import type { Frame } from '@tryghost/api-framework';
import _ from 'lodash';
import debugFactory from '@tryghost/debug';

const debug = debugFactory('api:endpoints:utils:serializers:output:mail');

type MailFrame = Frame<{
  data: {
    mail: Array<{
      options?: unknown;
      message: { transport?: unknown };
      status?: { message: unknown };
    }>;
  };
}>;

module.exports = {
  all(response: { message?: unknown }, apiConfig: unknown, frame: MailFrame) {
    debug('all');
    const toReturn = _.cloneDeep(frame.data);

    delete toReturn.mail[0].options;
    // Sendmail returns extra details we don't need and that don't convert to JSON
    delete toReturn.mail[0].message.transport;

    toReturn.mail[0].status = {
      message: response.message,
    };

    frame.response = toReturn;
  },
};
