import type { Knex } from 'knex';
import type { CsvField } from '@tryghost/metafield-csv';
import { CUSTOM_NAMESPACE } from '@tryghost/metafield-types/identity';
import {
  type MemberMetafieldValues,
  type MemberDefinitions,
  type PlannedWrite,
} from '../../members-metafields';
import MembersCSVImporter, {
  type MembersRepository,
  type GiftService,
  type EmailNotifications,
  type Tier,
  type MetafieldsImport,
  type FailureReporter,
} from './import/importer';
import readMemberRows from './import/reader';
import { importLabelSchema, type ImportLabel } from './import/row';
import { createRowSpool } from './import/spool';
import type MembersImportJob from '../jobs/members-import-job';
import { tracer } from '../../../lib/tracing';
import { importExportTracking } from './tracking';
import { isUniqueViolation } from '../../../lib/db-errors';
import MembersCSVExporter, { type ExportOptions } from './export/exporter';

/** An import is Ghost's own work, which reaches every field whoever started it. */
const INTERNAL = { kind: 'internal' } as const;

const MembersCSVImporterStripeUtils = require('./import/stripe-utils');
const db = require('../../../data/db');
const models = require('../../../models');
const logging = require('@tryghost/logging');
const sentry = require('../../../../shared/sentry');

// The raw collaborators the members service hands the import composition root, before
// they are adapted into the ports the importer declares. The members repository is the
// importer's aggregate minus the import label, which the root folds in itself.
interface ImporterServices {
  knex: Knex;
  getMembersRepository(): Promise<Omit<MembersRepository, 'findOrCreateLabel'>>;
  getDefaultTier(): Promise<Tier>;
  getTierByName(name: string): Promise<Tier | null>;
  getGiftService(): {
    reassignRedeemer(input: {
      giftId: string;
      memberId: string;
      transacting?: Knex.Transaction;
    }): Promise<void>;
  };
  sendEmail: EmailNotifications['send'];
  urlFor(type: string, data: unknown, absolute: boolean): string;
  dispatchJob(job: MembersImportJob): Promise<void>;
  getTimezone(): string;
  getInlineThreshold(): number;
  stripeAPIService: unknown;
  productRepository: unknown;
  // The metafields services the members service hands the import composition root.
  metafields: {
    definitions: Pick<MemberDefinitions, 'browse'>;
    values: Pick<MemberMetafieldValues, 'planWrite' | 'applyImportedWrite'>;
  };
}

// The metafields services the members service hands the export composition root.
interface MetafieldsServices {
  definitions: Pick<MemberDefinitions, 'browse'>;
  values: Pick<MemberMetafieldValues, 'getValuesForMany'>;
}

// The label with this name, compared as the database compares names. On MySQL that ignores case,
// as a member save does when it looks up the labels it names, so a label differing only in case is
// the one found.
async function findLabel(name: string): Promise<ImportLabel | null> {
  const label = await models.Label.findOne({ name });
  return label ? importLabelSchema.parse(label.toJSON()) : null;
}

async function findOrCreateLabel(name: string, options: object): Promise<ImportLabel> {
  const existing = await findLabel(name);
  if (existing) {
    return existing;
  }
  try {
    return importLabelSchema.parse((await models.Label.add({ name }, options)).toJSON());
  } catch (error) {
    // Another import that started in the same minute inserted the label after the lookup. Its
    // insert can break either unique column, the name or the slug made from it, so the label is
    // found by name rather than by which column refused this one.
    if (!isUniqueViolation(error)) {
      throw error;
    }
    const created = await findLabel(name);
    if (!created) {
      throw error;
    }
    return created;
  }
}

