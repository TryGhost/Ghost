'use strict';

const { existsSync, readdirSync, readFileSync } = require('fs');
const path = require('path');
const { sourceExclusions } = require('./tools/scripts/ci/service-dependency-resolver.mjs');

// Service policy applies independently of inventory and migration status.
const servicesRoot = 'ghost/core/server/services';
const serviceImplementations = {
  path: `^${servicesRoot}/([^/]+)(?:/|$)`,
  // Legacy JS roots remain wiring candidates; nested indexes are implementations.
  // Transitional: exists until all legacy JavaScript roots migrate to TypeScript.
  // Delete when no JavaScript root needs the exemption; keep the TypeScript exemption.
  pathNot: `^${servicesRoot}/[^/]+/index\\.(?:js|ts)$`,
};

// The only service files that may import Moment Timezone. Each holds date logic
// written before #support/time existed; they import moment-timezone directly,
// unchanged, so they share the UTC default that ghost/core/server/overrides.js
// sets. This list shrinks as their date logic moves to #support/time. A service
// migration that still needs Moment adds its files here for review.
// Transitional: exists until these files use #support/time. Delete when the list is empty.
const serviceMomentImporters = [
  'stats/posts-stats-service.js',
  'stats/members-stats-service.js',
  'stats/subscription-stats-service.js',
  'stats/referrers-stats-service.js',
  'stats/mrr-stats-service.js',
  'stats/utils/date-utils.js',
  'staff/staff-service-emails.js',
  'comments/comments-service.js',
  'comments/comments-service-emails.js',
];

// Explicit code-library and contract allowances, not application instances.
// Keep each package or file named individually and explain additions here.
const serviceDependencyAllowlist = [
  '(^|/)node_modules/@tryghost/errors/|^@tryghost/errors$', // Error classes and formatting.
  '(^|/)node_modules/@tryghost/tpl/|^@tryghost/tpl$', // Message interpolation.
  '(^|/)node_modules/@tryghost/debug/|^@tryghost/debug$', // Namespaced developer tracing gated by the DEBUG environment variable; no configuration or application instance.
  '(^|/)node_modules/@tryghost/security/|^@tryghost/security$', // Token, URL and password primitives; no application instances.
  '(^|/)node_modules/zod/|^zod$', // Schema construction and validation.
  '(^|/)node_modules/bson-objectid/|^bson-objectid$', // ObjectId generation and conversion.
  '^@tryghost/adapter-base-upgrade$|^packages/adapters/upgrade-base/(src|build)/index\\.(ts|js)$', // Upgrade adapter contract schemas and error class.
  '^@tryghost/checkout$|^packages/checkout/(src|build)/index\\.(ts|js)$', // Measured Stripe Checkout countries, ports and fonts shared with Admin; no application instances.
  '^@tryghost/parse-email-address(/mailbox)?$|^packages/parse-email-address/(src|build)/(index|mailbox)\\.(ts|js)$', // Email address and mailbox parsing and formatting; no sender policy or application instances.
  '^contracts/', // Contracts define the shape of data crossing a boundary and, like types, may be imported anywhere outside framework/.
  '^@tryghost/string$|(^|/)node_modules/@tryghost/string/lib/index\\.js$', // String normalization, slugification and HTML escaping.
  '^@tryghost/version$|(^|/)node_modules/@tryghost/version/index\\.js$', // Ghost's version, a process fact fixed when Ghost is built; reads its own package.json once.
  '^@tryghost/referrer-parser$|(^|/)node_modules/@tryghost/referrer-parser/dist/index\\.(cjs|js)$', // Referrer classification from supplied URLs and static lookup data.
  '^lodash/(?!(?:index|lodash|core|fp)(?:\\.js)?$)[a-zA-Z]+(?:\\.js)?$|(^|/)node_modules/lodash/(?!(?:index|lodash|core|fp)\\.js$)[a-zA-Z]+\\.js$', // Individual Lodash functions; not the whole library, its builds or lodash/fp.
  '^@tryghost/nql$|(^|/)node_modules/@tryghost/nql/index\\.js$', // Caller-local query parsing and JSON matching; no application instances or I/O.
  '^@tryghost/nql-string$|^packages/nql-string/(src/index\\.ts|build/index\\.js)$', // Builds NQL filter strings from supplied values.
  '^@tryghost/validator$|(^|/)node_modules/@tryghost/validator/index\\.js$', // String validation and sanitising of supplied values.
  '^@tryghost/mongo-utils$|(^|/)node_modules/@tryghost/mongo-utils/index\\.js$', // Pure helpers over a parsed NQL tree; no application instances or I/O.
  '^@tryghost/html-to-plaintext$|(^|/)node_modules/@tryghost/html-to-plaintext/index\\.js$', // Stateless HTML to plain-text conversion of supplied markup.
  '^handlebars$|(^|/)node_modules/handlebars/lib/index\\.js$', // Template compilation on a caller-created instance; no application instances.
  '^cheerio/slim$|(^|/)node_modules/cheerio/dist/(esm|commonjs)/slim\\.js$', // HTML parsing and selection over supplied strings; only the slim entry, no application instances or I/O.
  '^mime-types$|(^|/)node_modules/mime-types/index\\.js$', // MIME type and extension lookup from static tables; no application instances.
  '^(node:)?crypto$', // Cryptographic algorithms and key generation.
  '^(node:)?util$', // Node utilities, including promisify.
  '^(node:)?path$', // Path string parsing and joining.
  '^(node:)?vm$', // Bounded script execution for caller-owned regex matching with a timeout.
  '^(node:)?(assert/strict|stream|stream/promises|buffer|timers/promises)$', // Node's in-memory primitives: assertions, streams, buffers and timers; no I/O of their own.
  '^ghost/core/server/lib/db-types/date\\.ts$', // Database date codec.
  '^ghost/core/server/lib/db-types/boolean\\.ts$', // Database boolean codec.
  '^ghost/core/server/lib/db-types/json\\.ts$', // Database JSON codec.
  '^ghost/core/server/lib/common/to-plain\\.ts$', // Bookshelf/plain-object normalization; no application instances or captured state.
  '^ghost/core/server/lib/link-replacer\\.ts$', // HTML link rewriting with caller-owned callbacks; no retained state or application dependencies.
  '^ghost/core/server/lib/mailgun/mailgun-recipient-variables\\.ts$', // Converts supplied replacement tokens and values into Mailgun recipient variables; no client, config or I/O.
  '^ghost/core/server/lib/mailgun/mailgun-recipient-message-id\\.ts$', // Builds and sets per-recipient Message-Id variables from supplied values; no client, config or I/O.
  '^ghost/core/server/lib/magic-link/magic-link\\.js$', // Magic-link constructor with caller-supplied transporter, token provider and content callbacks; no application instances.
  '^ghost/core/server/lib/ensure-transaction\\.ts$', // Runs a callback in the caller's transaction or a new one on the supplied connection; no application instances.
  '^ghost/core/server/lib/parse-request\\.ts$', // Request body parsing into validation errors on the named property.
  '^ghost/core/server/lib/public-jwk\\.ts$', // Key conversion and thumbprints; includes memoization.
  '^ghost/core/server/lib/signed-webhook\\.ts$', // Request signing/formatting and URL sanitization; no running transport.
  '^ghost/core/server/lib/mail/format-address-for-delivery\\.ts$', // Mailbox formatting for delivery; no sender policy or application instances.
  '^ghost/core/server/lib/email-rendering/inline-css\\.ts$', // CSS inlining of a supplied HTML string with Core's fixed options; no application instances.
  '^ghost/core/server/lib/image/image-content\\.ts$', // Image extension and content predicates; no application instances.
  '^ghost/core/server/lib/image/svg-sanitizer\\.ts$', // SVG buffer sanitization; no application instances.
  '^ghost/core/server/services/jobs-service/job\\.ts$', // Job base class, not the running service.
  '^ghost/core/server/lib/after-commit\\.ts$', // Runs a callback after the caller's transaction commits.
  '^ghost/core/server/data/schema/schema\\.ts$', // The table definitions, as static data; no database access or application instances.
  '^ghost/core/server/lib/sortable\\.ts$', // Ordered reads, inserts and reorders for a schema-declared collection, on the caller's connection; no application instances.
  '^ghost/core/server/lib/db-errors\\.ts$', // Recognises the errors a database rejects a write with.
  '^ghost/core/server/lib/changes\\.ts$', // Base classes a service extends to declare the changes it reports; they hold data only, no application instances.
  '^ghost/core/server/lib/first-error\\.ts$', // Reads a thrown array of errors, as model validation throws, as its first error.
  '^ghost/core/server/lib/db-types/count\\.ts$', // Database count codec.
  '^ghost/core/server/lib/db-types/text\\.ts$', // Byte-length check and fitted-string codec for text columns.
  '^ghost/core/server/lib/db-types/attribution\\.ts$', // The attribution columns' shape, each value fitted to its column.
  '^ghost/core/server/lib/db-types/affected-rows\\.ts$', // Database affected-rows codec.
  '^ghost/core/server/lib/db-types/object-id\\.ts$', // Database ObjectId codec.
  '^ghost/core/server/lib/mailgun/mailgun-message-id\\.ts$', // Mailgun message ID normalisation; no client.
  '^ghost/core/server/lib/mailgun/mailgun-error\\.ts$', // Mailgun error class; no client.
  '^#support/async$|^framework/support/(src|build)/async/index\\.(ts|js)$', // Support's async helpers: a concurrency-limited pool, a wrapper so a caller's calls do not overlap, a timer class the caller builds and owns, and a runner that discards a caller's function's result or error.
  '^#support/collections$|^framework/support/(src|build)/collections/index\\.(ts|js)$', // Support's collections: a Map that fills missing keys from a caller-supplied factory.
  '^#support/time$|^framework/support/(src|build)/time/index\\.(ts|js)$', // Support's time helpers: the current Unix time and calendar dates in IANA timezones.
  '^#support/errors$|^framework/support/(src|build)/errors/index\\.(ts|js)$', // Support's error helpers: turning any thrown value into an Error, and throwing for a value its type rules out.
  '^#support/objects$|^framework/support/(src|build)/objects/index\\.(ts|js)$', // Support's object helpers: flat camelCase and snake_case key mapping, and freezing a plain-data tree.
  '^#support/security$|^framework/support/(src|build)/security/index\\.(ts|js)$', // Support's constant-time string comparison.
  '^ghost/core/server/lib/member-signup-contexts\\.ts$', // Member signup context constants and one predicate.
  '^ghost/core/server/lib/slug\\.ts$', // What a slug is, and minting slugs people type, such as custom field keys and segment slugs, from names; no application instances.
  '^ghost/core/server/lib/filters/index\\.ts$', // Parses filter text, rewrites the parsed filter with caller-supplied steps and compiles it onto the caller's query builder; no application instances or I/O.
  '^ghost/core/shared/machine-payments\\.ts$', // Machine payment predicates over supplied data.
  '^ghost/core/shared/staff-status\\.ts$', // Which staff user statuses count as active.
  '^ghost/core/server/adapters/scheduling/get-scheduler-idempotency-key\\.ts$', // Derives a scheduler job's idempotency key from the values the caller passes.
  '^@tryghost/kg-default-nodes$|^koenig/kg-default-nodes/(src/index\\.ts|build/(cjs|esm)/index\\.js)$', // Whole Koenig default-nodes entry (node classes, renderers and the replacement-string helpers welcome emails use); the package has no narrower export and holds no application instances.
  '^ghost/core/server/lib/email-rendering/email-design\\.ts$', // Email design token computation from supplied settings.
  '^ghost/core/server/lib/email-rendering/finalize\\.ts$', // Email CSS inlining and plaintext generation; no application instances.
  '^ghost/core/server/lib/mail/format-address-for-delivery\\.ts$', // Mailbox formatting for delivery; no sender policy or application instances.
];

