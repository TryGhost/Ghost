import moment from 'moment-timezone';
import buildImportEmail, { type EmailLinks } from './completion-email';
import { stripFormulaGuard } from '../csv';
import { fieldValuesFromCsvRow, type CsvField } from '@tryghost/metafield-csv';
import { z } from 'zod';
import type { Knex } from 'knex';
import type { MemberImportRow, ImportErrorRow, ImportLabel, Label } from './row';
import type { RowSpool } from './spool';
import MembersImportJob from '../../jobs/members-import-job';
import type { ImportAttempt, ImportExportTracking } from '../tracking';

const metrics = require('@tryghost/metrics');
const errors = require('@tryghost/errors');
const logging = require('@tryghost/logging');
const tpl = require('@tryghost/tpl');

// The members CSV importer, sliced into one concern per method. Two entry points by
// design: importCSV decides inline-vs-deferred by load, since a large import must not
// hold a request open; importInline always runs now, for callers with no request to
// protect (the Revue data import). The kernel takes a plain MemberImportRow array -- the
// CSV reader and the deferred spool both produce one -- so a test can drive it from a
// literal array. Collaborators are injected one per concern; knex is first-class, and no
// Bookshelf model is referenced below the boundary that owns it.

// The import service's arguments, built by the endpoint from the request frame.
// requestUserEmail is null when the request carried no user, so the deferred path falls
// back to the site owner.
export interface ImportRequest {
  filePath: string;
  mapping?: Record<string, string>;
  extraLabels?: Label[];
  requestUserEmail: string | null;
}

interface VerificationTrigger {
  testImportThreshold(): Promise<void>;
}

// A tier, narrowed to the id the import reads off it.
export interface Tier {
  id: { toString(): string };
}

// A member model, narrowed to what the import loop touches. Relations are loaded
// via withRelated before the loop reads them, so related() is treated as present.
interface MemberModel {
  id: string;
  name: string;
  note: string;
  related(relation: string): {
    toJSON(): Array<{ name: string; status?: string }>;
    length: number;
  };
}

// Reads a source into import rows. The CSV reader is the only implementation today;
// a test can inject one that returns a fixed rows array with no file involved.
type ReadRows = (path: string, mapping?: Record<string, string>) => Promise<MemberImportRow[]>;

// The members aggregate: the one thing the import writes. Its methods are the
// member operations a row performs, plus finding or creating the import label, which
// is a member-tagging concern rather than a store of its own. Hides the Member and
// Label models behind the shape the import needs.
export interface MembersRepository {
  get(data: { email: string } | { id: string }, options: object): Promise<MemberModel | null>;
  create(values: object, options: object): Promise<MemberModel>;
  update(values: object, options: object): Promise<MemberModel>;
  getCustomerIdByEmail(email: string): Promise<string | undefined>;
  linkStripeCustomer(
    data: { customer_id: string; member_id: string },
    options: object,
  ): Promise<void>;
  // The label with this name, created if no label has it yet. Another import that started in the
  // same minute can create it between the lookup and the insert, and then that label is the one
  // returned.
  findOrCreateLabel(name: string, options: object): Promise<ImportLabel>;
}

// Tiers: the tier catalog, an aggregate of its own, consulted to resolve the
// default tier and a tier a row names.
interface TiersRepository {
  getDefault(): Promise<Tier>;
  getByName(name: string): Promise<Tier | null>;
}

// Stripe: the external subscription work a row with Stripe data triggers.
interface StripeSubscriptions {
  forceStripeSubscriptionToProduct(
    args: { customer_id: string; product_id?: string },
    options: object,
  ): Promise<{ isNewStripePrice: boolean; stripePriceId: string }>;
  archivePrice(stripePriceId: string): Promise<void>;
}

// Gifts: reassigning a redeemed gift to the imported member.
export interface GiftService {
  reassignRedeemer(
    giftId: string,
    memberId: string,
    options: { transacting?: Knex.Transaction },
  ): Promise<void>;
}

// The completion email concern: who it goes to, the links it carries, and sending
// it. The default recipient is the site owner, used when the request had no user.
export interface EmailNotifications {
  send(options: object): Promise<unknown>;
  getDefaultRecipient(): Promise<string>;
  links: EmailLinks;
}

// Must not throw: it is called from catch and finally blocks that exist to stop an error
// escaping.
export type FailureReporter = (error: unknown) => void;

