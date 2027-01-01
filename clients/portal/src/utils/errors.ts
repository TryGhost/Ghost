import { t } from './i18n';

type HumanReadableErrorDetail = {
  property: string;
  message: string;
};

// The server's code and property pass through unchecked, so readers narrow them
type HumanReadableErrorOptions = {
  code?: unknown;
  property?: unknown;
  details?: unknown;
};

// Reads a property of a caught value or parsed JSON without assuming its shape, as
// property access does for any value except null and undefined
function readProperty(value: unknown, key: string): unknown {
  return (typeof value === 'object' && value !== null) || typeof value === 'function'
    ? Reflect.get(value, key)
    : undefined;
}

function isErrorDetail(detail: unknown): detail is HumanReadableErrorDetail {
  return (
    typeof readProperty(detail, 'property') === 'string' &&
    typeof readProperty(detail, 'message') === 'string'
  );
}

export class HumanReadableError extends Error {
  declare code: unknown;
  declare property: unknown;
  declare details: HumanReadableErrorDetail[] | null;

  constructor(message: string, { code, property, details }: HumanReadableErrorOptions = {}) {
    super(message);
    this.code = code ?? null;
    // Which part of the request the server refused, when it says (e.g. a custom field).
    this.property = property ?? null;
    // Every refusal, when the site refused more than one thing at once. The first of
    // them is this error's own message and property, so a reader that wants one still
    // has one.
    //
    // Kept only where a refusal says both what it refused and why, in words: what reads
    // these goes on to ask them for a translation and a part name, and neither survives
    // being handed something that is not text. A site answering in a shape this does not
    // know reads as one refusal rather than taking the page down.
    this.details = Array.isArray(details) ? details.filter(isErrorDetail) : null;
  }

  /**
   * Returns whether this response from the server is a human readable error and should be shown to the user.
   */
  static async fromApiResponse(res: Response) {
    // Bad request + Unprocessable + Too many requests
    if (res.status === 400 || res.status === 422 || res.status === 429) {
      try {
        return fromErrorsJSON(await res.json());
      } catch (e) {
        // Failed to decode: ignore
        return undefined;
      }
    }
    if (res.status === 404) {
      const contentType = (res.headers.get('content-type') || '').toLowerCase();

      if (!contentType.includes('application/json')) {
        return undefined;
      }

      try {
        return fromErrorsJSON(await res.json());
      } catch (e) {
        // Failed to decode: ignore
        return undefined;
      }
    }
    if (res.status === 500) {
      return new HumanReadableError('A server error occurred');
    }

    return undefined;
  }
}

function fromErrorsJSON(json: unknown) {
  const errors = readProperty(json, 'errors');
  const error: unknown = Array.isArray(errors) ? errors[0] : null;
  const message = readProperty(error, 'message');
  if (!message) {
    return undefined;
  }

  // Error() turns any message it is given into text
  return new HumanReadableError(String(message), {
    code: readProperty(error, 'code'),
    property: readProperty(error, 'property'),
    details: readProperty(error, 'details'),
  });
}

export const specialMessages: string[] = [];

/**
 * Attempt to return the best available message to the user, after translating it.
 * We detect special messages coming from the API for which we want to serve a specific translation.
 * Many "alreadyTranslatedDefaultMessages" are pretty vague, so we want to replace them with a more specific message
 * whenever one is available.
 */
export function chooseBestErrorMessage(
  error: unknown,
  alreadyTranslatedDefaultMessage?: string | null | undefined,
) {
  const translateMessage = (message: string, number: string | null = null) => {
    if (number) {
      return t(message, { number });
    } else {
      return t(message);
    }
  };

  const setupSpecialMessages = () => {
    // eslint-disable-next-line no-shadow
    const t = (message: string) => specialMessages.push(message);
    if (specialMessages.length === 0) {
      // This formatting is intentionally weird. It causes the i18n-parser to pick these strings up.
      // Do not redefine this t. It's a local function and needs to stay that way.
      t('No member exists with this e-mail address.');
      t('This site is invite-only, contact the owner for access.');
      t('Unable to initiate checkout session');
      t('This site is not accepting payments at the moment.');
      t('Too many attempts try again in {number} minutes.');
      t('Too many attempts try again in {number} hours.');
      t('Too many attempts try again in {number} days.');
      t('Too many different sign-in attempts, try again in {number} minutes');
      t('Too many different sign-in attempts, try again in {number} hours');
      t('Too many different sign-in attempts, try again in {number} days');
      t('Failed to send magic link email');
      t('This site only accepts paid members.');
      t('Signups from this email domain are currently restricted.');
      t('Too many sign-up attempts, try again later');
      t('Memberships from this email domain are currently restricted.');
      t('Invalid verification code');
      t('Unable to verify your request, please try again');
    }
  };

  const isSpecialMessage = (message: string) => {
    if (specialMessages.length === 0) {
      setupSpecialMessages();
    }
    if (specialMessages.includes(message)) {
      return true;
    }
    return false;
  };

  const prepareErrorMessage = (message: string | null | undefined = null) => {
    // Check for a number in message, if found, replace the number with {number} and return the number.
    // Assumes there's only one number in the message.
    if (!message) {
      return { preparedMessage: 'An error occurred', number: null };
    }
    const number = message.match(/\d+/);
    if (number) {
      message = message.replace(number[0], '{number}');
    }
    return { preparedMessage: message, number: number ? number[0] : null };
  };

  if (!error && !alreadyTranslatedDefaultMessage) {
    return t('An error occurred');
  }

  // A caller that expects an error, such as one reading it from a response, has a bug if none
  // arrived; throwing lets its own error handling take over
  if (error === null || error === undefined) {
    throw new TypeError('An error must be supplied with a default message');
  }

  if (readProperty(error, 'code') === 'OTC_CODE_ATTEMPTS_RATE_LIMITED') {
    return t('Too many attempts. Use the link in your email or request a new code.');
  }

  const message = readProperty(error, 'message');
  if (error instanceof HumanReadableError || message) {
    // A boxed string has the string methods the message is prepared with
    const text = message instanceof String ? message.valueOf() : message;
    if (typeof text !== 'string') {
      // A message is looked up as a translation key, so only text can be shown
      throw new TypeError('An error message must be a string');
    }
    const { preparedMessage, number } = prepareErrorMessage(text);
    if (isSpecialMessage(preparedMessage)) {
      return translateMessage(preparedMessage, number);
    } else {
      return alreadyTranslatedDefaultMessage || translateMessage(text);
    }
  } else {
    // use the default message if there's no error message
    // if we don't have a default message either, fall back to a generic message plus the actual error.
    return alreadyTranslatedDefaultMessage || t('An error occurred') + ': ' + error.toString();
  }
}