// Specialist dependencies serve one capability: a file format, a protocol or an
// outside system. Each is imported only by the files or folders listed as its
// owners; adding a consumer means changing this list, so it gets reviewed. A
// specialist dependency that does its own I/O has one owner, its provider
// client: the file that wraps it in the API Ghost needs. Everything else,
// including service roots, uses the provider client. See
// docs/practices/dependencies.md.
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// An installed package, by import specifier or by its location in node_modules.
const npm = (name) => `(^|/)node_modules/${escape(name)}/|^${escape(name)}(/|$)`;
// A workspace package, by specifier or by the source or build entry it resolves to.
const workspace = (name, directory) =>
  `^${escape(name)}$|^${escape(directory)}/(src/index\\.ts|build/((cjs|esm)/)?index\\.js)$`;
// A folder in Ghost Core when the path ends with a slash, or a file in either its
// JavaScript or TypeScript form, so converting an owner does not break the rule.
const core = (file) =>
  file.endsWith('/')
    ? `^ghost/core/${escape(file)}`
    : `^ghost/core/${escape(file.replace(/\.(js|ts)$/, ''))}\\.(js|ts)$`;
const service = (file) => core(`server/services/${file}`);

// The package names of the workspace packages in one folder, skipping its
// _template.
const packageNames = (folder) =>
  existsSync(path.join(__dirname, folder))
    ? readdirSync(path.join(__dirname, folder))
        .filter((name) => name !== '_template')
        .map((name) => path.join(__dirname, folder, name, 'package.json'))
        .filter((manifest) => existsSync(manifest))
        .map((manifest) => JSON.parse(readFileSync(manifest, 'utf8')).name)
    : [];

// Ghost's application packages by name: `ghost` and the apps in clients/. A
// framework package that declared one would resolve it to ghost/ or clients/;
// one that does not sees the bare name. Both are application code.
const applicationPackages = ['ghost', ...packageNames('clients')];
// The contracts in contracts/ by name, resolved or not, for the same reason.
const contractPackages = packageNames('contracts');