// The metafields collaborator as the import needs it. activeFields is the field set a
// metafields.* column is read against, empty when the feature is off; planWrite
// validates a row's values (throwing so the row fails whole) and applyWrite persists
// them, touching only the parts the row named, both on the row's transaction. A plan is
// opaque to the import, which only hands what planWrite made to applyWrite, so its type is
// whatever the collaborator's is.
export interface MetafieldsImport<Plan> {
  activeFields(): Promise<CsvField[]>;
  planWrite(values: Record<string, unknown>): Promise<Plan[]>;
  applyWrite(memberId: string, plan: Plan[], executor: Knex.Transaction): Promise<void>;
}

// The collaborators the import depends on, one per concern.
interface ImporterDeps<Plan> {
  knex: Knex;
  readRows: ReadRows;
  spool: RowSpool;
  members: MembersRepository;
  tiers: TiersRepository;
  stripe: StripeSubscriptions;
  gifts: GiftService;
  metafields: MetafieldsImport<Plan>;
  email: EmailNotifications;
  report: FailureReporter;
  dispatchJob: (job: MembersImportJob) => Promise<void>;
  getTimezone: () => string;
  getInlineThreshold: () => number;
  tracking: ImportExportTracking;
}

// The values built for one row and handed to the members repository. Indexed off
// MemberImportRow so a change to the import schema surfaces here: rename or retype a
// field the kernel writes and this stops compiling until the mapping is updated. name
// and note may be replaced with the existing member's values (both strings, already in
// range); created_at may be clamped to now when the row dates a member in the future;
// newsletters is opaque ORM relation JSON, an honest unknown at the model boundary.
interface MemberImportValues {
  email: MemberImportRow['email'];
  name: MemberImportRow['name'];
  note: MemberImportRow['note'];
  subscribed: MemberImportRow['subscribed'];
  created_at: MemberImportRow['created_at'] | Date;
  labels: Label[];
  newsletters?: unknown;
}

// The label is absent when nothing imported, so the publisher isn't sent to a list of members
// that is empty. The label itself is still there: the import created it before its first row.
// It isn't deleted afterwards, as another import that started in the same minute may have found
// it and not attached it yet, and deleting it would fail that import's next row.
interface ImportResult {
  imported: number;
  errors: ImportErrorRow[];
  importLabel?: ImportLabel;
}

interface PreparedRun {
  defaultTier: Tier;
  activeMetafields: CsvField[];
  importLabel: ImportLabel;
  extraLabels: Label[];
}

interface WrittenRows {
  imported: number;
  errors: ImportErrorRow[];
  archivableStripePriceIds: string[];
}

// What the domain service returns: an import that ran inline carries its stats and
// label for the response; a deferred one carries only the size accepted, because
// the work -- and its email -- finishes after the request is answered.
export type ImportOutcome =
  | { deferred: false; originalImportSize: number; result: ImportResult }
  | { deferred: true; originalImportSize: number };

const messages = {
  freeMemberNotAllowedImportTier: 'You cannot import a free member with a specified tier.',
  invalidImportTier: '"{tier}" is not a valid tier.',
  giftCannotCombineWithImportTier: 'Cannot specify both gift_id and import_tier.',
  giftCannotCombineWithComplimentary: 'Cannot specify both gift_id and complimentary_plan.',
  giftReassignFailed: 'Failed to reassign gift to member.',
  metafieldWriteFailed: 'Failed to save the custom field values for this member.',
  memberChangedDuringImport:
    'The member with this email was changed while the row was imported. Import the row again.',
  paddedEmailConflict:
    'Two members have this email, one with spaces around it. Review both members and resolve the email conflict before importing this row again.',
};

// Columns whose presence makes a row slow to import (they reach out to Stripe), so
// a file carrying any of them is deferred regardless of size. The routing decision
// only ever sees the boolean this produces, never the column names themselves.
const EXPENSIVE_COLUMNS = ['stripe_customer_id'];

// The context each repository call runs under: the import identifies itself, and a
// created member is additionally flagged as imported so downstream hooks can tell.
const IMPORT_CONTEXT = { importer: true };
const CREATE_CONTEXT = { import: true };

// How many times a row looks up the member with its email before the row fails. It only
// looks again when another request moves the email to or from a member between the lookup
// and the lock, in the moment between the two.
const MEMBER_LOOKUP_ATTEMPTS = 3;

