import type { Frame } from '@tryghost/api-framework';
import validator from '@tryghost/validator';
import debugFactory from '@tryghost/debug';
import tpl from '@tryghost/tpl';
import errors from '@tryghost/errors';

const debug = debugFactory('api:endpoints:utils:validators:input:invitation');

type AcceptInvitationFrame = Frame<{
  data: { invitation: Array<{ token?: unknown; password?: unknown; name?: unknown }> };
}>;

type IsInvitationFrame = Frame<{ data: { email?: unknown } }>;

const messages = {
  noNameProvided: 'No name provided.',
  noPasswordProvided: 'No password provided.',
  noTokenProvided: 'No token provided.',
  invalidEmailReceived: 'The server did not receive a valid email',
};

module.exports = {
  acceptInvitation(apiConfig: unknown, frame: AcceptInvitationFrame) {
    debug('acceptInvitation');

    const data = frame.data.invitation[0];

    if (!data.token) {
      return Promise.reject(new errors.ValidationError({ message: tpl(messages.noTokenProvided) }));
    }

    if (!data.password) {
      return Promise.reject(
        new errors.ValidationError({ message: tpl(messages.noPasswordProvided) }),
      );
    }

    if (!data.name) {
      return Promise.reject(new errors.ValidationError({ message: tpl(messages.noNameProvided) }));
    }
  },

  isInvitation(apiConfig: unknown, frame: IsInvitationFrame) {
    debug('isInvitation');

    const email = frame.data.email;

    if (typeof email !== 'string' || !validator.isEmail(email)) {
      throw new errors.BadRequestError({
        message: tpl(messages.invalidEmailReceived),
      });
    }
  },
};