// Foundation by alias, by package name or by the source or build file either
// resolves to.
const foundation = '^#foundation(/|$)|^@tryghost/foundation($|/)|^framework/foundation/';
// Foundation constructs runtime dependencies; application composition imports
// it to build them. Bootstrap is Ghost's composition, and the adapter
// validation CLI shares its adapter loader. Ghost's own tests are not scanned.
const foundationComposition = ['^ghost/bootstrap/', '^ghost/bin/validate-adapters\\.ts$'];

// Packages that publish type declarations and no JavaScript. The scan resolves
// an import the way Node would, so it cannot resolve these, and an unresolved
// import loses its type-only label. They have no code to run or inject, so the
// service rules skip them by name. A package with a JavaScript entry does not
// belong here: the service dependency tests check each one.
const typesOnlyPackages = ['type-fest'];

const specialistDependencies = [
  // Provider clients.
  {
    // Machine Payments Protocol server.
    dependency: npm('mppx'),
    owners: [service('machine-payments/adapters/mpp-adapter.ts')],
  },
  {
    // x402 payment protocol and the Hono app its middleware runs on.
    dependency: `${npm('hono')}|(^|/)node_modules/@x402/[^/]+/|^@x402/`,
    owners: [service('machine-payments/adapters/x402-adapter.ts')],
  },
  {
    // Stripe API. Members and Stripe use the Stripe service's client; Machine
    // Payments has its own for the API version it needs.
    dependency: npm('stripe'),
    owners: [service('stripe/stripe-api.js'), service('machine-payments/stripe/')],
  },
  {
    // oEmbed provider lookup and fetching, through a fetcher the caller passes.
    dependency: npm('@extractus/oembed-extractor'),
    owners: [service('oembed/extract-oembed.ts')],
  },

  // oEmbed and link metadata.
  {
    // Repairing JSON-LD, reading domains, decoding pages and parsing dates in
    // fetched metadata.
    dependency: [npm('jsonrepair'), npm('tldts'), npm('iconv-lite'), npm('chrono-node')].join('|'),
    owners: [service('oembed/')],
  },
  {
    // HTML entity decoding for link rewriting and fetched metadata.
    dependency: npm('entities'),
    owners: [core('server/lib/link-replacer.ts'), service('oembed/')],
  },

  // File and token formats.
  {
    // CSV parsing and writing.
    dependency: npm('papaparse'),
    owners: [
      service('members/import-export/csv/'),
      service('content-import/csv/'),
      core('server/api/endpoints/utils/serializers/output/posts-csv-transform.ts'),
      core('server/data/importer/importers/data/revue-subscriber-importer.js'),
      core('server/data/importer/importers/importer-revue.js'),
      core('server/data/seeders/importers/table-importer.ts'),
    ],
  },
  {
    // Custom-field CSV columns for member import and export.
    dependency: workspace('@tryghost/metafield-csv', 'packages/metafield-csv'),
    owners: [service('members/import-export/')],
  },
  {
    // YAML redirects and routes files.
    dependency: npm('js-yaml'),
    owners: [
      service('custom-redirects/redirect-config-parser.ts'),
      service('route-settings/route-settings-parser.ts'),
      service('route-settings/yaml-parser.js'),
    ],
  },
  {
    // Signing and verifying JSON Web Tokens.
    dependency: npm('jsonwebtoken'),
    owners: [
      core('server/auth/api-key/admin.ts'),
      core('server/adapters/scheduling/utils.ts'),
      core('server/api/endpoints/featurebase.js'),
      service('identity-tokens/identity-token-service.ts'),
      service('members/members-api/services/token-service.js'),
      service('tinybird/tinybird-service.js'),
    ],
  },
  {
    // One-time codes for staff two-factor sign-in and member sign-in.
    dependency: npm('otplib'),
    owners: [core('server/auth/totp.ts'), service('members/single-use-token-provider.js')],
  },

  // HTTP. The web layer builds routers, parses bodies and handles cookies;
  // services export handlers that take req, res and next.
  {
    // Express and its middleware packages.
    dependency: ['express', 'body-parser', 'cookies', 'on-headers', 'cors', 'multer']
      .map(npm)
      .join('|'),
    owners: [core('server/web/'), core('frontend/'), core('shared/express.js')],
  },

  // The API layer.
  {
    // Ghost's API framework: pipelines, frames, serializers and the HTTP
    // adapter that mounts controllers on routes.
    dependency: workspace('@tryghost/api-framework', 'packages/api-framework'),
    owners: [core('server/api/'), core('server/web/')],
  },

  // Content and rendering.
  {
    // Transliterating names to ASCII, to mint slugs such as custom field keys and segment slugs.
    // The migration that gives existing segments their slugs keeps its own copy of the minting.
    dependency: npm('unidecode'),
    owners: [
      core('server/lib/slug.ts'),
      core('server/data/migrations/versions/6.80/2026-11-26-01-02-18-backfill-segment-slugs.ts'),
    ],
  },
  {
    // Converting Mobiledoc and Lexical content.
    dependency: workspace('@tryghost/kg-converters', 'koenig/kg-converters'),
    owners: [
      core('server/models/post.js'),
      core('server/data/migrations/'),
      service('email-service/email-renderer.js'),
    ],
  },
  {
    // Sanitising untrusted HTML.
    dependency: npm('sanitize-html'),
    owners: [
      core('server/models/comment.js'),
      core('frontend/services/proxy.js'),
      core('server/data/importer/importers/json-to-html.js'),
      service('members/members-api/controllers/router-controller.js'),
      service('notifications/sanitize-notification-html.ts'),
    ],
  },
  {
    // Class names in email templates.
    dependency: npm('clsx'),
    owners: [service('email-service/email-renderer.js')],
  },
  {
    // Colour maths for email design and theme helpers.
    dependency: npm('@tryghost/color-utils'),
    owners: [
      core('server/lib/email-rendering/email-design.ts'),
      core('frontend/helpers/color_to_rgba.ts'),
      core('frontend/helpers/contrast_text_color.js'),
      service('gifts/gift-email-service.ts'),
    ],
  },
  {
    // Matching URLs against route patterns.
    dependency: npm('path-match'),
    owners: [
      core('frontend/services/data/match-permalink-params.ts'),
      service('url/permalink-matcher.ts'),
    ],
  },
  {
    // Comparing Ghost and import versions.
    dependency: npm('semver'),
    owners: [
      core('server/data/importer/importers/data/data-importer.js'),
      core('server/web/api/middleware/check-version-match.ts'),
      service('notifications/notifications.js'),
    ],
  },

  // Filters. The filters library parses filter text and compiles the parsed
  // filter onto a query; other code uses the library.
  {
    // Parsing NQL filter text.
    dependency: npm('@tryghost/nql-lang'),
    owners: [
      core('server/lib/filters/'),
      // Checks that each slug it mints reads back as itself in a filter.
      core('server/data/migrations/versions/6.80/2026-11-26-01-02-18-backfill-segment-slugs.ts'),
      core('frontend/helpers/get.js'),
      core('server/api/endpoints/utils/serializers/input/tiers.js'),
    ],
  },
  {
    // Compiling a parsed filter onto a Knex query.
    dependency: npm('@tryghost/mongo-knex'),
    owners: [core('server/lib/filters/'), service('members-metafields/')],
  },

  // Database.
  {
    // Telling SQLite from MySQL on a connection the caller passes.
    dependency: npm('@tryghost/database-info'),
    owners: [
      core('server/data/'),
      core('server/models/label.js'),
      service('jobs-service/index.ts'),
      service('members/service.js'),
      service('segments/service.ts'),
      service('stripe/webhook-store.ts'),
      service('url/routable-resources.js'),
    ],
  },

  // One service each.
  {
    // Cron expressions for scheduled jobs.
    dependency: npm('cron-validate'),
    owners: [service('jobs-service/jobs-service.ts')],
  },
  {
    // Filtering records in memory.
    dependency: npm('mingo'),
    owners: [
      service('members/members-api/repositories/event-repository.js'),
      service('mentions/in-memory-mention-repository.js'),
    ],
  },
  {
    // Pacing Stripe API requests.
    dependency: npm('leaky-bucket'),
    owners: [service('stripe/stripe-api.js')],
  },
  {
    // Plan limits.
    dependency: workspace('@tryghost/limit-service', 'packages/limit-service'),
    owners: [service('limits.ts'), service('invites/index.ts')],
  },
];