// The import label members are tagged with, named for the request time. Shared by
// the kernel (the label) and the deferred email (the error CSV filename).
function buildImportLabelName(timezone: string): string {
  return `Import ${moment().tz(timezone).format('YYYY-MM-DD HH:mm')}`;
}

function hasExpensiveColumns(rows: MemberImportRow[]): boolean {
  return rows.some((row) => EXPENSIVE_COLUMNS.some((column) => !!row[column]));
}

// The routing decision, in terms it can reason about without knowing what a member
// or a Stripe customer is: an empty or small, cheap file imports inline (an empty
// one simply imports nothing); a large one, or one carrying expensive columns, is
// too slow to hold a request open, so it is deferred to a background job.
function canImportInline(rowCount: number, expensive: boolean, inlineThreshold: number): boolean {
  return rowCount <= inlineThreshold && !expensive;
}

class MembersCSVImporter<Plan> {
  private _knex: Knex;
  private _readRows: ReadRows;
  private _spool: RowSpool;
  private _members: MembersRepository;
  private _tiers: TiersRepository;
  private _stripe: StripeSubscriptions;
  private _gifts: GiftService;
  private _metafields: MetafieldsImport<Plan>;
  private _email: EmailNotifications;
  private _report: FailureReporter;
  private _dispatchJob: (job: MembersImportJob) => Promise<void>;
  private _getTimezone: () => string;
  private _getInlineThreshold: () => number;
  private _tracking: ImportExportTracking;

  constructor({
    knex,
    readRows,
    spool,
    members,
    tiers,
    stripe,
    gifts,
    metafields,
    email,
    report,
    dispatchJob,
    getTimezone,
    getInlineThreshold,
    tracking,
  }: ImporterDeps<Plan>) {
    this._knex = knex;
    this._readRows = readRows;
    this._spool = spool;
    this._members = members;
    this._tiers = tiers;
    this._stripe = stripe;
    this._gifts = gifts;
    this._metafields = metafields;
    this._email = email;
    this._report = report;
    this._dispatchJob = dispatchJob;
    this._getTimezone = getTimezone;
    this._getInlineThreshold = getInlineThreshold;
    this._tracking = tracking;
  }

  async importCSV(
    request: ImportRequest,
    verificationTrigger: VerificationTrigger,
  ): Promise<ImportOutcome> {
    const rows = await this._readRows(request.filePath, request.mapping);
    const labelName = buildImportLabelName(this._getTimezone());
    const extraLabels = request.extraLabels ?? [];

    if (canImportInline(rows.length, hasExpensiveColumns(rows), this._getInlineThreshold())) {
      const result = await this._tracking.import('inline', (attempt) =>
        this.importRows(attempt, rows, labelName, extraLabels, verificationTrigger),
      );
      return { deferred: false, originalImportSize: rows.length, result };
    }

    await this.deferImport(rows, {
      labelName,
      extraLabels,
      requestUserEmail: request.requestUserEmail,
    });
    return { deferred: true, originalImportSize: rows.length };
  }

  async importInline(
    request: ImportRequest,
    verificationTrigger: VerificationTrigger,
  ): Promise<ImportResult> {
    const rows = await this._readRows(request.filePath, request.mapping);
    const labelName = buildImportLabelName(this._getTimezone());
    return this._tracking.import('inline', (attempt) =>
      this.importRows(attempt, rows, labelName, request.extraLabels ?? [], verificationTrigger),
    );
  }

  private async deferImport(
    rows: MemberImportRow[],
    {
      labelName,
      extraLabels,
      requestUserEmail,
    }: { labelName: string; extraLabels: Label[]; requestUserEmail: string | null },
  ): Promise<void> {
    // Resolved here, not at the API boundary, so the owner lookup only runs when
    // a request without a user actually reaches the deferred path.
    const emailRecipient: string = requestUserEmail ?? (await this._email.getDefaultRecipient());
    const spoolKey = await this._spool.write(rows);

    logging.info(
      { event: { name: 'members.import.queued' }, rows: rows.length },
      'Members import queued',
    );
    try {
      await this._dispatchJob(
        new MembersImportJob({ spoolKey, labelName, extraLabels, emailRecipient }),
      );
    } catch (error) {
      // No job will ever read the rows, so they are not left behind for one.
      await this.settle(() => this._spool.remove(spoolKey));
      throw error;
    }
  }

