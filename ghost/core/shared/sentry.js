const { getSystemErrorName } = require('node:util');
const config = require('./config');
const SentryKnexTracingIntegration = require('./sentry-knex-tracing-integration');
const sentryConfig = config.get('sentry');
let _errors;

const MYSQL2_IN_STACK = /node_modules[\\/]mysql2[\\/]/;

/**
 * A mysql2 failure with no query, such as a dropped connection or a timeout,
 * named by its code. Ghost's handlers wrap these in generic 500s, so without
 * this each route's wrapper becomes its own Sentry issue with no cause.
 *
 * mysql2 marks every connection failure `fatal`, including socket errors such
 * as ECONNREFUSED that it forwards with only node:net frames in their stack.
 * The error handler wraps those as UNEXPECTED_ERROR, so their code comes back
 * from what the wrapper keeps: the first error of a refusal to every address
 * of a host (an AggregateError), or else the system errno. Node names a failed
 * DNS lookup ENOTFOUND, but its errno is libuv's EAI_NONAME or EAI_NODATA.
 *
 * @param {unknown} exception
 * @returns {string | null}
 */
const getDatabaseErrorCode = function (exception) {
  if (typeof exception !== 'object' || exception === null) {
    return null;
  }
  /** @type {{sql?: unknown, stack?: unknown, fatal?: unknown, sqlErrorCode?: unknown, code?: unknown, errno?: unknown, errors?: unknown}} */
  const error = exception;
  const fromMysql2 =
    error.fatal === true || (typeof error.stack === 'string' && MYSQL2_IN_STACK.test(error.stack));
  if (error.sql || !fromMysql2) {
    return null;
  }
  if (typeof error.sqlErrorCode === 'string') {
    return error.sqlErrorCode;
  }
  if (typeof error.code === 'string' && error.code !== 'UNEXPECTED_ERROR') {
    return error.code;
  }
  const firstCode = Array.isArray(error.errors) ? error.errors[0]?.code : undefined;
  if (typeof firstCode === 'string') {
    return firstCode;
  }
  if (typeof error.errno !== 'number' || error.errno >= 0) {
    return null;
  }
  const name = getSystemErrorName(error.errno);
  return name === 'EAI_NONAME' || name === 'EAI_NODATA' ? 'ENOTFOUND' : name;
};

/**
 * @param {import('@sentry/node').Event} event
 * @param {string} code
 */
const labelDatabaseError = function (event, code) {
  event.tags.db_error_code = code;
  event.fingerprint = ['database-error', code];
  if (event.exception?.values?.length > 0) {
    // Linked child errors come first; Sentry titles the issue from the primary exception last.
    const primary = event.exception.values.at(-1);
    primary.type = 'Database error';
    primary.value = code;
  }
};

/**
 * @param {import('@sentry/node').Event} event
 * @param {import('@sentry/node').EventHint} hint
 * @returns {import('@sentry/node').Event | null}
 */
const beforeSend = function (event, hint) {
  try {
    const errors = _errors || (_errors = require('@tryghost/errors'));
    const exception = hint.originalException;
    const code = exception?.code ?? null;
    const context = exception?.context ?? null;
    const errorType = exception?.errorType ?? null;
    const id = exception?.id ?? null;
    const statusCode = exception?.statusCode ?? null;
    event.tags = event.tags || {};
    const databaseErrorCode = getDatabaseErrorCode(exception);

    if (errors.utils.isGhostError(exception)) {
      // Unexpected errors have a generic error message, set it back to context if there is one
      if (code === 'UNEXPECTED_ERROR' && context !== null && !databaseErrorCode) {
        if (event.exception.values?.length > 0) {
          event.exception.values[0].type = context;
        }
      }

      // This is a mysql2 error — add some additional context
      if (exception.sql) {
        const sql = exception.sql;
        const errno = exception.errno ?? null;
        const sqlErrorCode = exception.sqlErrorCode ?? null;
        const sqlMessage = exception.sqlMessage ?? null;
        const sqlState = exception.sqlState ?? null;

        if (event.exception.values?.length > 0) {
          event.exception.values[0].type = `SQL Error ${errno}: ${sqlErrorCode}`;
          event.exception.values[0].value = sqlMessage;
          event.contexts = event.contexts || {};
          event.contexts.mysql = {
            errno,
            code: sqlErrorCode,
            sql,
            message: sqlMessage,
            state: sqlState,
          };
        }
      }

      if (databaseErrorCode) {
        labelDatabaseError(event, databaseErrorCode);
      }

      // This is a Ghost Error, copy all our extra data to tags
      event.tags.type = errorType;
      event.tags.code = code;
      event.tags.id = id;
      event.tags.status_code = statusCode;

      if (event.tags.owner === 'ghost') {
        return event;
      }

      // Only handle 500 errors for now
      // This is because the only other 5XX error should be 503, which are deliberate maintenance/boot errors
      if (statusCode === 500) {
        return event;
      } else {
        return null;
      }
    }

    if (databaseErrorCode) {
      labelDatabaseError(event, databaseErrorCode);
    }
    return event;
  } catch (error) {
    // If any errors occur in beforeSend, send the original event to Sentry
    // Better to have some information than no information
    return event;
  }
};

