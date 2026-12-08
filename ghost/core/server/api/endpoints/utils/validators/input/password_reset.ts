/**
 * Filename must match the docName specified in core/server/api/endpoints/authentication.ts
 */
/* oxlint-disable local-filenames/match-regex */
import type { Frame } from '@tryghost/api-framework';
import validator from '@tryghost/validator';
import debugFactory from '@tryghost/debug';
import tpl from '@tryghost/tpl';
import errors from '@tryghost/errors';

const debug = debugFactory('api:endpoints:utils:validators:input:passwordreset');

type ResetPasswordFrame = Frame<{
  data: { password_reset: Array<{ newPassword?: unknown; ne2Password?: unknown }> };
}>;

type GenerateResetTokenFrame = Frame<{
  data: { password_reset?: Array<{ email?: unknown } | undefined> };
}>;

const messages = {
  newPasswordsDoNotMatch: 'Your new passwords do not match',
  invalidEmailReceived: 'The server did not receive a valid email',
};

module.exports = {
  resetPassword(apiConfig: unknown, frame: ResetPasswordFrame) {
    debug('resetPassword');

    const data = frame.data.password_reset[0];

    if (data.newPassword !== data.ne2Password) {
      return Promise.reject(
        new errors.ValidationError({
          message: tpl(messages.newPasswordsDoNotMatch),
        }),
      );
    }
  },

  generateResetToken(apiConfig: unknown, frame: GenerateResetTokenFrame) {
    debug('generateResetToken');

    const email = frame.data.password_reset?.[0]?.email;

    if (typeof email !== 'string' || !validator.isEmail(email)) {
      throw new errors.BadRequestError({
        message: tpl(messages.invalidEmailReceived),
      });
    }
  },
};