  // The members-import job handler. Resolves in every case, as the legacy inline job did:
  // everything that can fail is already reported here, so a rejection would only make the
  // jobs service report it again, and there is no retry behind it.
  async handle(
    { spoolKey, labelName, extraLabels, emailRecipient }: MembersImportJob,
    verificationTrigger: VerificationTrigger,
  ): Promise<void> {
    // Started from a resolved promise, so a read that throws before returning one is
    // caught the same way as one that rejects.
    const read = await Promise.resolve()
      .then(() => this._spool.read(spoolKey))
      .then(
        (rows) => (rows ? { rows } : ('removed' as const)),
        (error: unknown) => ({ error }),
      );
    if (read === 'removed') {
      // The rows are only removed once the publisher has been told, so a job that runs
      // again after that has nothing left to do. Checked before the run starts so that
      // it is not recorded as one.
      logging.warn(
        { event: { name: 'members.import.already_finished' } },
        'Members import skipped: its rows were already removed',
      );
      return;
    }

    const startedAt = Date.now();
    logging.info({ event: { name: 'members.import.started' } }, 'Members import started');
    // Null until the import produces one: parsing and mapping already happened inside
    // the request, so anything failing from here is ours rather than the file's.
    let result: ImportResult | null = null;
    try {
      result = await this._tracking.import('background', async (attempt) => {
        // Thrown inside the run, so a run that can't read its rows has failed.
        if ('error' in read) {
          throw read.error;
        }
        return this.importRows(attempt, read.rows, labelName, extraLabels, verificationTrigger);
      });
    } catch (error) {
      // A run only throws before its write loop, so nothing was written.
      this._report(error);
    }

    // Whatever became of the run, the publisher hears about it. If this is what fails,
    // there is nobody left to tell but us.
    await this.settle(() =>
      this._email.send(
        buildImportEmail({
          result,
          recipient: emailRecipient,
          labelName,
          links: this._email.links,
        }),
      ),
    );
    // After the email, so a job cut short before it was sent still finds the rows.
    await this.settle(() => this._spool.remove(spoolKey));

    if (result) {
      logging.info(
        {
          event: { name: 'members.import.completed' },
          durationMs: Date.now() - startedAt,
          imported: result.imported,
          rejected: result.errors.length,
        },
        'Members import completed',
      );
    } else {
      logging.info(
        { event: { name: 'members.import.failed' }, durationMs: Date.now() - startedAt },
        'Members import failed',
      );
    }
  }

  // Only the write itself may throw. Callers rely on that to tell an import that never
  // ran from one that ran and then failed to tidy up after itself.
  private async importRows(
    attempt: ImportAttempt,
    rows: MemberImportRow[],
    labelName: string,
    extraLabels: Label[],
    verificationTrigger: VerificationTrigger,
  ): Promise<ImportResult> {
    const startedAt = Date.now();
    attempt.read(rows.length);
    const prepared = await this.prepareRun(labelName, extraLabels);
    attempt.readsFields(prepared.activeMetafields, rows);
    const written = await this.writeRows(rows, prepared);
    attempt.wrote({ imported: written.imported, rejected: written.errors.length });
    const result: ImportResult = {
      imported: written.imported,
      errors: written.errors,
      importLabel: written.imported > 0 ? prepared.importLabel : undefined,
    };

    // Bookkeeping, and the publisher's result is already in hand. Nothing below is
    // load-bearing for what they are told, so it is left to throw into one report
    // rather than each step defending itself.
    await this.settle(async () => {
      await metrics.metric('members-import', {
        imported: written.imported,
        errors: written.errors.length,
        value: Date.now() - startedAt,
      });
      await this.archiveStripePrices(written.archivableStripePriceIds);
      await verificationTrigger.testImportThreshold();
    });

    return result;
  }

  private async prepareRun(labelName: string, extraLabels: Label[]): Promise<PreparedRun> {
    return {
      defaultTier: await this._tiers.getDefault(),
      // Empty when the feature is off, so a carried-through column is dropped.
      activeMetafields: await this._metafields.activeFields(),
      // Created before any row, so every row's member save finds it and none inserts it. Every
      // import in the same minute names the same label, and if a row created it the way a member
      // save creates a label it hasn't found, the rows of two such imports could both insert it,
      // and one row would fail on the label's unique name. Last, so a run that fails to set up
      // creates no label.
      importLabel: await this._members.findOrCreateLabel(labelName, { context: IMPORT_CONTEXT }),
      extraLabels,
    };
  }