const ALLOWED_HTTP_TRANSACTIONS = [
  '/ghost/api', // any Ghost API call
  '/members/api', // any Members API call
  '/:slug', // any frontend post/page
  '/author', // any frontend author page
  '/tag', // any frontend tag page
].map((path) => {
  // Sentry names HTTP transactions like: "<HTTP_METHOD> <PATH>" i.e. "GET /ghost/api/content/settings"
  // Match any of the paths above with any HTTP method, and also the homepage "GET /"
  return new RegExp(`^(GET|POST|PUT|DELETE)\\s(?<path>${path}\\/.+|\\/$)`);
});

/**
 * @param {import('@sentry/node').Event} event
 * @returns {import('@sentry/node').Event | null}
 */
const beforeSendTransaction = function (event) {
  // Drop transactions that are not in the allowed list
  for (const transaction of ALLOWED_HTTP_TRANSACTIONS) {
    const match = event.transaction.match(transaction);

    if (match?.groups?.path) {
      return event;
    }
  }

  return null;
};

/**
 * Reads V8 build flags from the running binary, so pointer-compressed ("caged")
 * Node can be told apart from standard Node in Sentry.
 */
const getRuntimeScope = function () {
  const variables = process.config?.variables ?? {};
  const pointerCompression = variables.v8_enable_pointer_compression === 1;

  return {
    tags: {
      'node.pointer_compression': pointerCompression,
    },
    contexts: {
      v8: {
        pointer_compression: pointerCompression,
        sandbox: variables.v8_enable_sandbox === 1,
        heap_size_limit: require('node:v8').getHeapStatistics().heap_size_limit,
      },
    },
  };
};

if (sentryConfig && !sentryConfig.disabled) {
  const Sentry = require('@sentry/node');
  const version = require('@tryghost/version').full;

  let environment = config.get('PRO_ENV');
  if (!environment) {
    environment = config.get('env');
  }

  /** @type {import('@sentry/node').NodeOptions} */
  const sentryInitConfig = {
    dsn: sentryConfig.dsn,
    release: 'ghost@' + version,
    environment,
    maxValueLength: 1000,
    integrations: [Sentry.extraErrorDataIntegration()],
    beforeSend,
    beforeSendTransaction,
    initialScope: getRuntimeScope(),
  };

  // Enable tracing if sentry.tracing.enabled is true
  if (sentryConfig.tracing?.enabled === true) {
    sentryInitConfig.integrations.push(new Sentry.Integrations.Http({ tracing: true }));
    sentryInitConfig.tracesSampleRate = parseFloat(sentryConfig.tracing.sampleRate) || 0.0;
  }
  Sentry.init(sentryInitConfig);

  module.exports = {
    requestHandler: Sentry.Handlers.requestHandler(),
    errorHandler: Sentry.Handlers.errorHandler(),
    tracingHandler: Sentry.Handlers.tracingHandler(),
    captureException: Sentry.captureException,
    captureMessage: Sentry.captureMessage,
    beforeSend,
    beforeSendTransaction,
    initQueryTracing: (knex) => {
      if (sentryConfig.tracing?.enabled === true) {
        const integration = new SentryKnexTracingIntegration(knex);

        Sentry.addIntegration(integration);
      }
    },
  };
} else {
  const expressNoop = function (req, res, next) {
    next();
  };

  const noop = () => {};

  module.exports = {
    requestHandler: expressNoop,
    errorHandler: expressNoop,
    tracingHandler: expressNoop,
    captureException: noop,
    captureMessage: noop,
    initQueryTracing: noop,
  };
}