// What to do about a dependency the service rule rejects, read by
// `pnpm gx services report`. The services guide states the rule. A rejected
// dependency that matches nothing here has no decision yet. Patterns match the
// dependency as the report names it: the import specifier for an external
// package, the resolved source path for anything else.
const serviceDependencyDecisions = {
  // Holds state of the running application or does its own I/O: the root wires
  // it and passes it in.
  inject: [
    '^@tryghost/logging$', // Logging.
    '^ghost/core/shared/config/', // Config.
    '^ghost/core/shared/settings-cache/', // Settings.
    '^ghost/core/server/models/index\\.js$', // Models.
    '^ghost/core/server/data/db/', // The database connection.
    '^@tryghost/domain-events$|^packages/domain-events/(src|build)/index\\.(ts|js)$|^ghost/core/server/lib/common/events\\.js$|^ghost/core/shared/events(-ts)?/index\\.(js|ts)$', // Event buses.
    `^${servicesRoot}/`, // Other services, including the events and helpers they own.
    '^ghost/core/shared/url-utils\\.ts$', // URL utils, built from config.
    '^ghost/core/shared/labs\\.js$', // Labs flags, read from settings and config.
    '^ghost/core/shared/sentry\\.js$', // Sentry client, set up from config.
    '^ghost/core/shared/i18n/index\\.js$', // Translations for the site's locale; reads settings and locale files.
    '^@tryghost/i18n$|^packages/i18n/(src|build)/index\\.(ts|js)$', // Loads locale files.
    '^ghost/core/server/lib/tracing/index\\.ts$', // Tracing; logs.
    '^ghost/core/server/lib/request-external\\.js$', // Outbound HTTP, limited by config.
    '^got$|^@tryghost/request$', // Outbound HTTP.
    '^(node:)?dns/promises$', // DNS lookups.
    '^ghost/core/server/lib/mailgun/mailgun-client\\.js$', // Mailgun client; calls the Mailgun API and logs.
    '^ghost/core/server/lib/mail/index\\.js$', // Mailer, built from config and settings.
    '^ghost/core/server/lib/image/index\\.js$', // Image tools, built from config, storage and outbound HTTP.
    '^ghost/core/server/lib/lexical\\.js$', // Lexical renderer, wired to config, labs, settings and services.
    '^ghost/core/server/lib/get-inbox-links\\.ts$', // Logs.
    '^ghost/core/server/lib/package-json/index\\.js$', // Reads package files.
    '^@tryghost/image-transform$|^packages/image-transform/(src|build)/index\\.(ts|js)$', // Reads and writes image files.
    '^glob$|^@tryghost/zip$|^gscan$', // Read or write files.
    '^@tryghost/metrics$', // Process-wide metrics, set up from the logging config.
    '^ghost/core/server/data/schema/index\\.ts$', // Reaches the database through schema commands.
    '^ghost/core/server/data/importer/(content-files|import-archive)\\.ts$', // Importer code; reads files and config.
    '^ghost/core/server/adapters/scheduling/build-signed-job\\.ts$', // Uses URL utils.
    '^ghost/core/server/adapters/storage/(utils|LocalStorageBase)\\.ts$', // Storage code; reads config, URL utils and files.
    '^ghost/core/server/api/index\\.js$|^ghost/core/server/api/endpoints/utils/(api-filter-utils\\.ts|serializers/output/utils/url\\.js)$', // The API layer and its helpers.
    '^ghost/core/server/web/shared/middleware/api/spam-prevention\\.ts$', // Rate limiting, built from config and the database.
    '^ghost/core/bridge\\.js$', // The bridge to the frontend.
    '^ghost/core/server/web/shared/dynamic-redirect-manager\\.js$', // Holds the site's redirects and an Express router shared with the web layer; roots build it.
  ],
  // Left as known violations until a planned refactor moves the importing file.
  // Each names the file, its dependencies and the refactor.
  // Transitional: exists until the named refactors land. Delete when each entry's `until` is met.
  deferred: [
    {
      from: '^ghost/core/server/services/jobs-service/register-job-handlers\\.ts$',
      to: '-job\\.(ts|js)$',
      until: 'PLA-543 moves job handler registration into boot',
    },
  ],
  // Allowed only in another form. A specialist dependency imported outside its
  // owners is counted here too, without a pattern.
  importForm: [
    '^lodash$', // Import individual functions, such as lodash/isEmpty.
    '^(moment(-timezone)?|luxon|temporal-polyfill)$', // Dates and times go through #support/time; only the files in serviceMomentImporters may still import moment-timezone.
    '^(node:)?url$', // Use the global URL; url.parse is deprecated.
    '^(node:)?(fs(/promises)?|os|net)$|^fs-extra$', // No file system, operating system or networking modules: the root passes a loader limited to what is needed.
  ],
};

// What the service rule lets a service implementation import. $1 is the
// service name captured by the rule's from.path. Specialist dependencies are
// checked by specialist-dependencies instead.
const serviceDependencyExemptions = [
  ...serviceDependencyAllowlist,
  ...specialistDependencies.map(({ dependency }) => dependency),
  ...typesOnlyPackages.map(npm),
  `^${servicesRoot}/$1/`,
];
const serviceMomentImporterFiles = `^(?:${serviceMomentImporters
  .map((file) => escape(`${servicesRoot}/${file}`))
  .join('|')})$`;