  // Must not throw: once a row has committed, an import that failed halfway is not one
  // that never ran.
  private async writeRows(rows: MemberImportRow[], prepared: PreparedRun): Promise<WrittenRows> {
    const { defaultTier, activeMetafields, importLabel } = prepared;
    const tierIdCache = new Map();
    const archivableStripePriceIds: string[] = [];
    // Names resolve against active newsletters only: an import never creates one.
    let newsletterIdByName = new Map<string, string>();
    if (rows.some((row) => row.newsletters !== undefined)) {
      const activeNewsletters = await this._knex('newsletters')
        .select('id', 'name')
        .where('status', 'active');
      newsletterIdByName = new Map(
        activeNewsletters.map((newsletter: { id: string; name: string }) => [
          newsletter.name,
          newsletter.id,
        ]),
      );
    }
    // Copied per row: the member model stamps ids and trims names onto these in
    // place, and each row runs in its own transaction that can roll back. A
    // caller can hand in a nameless label, which the model would drop anyway.
    //
    // The import label goes by name alone. A member save finds a label by its name, and given an
    // id as well, it would also write that name back onto the label with that id, undoing a rename
    // made while the import runs.
    const cloneGlobalLabels = (): Label[] => [
      { name: importLabel.name },
      ...prepared.extraLabels.map((label) => ({ ...label })).filter((label) => label.name),
    ];

    let imported = 0;
    let rollbackFailures = 0;
    let firstRollbackFailure: unknown;
    const importErrors: ImportErrorRow[] = [];
    for (const row of rows) {
      let trx: Knex.Transaction | undefined;
      try {
        if (row.gift_id) {
          if (row.import_tier) {
            throw wrapGiftError(
              new errors.DataImportError({
                message: tpl(messages.giftCannotCombineWithImportTier),
              }),
            );
          }
          if (row.complimentary_plan) {
            throw wrapGiftError(
              new errors.DataImportError({
                message: tpl(messages.giftCannotCombineWithComplimentary),
              }),
            );
          }
        }

        // Validate the row's metafield values before the transaction opens.
        // planWrite only reads, and it throws on an invalid value to fail the row
        // before any member write -- so there is no reason to hold a transaction
        // across it, and doing so would deadlock the single-connection SQLite pool.
        const metafieldPlan =
          activeMetafields.length > 0
            ? await namingTheColumn(() =>
                this._metafields.planWrite(
                  fieldValuesFromCsvRow(activeMetafields, row, stripFormulaGuard),
                ),
              )
            : [];

        const createdAt =
          row.created_at && moment(row.created_at).isAfter(moment())
            ? moment().toDate()
            : row.created_at;
        // Sending trims emails, so a padded email must find the member with the trimmed one.
        const email = row.email?.trim();
        // Falls back to the email as written, which members saved before trimming can have.
        const findByEmail = async (options: object): Promise<MemberModel | null> => {
          if (!row.email || !email) {
            return null;
          }
          const member = await this._members.get({ email }, options);
          if (row.email === email) {
            return member;
          }
          const paddedMember = await this._members.get({ email: row.email }, options);
          if (member && paddedMember && member.id !== paddedMember.id) {
            throw new errors.DataImportError({ message: tpl(messages.paddedEmailConflict) });
          }
          return member ?? paddedMember;
        };
        const memberValues: MemberImportValues = {
          email,
          name: row.name,
          note: row.note,
          subscribed: row.subscribed,
          created_at: createdAt,
          labels: [...row.labels, ...cloneGlobalLabels()],
        };
        // The member with the row's email is locked before the transaction reads anything, as
        // the member edit locks it. On MySQL, a read without a lock sees the database as it was
        // when the transaction first read anything. Without this lock, a row that waits for an
        // Admin edit to the same member replaces the custom field values from before that edit,
        // and leaves behind values the edit added. The lock reads no relations, as reading them
        // under a lock would lock the member's labels and newsletters too.
        //
        // The member is found by email before the transaction opens, then locked by id, because
        // a lock by email can deadlock on MySQL. For an email no member has, that lock also
        // covers the stretch of the email index where the email would go, so two imports adding
        // emails that sort next to each other each wait for the other to add its member. For an
        // email a member has, it locks the email before the member, the other way round from an
        // Admin edit that changes the member's email.
        //
        // If a different member has the email once the lock is held, or none does, the email
        // moved between the lookup and the lock, and the row looks it up again.
        let existingMember: MemberModel | null = null;
        for (let attempt = 1; ; attempt += 1) {
          const found = await findByEmail({});
          trx = await this._knex.transaction(undefined, { doNotRejectOnRollback: false });
          if (found) {
            await this._members.get(
              { id: found.id },
              { transacting: trx, context: IMPORT_CONTEXT, forUpdate: true },
            );
          }
          existingMember = await findByEmail({
            transacting: trx,
            context: IMPORT_CONTEXT,
            withRelated: ['labels', 'newsletters'],
          });
          if (existingMember?.id === found?.id) {
            break;
          }
          await trx.rollback();
          trx = undefined;
          if (attempt === MEMBER_LOOKUP_ATTEMPTS) {
            throw new errors.DataImportError({ message: tpl(messages.memberChangedDuringImport) });
          }
        }
        const options = { transacting: trx, context: IMPORT_CONTEXT };
        const requested = requestedNewsletters(row, newsletterIdByName);
        let member;
        if (existingMember) {
          const existingLabels = existingMember.related('labels').toJSON();
          const existingNewsletters = existingMember.related('newsletters');
          const hasActiveNewsletter = existingNewsletters
            .toJSON()
            .some((newsletter) => newsletter.status === 'active');
          // Never subscribes a member with no active newsletter. The repository keeps
          // archived subscriptions when it replaces the active ones.
          if (requested && hasActiveNewsletter) {
            memberValues.newsletters = requested;
          } else {
            if (existingNewsletters.length > 0 && memberValues.subscribed) {
              memberValues.newsletters = existingNewsletters.toJSON();
            }
            if (!existingNewsletters.length && memberValues.subscribed) {
              memberValues.subscribed = false;
            }
          }
          if (!row.name) {
            memberValues.name = existingMember.name;
          }
          if (!row.note) {
            memberValues.note = existingMember.note;
          }
          // A member saved with a padded email is given the trimmed one here. As for any
          // email change, its history records it and its Stripe customers are sent it.
          member = await this._members.update(
            {
              ...memberValues,
              labels: existingLabels.concat(memberValues.labels),
            },
            { ...options, id: existingMember.id },
          );
        } else {
          if (requested) {
            memberValues.newsletters = requested;
          }
          member = await this._members.create(
            memberValues,
            Object.assign({}, options, { context: CREATE_CONTEXT }),
          );
        }

        let importTierId;
        if (row.import_tier) {
          if (!tierIdCache.has(row.import_tier)) {
            const tier = await this._tiers.getByName(row.import_tier);
            tierIdCache.set(row.import_tier, tier ? tier.id.toString() : null);
          }
          importTierId = tierIdCache.get(row.import_tier);
          if (!importTierId) {
            throw new errors.DataImportError({
              message: tpl(messages.invalidImportTier, { tier: row.import_tier }),
            });
          }
        }

        if (row.stripe_customer_id) {
          let stripeCustomerId;
          if (row.stripe_customer_id.toLowerCase() === 'auto') {
            stripeCustomerId = email ? await this._members.getCustomerIdByEmail(email) : undefined;
            // Customers created before trimming can have the padded email.
            if (!stripeCustomerId && row.email && row.email !== email) {
              stripeCustomerId = await this._members.getCustomerIdByEmail(row.email);
            }
          } else {
            stripeCustomerId = row.stripe_customer_id;
          }
          if (stripeCustomerId) {
            if (row.import_tier) {
              const { isNewStripePrice, stripePriceId } =
                await this._stripe.forceStripeSubscriptionToProduct(
                  {
                    customer_id: stripeCustomerId,
                    product_id: importTierId,
                  },
                  options,
                );
              if (isNewStripePrice) {
                archivableStripePriceIds.push(stripePriceId);
              }
            }
            await this._members.linkStripeCustomer(
              { customer_id: stripeCustomerId, member_id: member.id },
              options,
            );
          }
        } else if (row.complimentary_plan) {
          const products = [];
          if (row.import_tier) {
            products.push({ id: importTierId });
          } else {
            products.push({ id: defaultTier.id.toString() });
          }
          await this._members.update({ products }, { ...options, id: member.id });
        } else if (row.import_tier) {
          throw new errors.DataImportError({
            message: tpl(messages.freeMemberNotAllowedImportTier),
          });
        }

        if (row.gift_id) {
          try {
            await this._gifts.reassignRedeemer(row.gift_id, member.id, { transacting: trx });
          } catch (giftError) {
            throw wrapGiftError(giftError);
          }
        }

        // On the row's transaction, so the values commit or roll back with the member.
        try {
          await this._metafields.applyWrite(member.id, metafieldPlan, trx);
        } catch (writeError) {
          // planWrite passed every value before the transaction opened, so a failure
          // here is ours and not the row's. Operators get the original, which a driver
          // will have written a query into; the publisher gets a sentence instead, in a
          // file they open next to a spreadsheet.
          this._report(writeError);
          throw new errors.DataImportError({ message: tpl(messages.metafieldWriteFailed) });
        }

        await trx.commit();
        imported += 1;
      } catch (error) {
        const errorList: unknown[] = Array.isArray(error) ? error : [error];
        const reasons = errorList
          .map((e) =>
            typeof e === 'object' && e !== null && 'message' in e ? e.message : undefined,
          )
          .filter((message): message is string => typeof message === 'string');
        const errorMessage = reasons.join('\n');
        // trx is unset if the row failed before the transaction opened (a bad
        // metafield value or gift combination). A rejected rollback must not
        // escape: rows before this one are already committed, and a throw leaving
        // here would be read as an import that never wrote anything.
        if (trx) {
          try {
            await trx.rollback();
          } catch (rollbackError) {
            firstRollbackFailure ??= rollbackError;
            rollbackFailures += 1;
          }
        }
        importErrors.push({ ...row, error: errorMessage, errors: reasons });
      }
    }

    if (rollbackFailures > 0) {
      this._report(
        new errors.InternalServerError({
          message: `Failed to roll back ${rollbackFailures} of ${rows.length} member rows`,
          err: firstRollbackFailure,
        }),
      );
    }

    return { imported, errors: importErrors, archivableStripePriceIds };
  }