// Build the members CSV importer. This is the composition root: today's models and
// services are wired behind the collaborators the importer declares, one per
// concern, so nothing Bookshelf-shaped leaks into the import service itself.
export function makeImporter(deps: ImporterServices) {
  // The members repository resolves asynchronously and is stable once ready, so
  // cache the promise and reuse it across every call the import makes.
  let membersRepositoryPromise: Promise<Omit<MembersRepository, 'findOrCreateLabel'>> | undefined;
  const getMembersRepository = () => (membersRepositoryPromise ??= deps.getMembersRepository());

  // The members aggregate, plus the import label folded in so the label
  // (member-tagging data) does not need a source of its own.
  const members: MembersRepository = {
    get: async (query, options) => (await getMembersRepository()).get(query, options),
    create: async (values, options) => (await getMembersRepository()).create(values, options),
    update: async (values, options) => (await getMembersRepository()).update(values, options),
    getCustomerIdByEmail: async (email) =>
      (await getMembersRepository()).getCustomerIdByEmail(email),
    linkStripeCustomer: async (link, options) =>
      (await getMembersRepository()).linkStripeCustomer(link, options),
    findOrCreateLabel,
  };

  // The completion email: its recipient, links and delivery in one collaborator.
  const email: EmailNotifications = {
    send: deps.sendEmail,
    getDefaultRecipient: async () => (await models.User.getOwnerUser()).get('email'),
    links: {
      siteUrl: () => new URL(deps.urlFor('home', null, true)),
      membersUrl: (labelSlug?: string) => {
        const url = new URL('members', deps.urlFor('admin', null, true));
        if (labelSlug) {
          url.searchParams.set('label', labelSlug);
        }
        return url;
      },
    },
  };

  // Gifts is initialised at boot and always present at request time; the getter
  // resolves it lazily so the ready service is picked up whenever a row uses it.
  const gifts: GiftService = {
    reassignRedeemer: (giftId, memberId, options) =>
      deps.getGiftService().reassignRedeemer({
        giftId,
        memberId,
        transacting: options.transacting,
      }),
  };

  const metafields: MetafieldsImport<PlannedWrite> = {
    // Only the publisher's own fields: a file exported and imported again must not rewrite
    // the values another namespace's owner keeps.
    activeFields: async () =>
      deps.metafields.definitions.browse({ namespace: CUSTOM_NAMESPACE }, INTERNAL),
    planWrite: (values) => deps.metafields.values.planWrite(values, INTERNAL),
    applyWrite: (memberId, plan, executor) =>
      deps.metafields.values.applyImportedWrite(memberId, plan, executor),
  };

  // The import job never rejects, so the jobs service never sees its failures, and the
  // inline path's bookkeeping failures never reach the request: a throw here would be
  // seen by nobody.
  const report: FailureReporter = (error) => {
    try {
      logging.error(
        { event: { name: 'members.import.error' }, err: error },
        '[Background Job] members-import error',
      );
      sentry.captureException(error);
    } catch {
      // Callers report from catch and finally blocks, so this must not throw.
    }
  };

  return new MembersCSVImporter({
    knex: deps.knex,
    readRows: readMemberRows,
    spool: createRowSpool(
      require('../../../../legacy-registry/adapter-manager')
        .getAdapterManager()
        .getAdapter('storage:imports'),
    ),
    members,
    tiers: {
      getDefault: deps.getDefaultTier,
      getByName: deps.getTierByName,
    },
    stripe: new MembersCSVImporterStripeUtils({
      stripeAPIService: deps.stripeAPIService,
      productRepository: deps.productRepository,
    }),
    gifts,
    metafields,
    email,
    report,
    dispatchJob: deps.dispatchJob,
    getTimezone: deps.getTimezone,
    getInlineThreshold: deps.getInlineThreshold,
    tracking: importExportTracking(tracer),
  });
}

// Build the members CSV exporter. The same composition root from the other direction:
// knex and the filtered member reads are wired here, and the metafields definitions and
// values services are injected (boot builds them before this one).
export function makeExporter({
  definitions,
  values,
}: MetafieldsServices): (options?: ExportOptions) => Promise<NodeJS.ReadableStream> {
  const exporter = new MembersCSVExporter({
    knex: db.knex,

    members: {
      canReadFilteredBatches: (options) => models.Member.canOptimizeFreeSubscriberFilter(options),
      findFilteredIds: async (options) => {
        const page = await models.Member.findPage({
          ...options,
          withRelated: [],
          columns: ['id'],
          limit: 'all',
        });
        return page.data.map((member: { id: string }) => member.id);
      },
      openFilteredBatchReader: async (options, transacting) => {
        const activeNewsletterIds = await models.Member.activeNewsletterIds(transacting);
        const filterOptions = models.Member.filterOptions(
          { ...options, transacting, activeNewsletterIds },
          'findPage',
        );
        const filter = await models.Member.resolveFilter(filterOptions);
        const query: Knex.QueryBuilder = filter.query();
        return (columns, limit, afterId) => {
          const batch = query.clone();
          if (afterId !== undefined) {
            batch.where('members.id', '>', afterId);
          }
          return batch
            .select(columns.map((column) => `members.${column}`))
            .orderBy('members.id')
            .limit(limit);
        };
      },
    },

    metafields: {
      // Boot builds the definitions and values services before this one, so they
      // are always present -- no not-initialised state to guard.
      // The same fields the import reads back.
      activeDefinitions: async (): Promise<CsvField[]> =>
        definitions.browse({ namespace: CUSTOM_NAMESPACE }, INTERNAL),
      valuesForMembers: (memberIds, executor) =>
        values.getValuesForMany(memberIds, INTERNAL, executor),
    },

    tracking: importExportTracking(tracer),
  });

  return (options = {}) => exporter.export(options);
}