/*
 * Architectural boundary rules for the monorepo, enforced on the resolved
 * module graph (require AND import). Two sections:
 *
 *   ghost  — layer separation inside the Ghost server: shared/ must stay
 *                 dependency-free, frontend/ crosses to server/ only via the
 *                 proxy seam, and server/ must not reach into the frontend
 *                 rendering layer. Paths are anchored on `^ghost/core/`.
 *
 *   clients/       — design system layer hierarchy and public/admin separation.
 *                 shade/ is a leaf package that nothing above it may pull
 *                 back into. admin-x-framework/ sits above it but below
 *                 feature apps. Public UMD bundles (portal, comments-ui,
 *                 etc.) must not depend on admin libs.
 *
 *                 Workspace imports may resolve to source through package exports.
 *                 Match both package specifiers and workspace paths so resolution
 *                 cannot bypass a boundary.
 *
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    {
      name: 'service-dependencies',
      comment:
        'Wire application dependencies in the root index.ts and inject them into the implementation.',
      severity: 'error',
      from: {
        path: serviceImplementations.path,
        // One pattern, not a list: gx services verify reads it as a single RegExp.
        pathNot: `(?:${serviceImplementations.pathNot})|${serviceMomentImporterFiles}`,
      },
      to: {
        pathNot: serviceDependencyExemptions,
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    // The same rule for the files in serviceMomentImporters, which may also
    // import moment-timezone. The lookahead picks the files; $1 is still the
    // service name.
    {
      name: 'service-dependencies',
      comment:
        'Wire application dependencies in the root index.ts and inject them into the implementation.',
      severity: 'error',
      from: { path: `(?=${serviceMomentImporterFiles})^${servicesRoot}/([^/]+)/` },
      to: {
        pathNot: [...serviceDependencyExemptions, npm('moment-timezone')],
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    ...specialistDependencies.map(({ dependency, owners }) => ({
      name: 'specialist-dependencies',
      comment:
        'Only the owners listed in specialistDependencies may import this. Use the owning code, or add the consumer to the list for review.',
      severity: 'error',
      from: { path: '^ghost/core/', pathNot: owners },
      to: { path: dependency, dependencyTypesNot: ['type-only', 'type-import'] },
    })),
    {
      name: 'service-own-root',
      comment: 'Service implementations must not retrieve dependencies from their own wiring root.',
      severity: 'error',
      from: serviceImplementations,
      to: {
        path: `^${servicesRoot}/$1/index\\.(js|ts)$`,
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    {
      name: 'service-unresolved',
      comment: 'Resolve this runtime import so the service dependency rule can be checked.',
      severity: 'error',
      from: serviceImplementations,
      to: {
        couldNotResolve: true,
        pathNot: typesOnlyPackages.map(npm),
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    {
      name: 'service-roots-in-services',
      comment:
        'A defineService root belongs in server/services/<name>/index.ts, where the service checks apply.',
      severity: 'error',
      from: {
        path: '^ghost/',
        pathNot: `^${servicesRoot}/[^/]+/index\\.ts$`,
      },
      to: {
        path: '^#support/service$|^@tryghost/support/service$|^framework/support/(src|build)/service/',
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    // Bootstrap composes Core and never the reverse: ghost/index.js starts Ghost
    // through bootstrap, which hands Core what it builds.
    {
      name: 'core-not-bootstrap',
      comment:
        'Core must not import bootstrap. Bootstrap composes Core and passes what it builds to the code that needs it; Core never reaches back into it.',
      severity: 'error',
      from: { path: '^ghost/core/' },
      to: { path: '^ghost/bootstrap/' },
    },
    // Core code that cannot take arguments yet reads what boot registered
    // through an accessor in ghost/core/legacy-registry/, one file per instance.
    // Every file that does is recorded against each accessor it imports in
    // .dependency-cruiser-known-violations.json. A file that starts reading an
    // instance, or another one, is a new pair and fails unless an entry is
    // added; CODEOWNERS makes that addition an explicit review. The list
    // should only shrink. Transitional: exists until every recorded reader receives
    // its instance as an argument. Delete when the legacy registry is removed.
    {
      name: 'legacy-registry-accessors',
      comment:
        'Receive this instance as an argument from boot instead. In Core only core/boot.js registers in ghost/core/legacy-registry/, and only the files recorded in .dependency-cruiser-known-violations.json read an accessor there.',
      severity: 'error',
      from: {
        path: '^ghost/core/',
        pathNot: ['^ghost/core/boot\\.js$', '^ghost/core/legacy-registry/'],
      },
      to: { path: '^ghost/core/legacy-registry/' },
    },
    // services/adapter-manager re-exports the adapter manager it reads from the
    // legacy registry when it loads (PLA-666). service-dependencies already checks service
    // implementations, though in a service whose checks are deferred it only
    // reports them. This rule checks the rest of Core: service roots and every
    // file outside services/. It sees an import, a require() and a dynamic
    // import() of the re-export by a quoted path. Each file with such a runtime
    // import is recorded in .dependency-cruiser-known-violations.json, so a new
    // one fails unless an entry is added, and the list should only shrink.
    // Type-only imports are allowed. The scan does not see a computed path,
    // module.require(), a createRequire loader under another name, or the
    // manager reached through another module. It also labels
    // `import x, { type default as T }` type-only, although x is a runtime
    // import.
    {
      name: 'adapter-manager-re-export',
      comment:
        'Receive the adapter manager from boot, on site, instead. This rejects a runtime import of core/server/services/adapter-manager that the scan recognizes, from a service root or a Core file outside server/services/, unless the file is recorded in .dependency-cruiser-known-violations.json.',
      severity: 'error',
      from: {
        path: '^ghost/core/',
        // The files service-dependencies checks, so none is recorded twice.
        pathNot: `(?!${serviceImplementations.pathNot})${serviceImplementations.path}`,
      },
      to: {
        path: `^${servicesRoot}/adapter-manager/`,
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    // Foundation constructs runtime dependencies and application composition
    // imports it to build them. Everything else receives what composition
    // builds. A type builds nothing, so type-only imports are allowed anywhere;
    // an import used only for types must be marked type-only to pass. It still
    // needs Foundation built to type-check, which pnpm lint:framework's Nx
    // check enforces.
    {
      name: 'foundation-composition-only',
      comment:
        "Only Ghost's composition in ghost/bootstrap/ and the adapter validation CLI import Foundation at runtime. Receive what bootstrap builds instead. Importing a Foundation type is allowed: mark the import type-only.",
      severity: 'error',
      from: { pathNot: ['^framework/', ...foundationComposition] },
      to: { path: foundation, dependencyTypesNot: ['type-only', 'type-import'] },
    },
    // Within bootstrap, Foundation's adapter manager is composed in one place:
    // bootstrap's adapter composition builds Ghost's configured instance.
    // Everything else uses the configured instance.
    {
      name: 'foundation-adapter-manager-composition-only',
      comment:
        "Only Ghost's adapter manager composition in ghost/bootstrap/adapters imports #foundation/adapter-manager. Use the configured instance it provides instead.",
      severity: 'error',
      from: { path: '^ghost/bootstrap/', pathNot: '^ghost/bootstrap/adapters/' },
      to: {
        path: '^#foundation/adapter-manager$|^@tryghost/foundation/adapter-manager$|^framework/foundation/(src|build)/adapter-manager/',
      },
    },
    // An alias import is labelled aliased-subpath-import; the same file reached
    // by package name or by a relative path is not.
    {
      name: 'framework-through-import-aliases',
      comment:
        'Ghost imports framework packages only through #support/* and #foundation/*: not @tryghost/support or @tryghost/foundation by name, and not framework/ by path. See framework/README.md.',
      severity: 'error',
      from: { path: '^ghost/' },
      to: {
        path: '^framework/|^@tryghost/(support|foundation)($|/)',
        dependencyTypesNot: ['aliased-subpath-import'],
      },
    },
    // ============================================================
    // ghost/shared/ — shared modules, which bootstrap starts
    // ============================================================
    // A shared module receives Ghost's runtime instances from bootstrap. It may
    // import Support, Foundation, libraries and another shared module's
    // index.ts, but nothing that builds or composes Ghost: Core, which also
    // holds the domains, and bootstrap.
    {
      name: 'shared-modules-receive-dependencies',
      comment:
        "A shared module receives config, the database, the logger and the like from bootstrap, which starts it. It must not import ghost/core/ (including its services and domains) or ghost/bootstrap/, and reaches another shared module only through that module's index.ts.",
      severity: 'error',
      from: { path: '^ghost/shared/([^/]+)/' },
      to: {
        path: '^ghost/',
        pathNot: ['^ghost/shared/$1/', '^ghost/shared/[^/]+/index\\.ts$'],
      },
    },
    // Only bootstrap, and other shared modules, import a shared module at
    // runtime. Everything else receives its public interface from boot, and
    // may import its types.
    {
      name: 'shared-modules-started-by-bootstrap',
      comment:
        "Only ghost/bootstrap/ and other shared modules import a shared module at runtime. Receive the module's public interface from boot instead, or import its types with `import type`.",
      severity: 'error',
      from: { path: '^ghost/', pathNot: '^ghost/(bootstrap|shared)/' },
      to: {
        path: [
          '^ghost/shared/',
          // Better Auth's module root, a shared module still in Core. PLA-704
          // moves it to ghost/shared/better-auth/, which the line above covers.
          '^ghost/core/server/auth/better-auth/index\\.ts$',
        ],
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    // A shared module's index.ts is its public interface; the rest of the
    // folder is private, to runtime and type imports alike.
    {
      name: 'shared-modules-through-index',
      comment:
        "Code outside a shared module reaches it only through its index.ts, its public interface. The module's other files are private; export what you need from index.ts instead.",
      severity: 'error',
      from: { pathNot: '^ghost/shared/' },
      to: {
        path: '^ghost/shared/[^/]+/',
        pathNot: '^ghost/shared/[^/]+/index\\.ts$',
      },
    },
    // Shared modules and bootstrap are Ghost's server. A client gets what it
    // needs from a shared module over a boundary, whose types belong in a
    // contract (contracts/README.md), so type-only imports are rejected too.
    {
      name: 'clients-not-shared-modules-or-bootstrap',
      comment:
        'Code in clients/ must not import ghost/shared/ or ghost/bootstrap/, types included. Define a type a client shares with the server in a contract under contracts/.',
      severity: 'error',
      from: { path: '^clients/' },
      to: { path: '^ghost/(shared|bootstrap)/' },
    },
    {
      name: 'define-module-in-shared-roots',
      comment:
        "Only a shared module's root, ghost/shared/<name>/index.ts, calls defineModule. Ghost's services use defineService. Importing its types is allowed: mark the import type-only.",
      severity: 'error',
      from: {
        path: '^ghost/',
        pathNot: [
          '^ghost/shared/[^/]+/index\\.ts$',
          // Better Auth is a shared module still in Core. PLA-704 removes this
          // exception when it moves the directory to ghost/shared/better-auth/.
          '^ghost/core/server/auth/better-auth/index\\.ts$',
        ],
      },
      to: {
        path: '^#support/module$|^@tryghost/support/module$|^framework/support/(src|build)/module/',
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    // ============================================================
    // framework/ — independent of the application it serves
    // ============================================================
    // Import aliases such as #support/* are Ghost's, declared in ghost/package.json.
    // Framework code cannot resolve them, so they appear as unresolved specifiers.
    // These rules cover framework source and tests, type-only imports included.
    // Contracts describe Ghost's boundaries, so framework code does not import
    // them either. Nothing needs to yet; lift that part of the rule if a real
    // use case is found.
    {
      name: 'framework-not-application',
      comment:
        "Framework code must not import Ghost application code or contracts: nothing from ghost/, clients/ or contracts/, by path or by package name, and none of Ghost's # import aliases.",
      severity: 'error',
      from: { path: '^framework/' },
      to: {
        path: [
          '^(ghost|clients|contracts)/',
          '^#',
          ...[...applicationPackages, ...contractPackages].map((name) => `^${escape(name)}($|/)`),
        ],
      },
    },
    {
      name: 'support-not-foundation',
      comment:
        'Support must not depend on Foundation. Code that constructs runtime dependencies for injection belongs in Foundation; application composition passes what it builds to the code that needs it.',
      severity: 'error',
      from: { path: '^framework/support/' },
      to: { path: foundation },
    },
    // Support is imported and used directly, so it must hold no application
    // state and do no I/O of its own. This names the known instances and I/O
    // modules of docs/practices/dependencies.md; review covers the rest, such
    // as state a module keeps. Time and randomness are not application state.
    {
      name: 'support-no-instances',
      comment:
        'Support source must not import what holds application state or does I/O: logging, metrics, outbound HTTP, translations, files, the operating system, processes or the network. The caller passes it in instead. See docs/practices/dependencies.md.',
      severity: 'error',
      from: { path: '^framework/support/src/' },
      to: {
        path: [
          '^(node:)?(fs|fs/promises|os|net|dns|dns/promises|http|https|http2|tls|dgram|child_process|cluster|worker_threads)$',
          ...[
            'fs-extra',
            '@tryghost/logging',
            '@tryghost/metrics',
            '@tryghost/request',
            'got',
            '@tryghost/i18n',
            'glob',
            '@tryghost/zip',
            'gscan',
          ].map(npm),
        ],
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    // ============================================================
    // contracts/ — formats, types and validation only
    // ============================================================
    // Ghost Core may import a contract anywhere, so a contract's own imports
    // decide what that lets in. Node built-ins are left to the next rule.
    {
      name: 'contracts-only-contracts-and-allowed-libraries',
      comment:
        "Contract source may import only contracts and the third-party libraries listed here: nothing from ghost/, clients/, framework/ or packages/, by path or by @tryghost/* name, and none of Ghost's # import aliases. Adding a library to this list is a review decision about what every importer of a contract loads.",
      severity: 'error',
      from: { path: '^contracts/[^/]+/src/' },
      to: {
        dependencyTypesNot: ['core'],
        pathNot: [
          '^contracts/',
          '(^|/)node_modules/zod/', // Schema construction and validation.
          '(^|/)node_modules/jose/', // JWS signing and verification of app identity.
          '(^|/)node_modules/libphonenumber-js/', // Phone number parsing and validation.
        ],
      },
    },
    // Built-ins are allowed by name, not banned by name. A denylist of
    // built-ins that do I/O leaked twice (os, then v8), and Node keeps adding
    // built-ins. Contracts also run in browsers, where no Node built-in
    // exists, so a new one should be reviewed before it is allowed.
    {
      name: 'contracts-only-allowed-builtins',
      comment:
        "Contract source may import only the Node built-ins listed here. Allowing another is a review decision: a contract holds formats, types and validation only, with no I/O or process configuration, and also runs in browsers. createRequire assigned to a name other than require is not visible to the scan, so a call such as load('fs') through it is not caught; do not do that.",
      severity: 'error',
      from: { path: '^contracts/[^/]+/src/' },
      to: {
        dependencyTypes: ['core'],
        pathNot: [
          // createRequire, to lazy-load phone metadata in metafield-types on Node. The scan
          // drops the node: prefix, so Oxlint's unicorn/prefer-node-protocol requires it.
          '^module$',
        ],
      },
    },
    // ============================================================
    // shared/ must not require server/* or frontend/*
    // ============================================================
    {
      name: 'shared-not-server-or-frontend',
      comment: 'Invalid require of core/server or core/frontend from core/shared.',
      severity: 'error',
      from: { path: '^ghost/core/shared/' },
      to: { path: '^ghost/core/(server|frontend)/' },
    },
    // Config schema files describe shapes: they know feature names, not feature code.
    {
      name: 'config-schema-zod-only',
      comment:
        'Files in core/shared/config/schema/ may import only zod and each other. See core/shared/config/SCHEMA.md.',
      severity: 'error',
      from: { path: '^ghost/core/shared/config/schema/' },
      to: {
        pathNot: ['^ghost/core/shared/config/schema/', '(^|/)node_modules/zod/|^zod$'],
      },
    },
    // ============================================================
    // Frontend must not require server/models directly
    // ============================================================
    {
      name: 'frontend-not-server-models',
      comment:
        'Invalid require of core/server/models from core/frontend. Fetch content through the public Content API (api.postsPublic / api.pagesPublic), injected via core/frontend/services/proxy — not the model layer directly. See #28420.',
      severity: 'error',
      from: { path: '^ghost/core/frontend/' },
      to: { path: '^ghost/core/server/models/' },
    },
    // ============================================================
    // Frontend must cross to server only via proxy (with allowlist)
    // ============================================================
    {
      name: 'frontend-to-server-via-proxy-only',
      comment:
        'Invalid require of core/server from core/frontend. Cross only via the proxy seam (core/frontend/services/proxy.js).',
      severity: 'error',
      from: {
        path: '^ghost/core/frontend/',
        // Adding files to this list is an anti-pattern
        // Goal: Work down until only proxy.js remains
        pathNot: [
          // The sanctioned seam.
          '^ghost/core/frontend/services/proxy\\.js$',

          // Composition root wiring (less wrong).
          '^ghost/core/frontend/web/site\\.js$',
          '^ghost/core/frontend/web/middleware/frontend-caching\\.js$',
          '^ghost/core/frontend/web/middleware/handle-image-sizes\\.js$',
          '^ghost/core/frontend/web/routers/link-redirects\\.js$',
          '^ghost/core/frontend/apps/private-blogging/lib/router\\.js$',
        ],
      },
      to: { path: '^ghost/core/server/' },
    },
    // ============================================================
    // Server must not require frontend (with allowlist)
    // ============================================================
    {
      name: 'server-not-frontend',
      comment:
        'Invalid require of core/frontend from core/server. The server must not depend on the frontend rendering layer.',
      severity: 'error',
      from: {
        path: '^ghost/core/server/',
        // Adding files to this list is an anti-pattern
        // Goal: Work down until the list is empty
        pathNot: [
          // Composition root: mounts the frontend Express app onto the server (less wrong).
          '^ghost/core/server/web/parent/frontend\\.js$',

          // Leak: route-settings reaches into the frontend routing config for QUERY/TAXONOMIES (fix first — config should be injected, see the in-file TODO).
          '^ghost/core/server/services/route-settings/validate\\.js$',
          '^ghost/core/server/services/route-settings/activation-bridge\\.ts$',
        ],
      },
      to: { path: '^ghost/core/frontend/' },
    },

    // ============================================================
    // Core loads sharp only through @tryghost/image-transform
    // ============================================================
    {
      name: 'core-sharp-via-image-transform',
      comment:
        'Invalid import of sharp from ghost. Use getSharp() from @tryghost/image-transform, which restricts the image decoders before anything is decoded.',
      severity: 'error',
      from: { path: '^ghost/core/' },
      to: { path: '(^|/)node_modules/sharp/', dependencyTypesNot: ['type-only'] },
    },
    // ============================================================
    // Better Auth's root entry point loads its full build, Kysely adapter included
    // ============================================================
    {
      name: 'core-better-auth-via-subpaths',
      comment:
        "Invalid import of a value from the root of better-auth, which loads its Kysely adapter that Ghost doesn't use. Import it from a subpath, such as better-auth/api or @better-auth/core/context.",
      severity: 'error',
      from: { path: '^ghost/core/' },
      to: {
        path: '(^|/)node_modules/better-auth/dist/index\\.mjs$',
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },

    // ============================================================
    // clients/ — shade/ is the foundation; must not depend on higher layers
    // ============================================================
    {
      name: 'shade-is-leaf',
      comment: 'shade/ must not depend on admin-x-framework. It is the foundation layer.',
      severity: 'error',
      from: { path: '^clients/shade/' },
      to: { path: '^@tryghost/admin-x-framework($|/)|^clients/admin-x-framework/' },
    },
    // ============================================================
    // clients/ — admin-x-framework/ must not depend on feature apps
    // ============================================================
    {
      name: 'framework-not-feature-apps',
      comment:
        'admin-x-framework/ must not depend on feature apps (activitypub). The framework layer sits below the feature layer.',
      severity: 'error',
      from: { path: '^clients/admin-x-framework/' },
      to: { path: '^@tryghost/activitypub($|/)|^clients/activitypub/' },
    },
    // ============================================================
    // clients/ — public UMD apps must not depend on admin-only libraries
    // ============================================================
    {
      name: 'public-apps-not-admin-libs',
      comment:
        'Public UMD apps (portal, comments-ui, etc.) must not depend on admin-only libraries (shade, admin-x-framework).',
      severity: 'error',
      from: {
        path: '^clients/(portal|comments-ui|signup-form|sodo-search|announcement-bar|admin-toolbar)/',
      },
      to: { path: '^@tryghost/(shade|admin-x-framework)($|/)|^clients/(shade|admin-x-framework)/' },
    },
    {
      name: 'public-apps-not-field-rules',
      comment:
        "Public UMD apps load on every page view of a site, so they draw custom fields from @tryghost/metafield-types/structure rather than loading the package root's value rules, which carry zod and libphonenumber-js. Types from the root are fine.",
      severity: 'error',
      from: {
        path: '^clients/(portal|comments-ui|signup-form|sodo-search|announcement-bar|admin-toolbar)/',
        // Tests are not bundled, so they may load the value rules.
        pathNot: ['^clients/[^/]+/test/', '\\.test\\.[cm]?[jt]sx?$'],
      },
      to: {
        path: '^@tryghost/metafield-types$|^contracts/metafield-types/(src|build)/index\\.(ts|js)$|^libphonenumber-js($|/)|(^|/)node_modules/libphonenumber-js/',
        dependencyTypesNot: ['type-only', 'type-import'],
      },
    },
    // ============================================================
    // clients/ — admin is an app, not a library
    // ============================================================
    {
      name: 'admin-is-app',
      comment:
        'No sibling app or library may depend on @tryghost/admin - whether by package specifier or by relative reach-in. Admin sits at the top of the layer stack.',
      severity: 'error',
      from: { path: '^clients/', pathNot: '^clients/admin/' },
      to: { path: '^@tryghost/admin($|/)|^clients/admin/' },
    },
    // ============================================================
    // clients/ — test data must not reach production source
    // ============================================================
    {
      name: 'no-test-data-in-production-source',
      comment:
        'App source must not import @tryghost/test-data. Only the ./selectors/* subpath is allowed, and only for testids — product copy is declared in the component that renders it. Tests, fixtures, and test utilities are exempt.',
      severity: 'error',
      from: {
        path: '^clients/[^/]+/src/',
        pathNot: ['\\.test\\.[^/]+$', '(^|/)__fixtures__/', '(^|/)__test-utils__/'],
      },
      to: {
        // The root entry resolves to the workspace source; the subpaths stay
        // unresolved specifiers. Both shapes are matched.
        path: '^(?:@tryghost/test-data($|/)|packages/testing/test-data/)',
        pathNot: ['^@tryghost/test-data/selectors/', '^packages/testing/test-data/src/selectors/'],
      },
    },
    // ============================================================
    // clients/admin — domains cross into each other only via api.ts
    // ============================================================
    {
      name: 'admin-domains-cross-via-api-only',
      comment:
        "A domain folder in clients/admin/src may import a different domain only through that domain's public surface (its api.ts). Deep imports couple domains to each other's internals. In-app imports use the @/ alias, which the cruiser sees as an unresolved @/-prefixed specifier; both that shape and resolved relative paths are matched. Test files are exempt.",
      severity: 'error',
      from: {
        path: '^clients/admin/src/(members|settings|analytics|posts|tags|comments|automations|onboarding|whats-new|editor)/',
        pathNot: ['\\.test\\.(ts|tsx)$'],
      },
      to: {
        path: '^(?:@/|clients/admin/src/)(?:members|settings|analytics|posts|tags|comments|automations|onboarding|whats-new|editor)($|/)',
        pathNot: [
          '^(?:@/|clients/admin/src/)$1($|/)',
          '^(?:@/|clients/admin/src/)(?:members|settings|analytics|posts|tags|comments|automations|onboarding|whats-new|editor)/api(\\.ts)?$',

          // Shared-shaped modules that still live inside a domain.
          // Goal: move them under src/shared and work this list down to empty.
          '^(?:@/|clients/admin/src/)settings/components/(?:koenig-loader|error-boundary)$',
          '^(?:@/|clients/admin/src/)posts/list/post-time$',
        ],
      },
    },
    // ============================================================
    // clients/admin — the shell and layout import domains only via api.ts
    // ============================================================
    {
      name: 'admin-shell-into-domains-via-api-only',
      comment:
        'The admin shell (top-level files in clients/admin/src plus its non-domain support folders) may import a domain only through its api.ts. Same matching notes as admin-domains-cross-via-api-only. Test files are exempt.',
      severity: 'error',
      from: {
        path: '^clients/admin/src/(?:(?:layout|hooks|providers|utils|schemas)/.+|[^/]+\\.(?:ts|tsx))$',
        pathNot: ['\\.test\\.(ts|tsx)$'],
      },
      to: {
        path: '^(?:@/|clients/admin/src/)(?:members|settings|analytics|posts|tags|comments|automations|onboarding|whats-new|editor)($|/)',
        pathNot: [
          '^(?:@/|clients/admin/src/)(?:members|settings|analytics|posts|tags|comments|automations|onboarding|whats-new|editor)/api(\\.ts)?$',
        ],
      },
    },
    // ============================================================
    // clients/admin — shared/ must stay domain-free
    // ============================================================
    {
      name: 'admin-shared-no-domains',
      comment:
        'clients/admin/src/shared must not import from feature domains. Move code used by a single domain into that domain; keep shared/ generic. In-app imports use the @/ alias, which the cruiser sees as an unresolved @/-prefixed specifier.',
      severity: 'error',
      from: { path: '^clients/admin/src/shared/' },
      to: {
        path: '^(@/|clients/admin/src/)(members|settings|analytics|posts|tags|comments|automations|onboarding|whats-new|editor|layout)($|/)',
      },
    },
  ],
  options: {
    // Read imports from the TypeScript source rather than the compiled output,
    // where type-only imports are gone, so rules can cover types too. A rule
    // that concerns runtime dependencies only excludes them with
    // dependencyTypesNot.
    tsPreCompilationDeps: true,
    // Resolve public package exports to authored workspace source when available.
    // `pnpm gx services verify` also resolves them to built output, the files Ghost
    // loads at runtime, so an allowance must hold for both.
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: [
        ...(process.env.GHOST_DEPENDENCY_RESOLUTION === 'built' ? [] : ['source']),
        'import',
        'require',
        'node',
        'default',
      ],
    },
    reporterOptions: {
      err: { showExternalModulesUnresolved: true },
      markdown: { showExternalModulesUnresolved: true },
    },
    // Use the CLI's supported resolver hook to inspect authored TypeScript,
    // even when build:tsc has emitted adjacent JavaScript.
    webpackConfig: { fileName: './tools/scripts/ci/service-dependency-resolver.mjs' },
    // Keep incoming edges to built packages visible without scanning their output.
    doNotFollow: {
      path: [
        'node_modules',
        '^(?!ghost/core/server/services/)(clients|ghost|packages|contracts|koenig|framework)/.*/(build|built|dist)/',
      ],
    },
    // Skip our own tests and emitted companions. All source inside services stays visible:
    // a nested directory name must not hide a production dependency. Framework
    // and client tests stay visible too: framework tests must not depend on the
    // application, and client tests must not import the server.
    exclude: {
      path: [
        '^(?!ghost/core/server/services/)(ghost|packages)/.*/(coverage|coverage-next)/',
        // Shared modules and bootstrap are scanned whole: a test/ folder there is
        // still a file a client or another module could import.
        '^(?!ghost/core/server/services/|ghost/shared/|ghost/bootstrap/)(ghost|packages)/.*/test/',
        '^clients/.*/(coverage|coverage-next)/',
        // Contract tests stay visible, so framework-not-application sees an
        // import of one. The contract rules check only contract source.
        '^(framework|contracts)/[^/]+/coverage/',
        ...sourceExclusions(__dirname),
      ],
    },
  },
};

// dependency-cruiser rejects configuration keys it does not know, so the lists
// other tools read are properties its validation does not see.
Object.defineProperties(module.exports, {
  serviceDependencyAllowlist: { value: serviceDependencyAllowlist },
  specialistDependencies: { value: specialistDependencies },
  serviceDependencyDecisions: { value: serviceDependencyDecisions },
  typesOnlyPackages: { value: typesOnlyPackages },
});