  private async settle<T>(work: () => T | Promise<T>): Promise<T | undefined> {
    try {
      return await work();
    } catch (error) {
      this._report(error);
      return undefined;
    }
  }

  private async archiveStripePrices(priceIds: string[]): Promise<void> {
    // allSettled so one unarchivable price neither hides the others nor stops them
    // being attempted.
    const attempts = await Promise.allSettled(priceIds.map((id) => this._stripe.archivePrice(id)));
    const failed = attempts.filter((attempt) => attempt.status === 'rejected');
    if (failed.length > 0) {
      throw new errors.InternalServerError({
        message: `Failed to archive ${failed.length} of ${attempts.length} Stripe prices created by this import`,
        err: failed[0].reason,
      });
    }
  }
}

// The active newsletters a row names, or undefined to leave them to the subscribed rules:
// a blank cell, names matching no active newsletter, or subscribed_to_emails=false.
function requestedNewsletters(
  row: MemberImportRow,
  idByName: Map<string, string>,
): Array<{ id: string }> | undefined {
  if (row.newsletters === undefined || row.subscribed === false) {
    return undefined;
  }
  const ids = row.newsletters
    .map((newsletter) => idByName.get(newsletter.name))
    .filter((id): id is string => id !== undefined);
  return ids.length > 0 ? ids.map((id) => ({ id })) : undefined;
}

const ValueRefusal = z.object({ property: z.string(), message: z.string() });

// A row error is read next to a spreadsheet, and a value rejection states only what the
// value should be — the same sentence Admin shows under a single input, where the field is
// already on screen. `property` is the dotted path a default export writes as its column
// header, so prefixing with it names the column a publisher has to go and fix.
//
// A rejection about the whole request carries the bare namespace and names no field after
// it, so it is left alone rather than made to point at a column that does not exist.
async function namingTheColumn<T>(plan: () => Promise<T>): Promise<T> {
  try {
    return await plan();
  } catch (error) {
    const refusal = ValueRefusal.safeParse(error);
    if (!refusal.success || !refusal.data.property.includes('.')) {
      throw error;
    }
    const { property, message } = refusal.data;
    throw new errors.DataImportError({ message: `${property}: ${message}` });
  }
}

function wrapGiftError(error: unknown) {
  const err = error as { message?: unknown };
  const message =
    (err && typeof err.message === 'string' && err.message) || tpl(messages.giftReassignFailed);
  return new errors.DataImportError({
    message: `Member cannot be assigned to a gift: ${message}`,
  });
}

export default MembersCSVImporter;
