import errors from '@tryghost/errors';
import { parseMailbox } from '@tryghost/parse-email-address/mailbox';
import type { GhostLogger } from '@tryghost/logging';
import { formatAddressForDelivery } from '../../lib/mail/format-address-for-delivery';
import {
  createRecipientVariables,
  getHtmlEscapedIds,
  replaceTokensWithRecipientVariables,
} from '../../lib/mailgun/mailgun-recipient-variables';
import { buildRecipientMessageId } from '../../lib/mailgun/mailgun-recipient-message-id';
import type { EmailAddressService, EmailAddressType } from '../email-address/email-address-service';
import type { MemberWelcomeEmailRenderer } from './member-welcome-email-renderer';
import {
  AUTOMATION_EMAIL_TAG,
  DEFAULT_EMAIL_DESIGN_SETTING_SLUG,
  MEMBER_WELCOME_EMAIL_LOG_KEY,
  MEMBER_WELCOME_EMAIL_TAG,
  MEMBER_WELCOME_EMAIL_SLUGS,
  MESSAGES,
} from './constants';
import { type Condition, builder as f } from '../../lib/filters';

const MagicLink = require('../../lib/magic-link/magic-link');

type MemberStatus = keyof typeof MEMBER_WELCOME_EMAIL_SLUGS;

type SharedSenderAttrs = Record<string, string | null | undefined>;

type DesignSettingsJson = {
  sender_name: string | null;
  sender_email: string | null;
  sender_reply_to: string | null;
  [key: string]: unknown;
};

type DesignSettingsModel = {
  id: string;
  get: (key: string) => string | null;
  toJSON: () => DesignSettingsJson;
};

type AutomatedEmailModel = {
  id: string;
  get(key: 'lexical'): string | null;
  get(key: 'subject'): string;
  related: (key: 'emailDesignSetting') => DesignSettingsModel | undefined;
};

type AutomationModel = {
  get: (key: 'status') => string;
  related: (key: 'welcomeEmailAutomatedEmail') => AutomatedEmailModel | undefined;
};

type NewsletterModel = {
  get(key: 'sender_name' | 'sender_email'): string | null;
  get(key: 'sender_reply_to'): string;
};

type Models = {
  Automation: {
    findAll: (options: {
      filter: Condition;
      withRelated: string[];
    }) => Promise<{ models: unknown[]; meta?: Record<string, unknown> }>;
    findOne: (
      data: { slug: string } | { id: string },
      options: { withRelated: string[] },
    ) => Promise<AutomationModel | null>;
  };
  EmailDesignSetting: {
    findOne: (data: { slug: string } | { id: string }) => Promise<DesignSettingsModel | null>;
    edit: (attrs: SharedSenderAttrs, options: { id: string }) => Promise<unknown>;
  };
  Newsletter: {
    getDefaultNewsletter: () => Promise<NewsletterModel | null>;
  };
};

type SenderVerificationTokenData = {
  property: string;
  value: string;
};

type MagicLinkService = {
  transporter: { sendMail: (message: { text: string; [key: string]: unknown }) => unknown };
  sendMagicLink: (options: {
    email: string;
    tokenData: SenderVerificationTokenData;
  }) => Promise<unknown>;
  getDataFromToken: (token: string) => Promise<SenderVerificationTokenData>;
};

type Dependencies = {
  logging: Pick<GhostLogger, 'info' | 'warn'>;
  config: { get: (key: string) => unknown };
  labs: { isSet: (flag: string) => boolean };
  sentry: unknown;
  settingsCache: { get: (key: 'title' | 'icon' | 'accent_color' | 'locale') => string | null };
  urlUtils: {
    urlFor(context: 'admin' | 'home', absolute: true): string;
    urlFor(context: 'image', data: { image: string }, absolute: true): string;
  };
  models: Models;
  /** The ready email address policy instance */
  emailAddressService: Pick<
    EmailAddressService,
    'getAddress' | 'validate' | 'managedEmailEnabled' | 'defaultFromEmail'
  >;
  settingsHelpers: {
    getNoReplyAddress: () => string;
    getMembersSupportAddress: () => string;
    createUnsubscribeUrl: (
      uuid: string | undefined,
      options: { updatesAndAnnouncements: boolean },
    ) => string;
  };
  transactionalMailer: { send: (message: Record<string, unknown>) => Promise<unknown> };
  bulkMailer: {
    send: (
      message: Record<string, unknown>,
      recipientData: Record<string, Record<string, unknown>>,
      replacements: unknown[],
    ) => Promise<unknown>;
    getBatchSize: () => number;
  };
  renderer: MemberWelcomeEmailRenderer;
  verifyEmailTemplate: (options: { url: string; email: string }) => string;
  singleUseTokenProvider: unknown;
};

type WelcomeEmail = {
  lexical: string;
  subject: string;
  status: string;
  designSettings: DesignSettingsJson | null;
};

type SenderDetails = {
  senderName?: string;
  senderEmail?: string;
  senderReplyTo?: string;
};

type SenderOptions = {
  from?: string;
  replyTo?: string;
};

type OutgoingEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
  from: string;
  replyTo?: string;
  tags?: string[];
  trackOpens?: boolean;
  listUnsubscribe?: string;
};

const VERIFIED_SENDER_PROPERTIES = ['sender_reply_to'];
const WELCOME_EMAIL_FILTER = f
  .on('automations')
  .in('slug', [MEMBER_WELCOME_EMAIL_SLUGS.free, MEMBER_WELCOME_EMAIL_SLUGS.paid]);
const SHARED_SENDER_FIELDS = ['sender_name', 'sender_email', 'sender_reply_to'];
const EMAIL_VALIDATION_TYPE_BY_FIELD: Record<string, EmailAddressType> = {
  sender_email: 'from',
  sender_reply_to: 'replyTo',
};

const trimValue = (value: null | undefined | string): string => value?.trim() || '';

const getSenderDetailsFromDesignSettings = (designSettingsJson: DesignSettingsJson | null) => {
  return {
    senderName: designSettingsJson?.sender_name,
    senderEmail: designSettingsJson?.sender_email,
    senderReplyTo: designSettingsJson?.sender_reply_to,
  };
};

const getSenderDetails = (designSettingsJson: DesignSettingsJson | null) => {
  const designSenderDetails = getSenderDetailsFromDesignSettings(designSettingsJson);
  return {
    senderName: trimValue(designSenderDetails.senderName),
    senderEmail: trimValue(designSenderDetails.senderEmail),
    senderReplyTo: trimValue(designSenderDetails.senderReplyTo),
  };
};

export class MemberWelcomeEmailService {
  #logging: Dependencies['logging'];
  #config: Dependencies['config'];
  #labs: Dependencies['labs'];
  #settingsCache: Dependencies['settingsCache'];
  #urlUtils: Dependencies['urlUtils'];
  #models: Models;
  #emailAddressService: Dependencies['emailAddressService'];
  #settingsHelpers: Dependencies['settingsHelpers'];
  #transactionalMailer: Dependencies['transactionalMailer'];
  #bulkMailer: Dependencies['bulkMailer'];
  #renderer: MemberWelcomeEmailRenderer;
  #magicLinkService: MagicLinkService;
  #memberWelcomeEmails: Record<string, WelcomeEmail | null> = { free: null, paid: null };
  #defaultNewsletterSenderOptions: SenderOptions | null = null;

  constructor({
    logging,
    config,
    labs,
    sentry,
    settingsCache,
    urlUtils,
    models,
    emailAddressService,
    settingsHelpers,
    transactionalMailer,
    bulkMailer,
    renderer,
    verifyEmailTemplate,
    singleUseTokenProvider,
  }: Dependencies) {
    this.#logging = logging;
    this.#config = config;
    this.#labs = labs;
    this.#settingsCache = settingsCache;
    this.#urlUtils = urlUtils;
    this.#models = models;
    this.#emailAddressService = emailAddressService;
    this.#settingsHelpers = settingsHelpers;
    this.#transactionalMailer = transactionalMailer;
    this.#bulkMailer = bulkMailer;
    this.#renderer = renderer;

    const getSigninURL = (token: string) => {
      const adminUrl = urlUtils.urlFor('admin', true);
      const signinURL = new URL(adminUrl);
      signinURL.hash = `/settings/memberemails?verifyEmail=${token}`;
      return signinURL.href;
    };

    this.#magicLinkService = new MagicLink({
      transporter: {
        sendMail() {
          // noop - overridden in `#sendEmailVerificationMagicLink`
        },
      },
      tokenProvider: singleUseTokenProvider,
      getSigninURL,
      getText(url: string, type: string, email: string) {
        return `
                Hey there,

                Please confirm your email address with this link:

                ${url}

                For your security, the link will expire in 24 hours time.

                ---

                Sent to ${email}
                If you did not make this request, you can simply delete this message. This email address will not be used.
                `;
      },
      getHTML(url: string, type: string, email: string) {
        return verifyEmailTemplate({ url, email });
      },
      getSubject() {
        return 'Verify email address';
      },
      sentry,
    });
  }

  #getSiteSettings() {
    const icon = this.#settingsCache.get('icon');

    return {
      title: this.#settingsCache.get('title') || 'Ghost',
      url: this.#urlUtils.urlFor('home', true),
      accentColor: this.#settingsCache.get('accent_color') || '#15212A',
      iconUrl: icon
        ? this.#urlUtils.urlFor(
            'image',
            {
              image: icon,
            },
            true,
          )
        : null,
      locale: this.#settingsCache.get('locale') || 'en',
    };
  }

  async #getDefaultNewsletterSenderOptions(): Promise<SenderOptions> {
    const newsletter = await this.#models.Newsletter.getDefaultNewsletter();
    if (!newsletter) {
      return {};
    }

    let senderName = this.#settingsCache.get('title') || '';
    const newsletterSenderName = newsletter.get('sender_name');
    if (newsletterSenderName) {
      senderName = newsletterSenderName;
    }

    let fromAddress = this.#settingsHelpers.getNoReplyAddress();
    const newsletterSenderEmail = newsletter.get('sender_email');
    if (newsletterSenderEmail) {
      fromAddress = newsletterSenderEmail;
    }

    const fromAddresses = this.#emailAddressService.getAddress({
      from: {
        address: fromAddress,
        name: senderName || undefined,
      },
    });

    const from = formatAddressForDelivery(fromAddresses.from);
    const replyToSetting = newsletter.get('sender_reply_to');
    let replyTo = null;

    if (replyToSetting === 'support') {
      replyTo = this.#settingsHelpers.getMembersSupportAddress();
    } else if (replyToSetting === 'newsletter' && !this.#emailAddressService.managedEmailEnabled) {
      replyTo = from;
    } else {
      const addresses = this.#emailAddressService.getAddress({
        from: {
          address: fromAddress,
          name: senderName || undefined,
        },
        replyTo: replyToSetting === 'newsletter' ? undefined : { address: replyToSetting },
      });

      if (addresses.replyTo) {
        replyTo = formatAddressForDelivery(addresses.replyTo);
      }
    }

    return {
      from,
      ...(replyTo
        ? {
            replyTo,
          }
        : {}),
    };
  }

  async #getSenderOptions() {
    if (this.#defaultNewsletterSenderOptions) {
      return this.#defaultNewsletterSenderOptions;
    }

    this.#defaultNewsletterSenderOptions = await this.#getDefaultNewsletterSenderOptions();
    return this.#defaultNewsletterSenderOptions;
  }

  async #getEffectiveSenderOptions(automatedSender: SenderDetails = {}) {
    const defaultOptions = await this.#getSenderOptions();
    const defaultFrom =
      parseMailbox(defaultOptions.from || '') || this.#emailAddressService.defaultFromEmail;
    const defaultReplyTo = defaultOptions.replyTo
      ? (parseMailbox(defaultOptions.replyTo) ?? undefined)
      : undefined;

    const senderName = trimValue(automatedSender.senderName) || defaultFrom?.name || undefined;
    const senderEmail = trimValue(automatedSender.senderEmail) || defaultFrom.address;
    const senderReplyTo = trimValue(automatedSender.senderReplyTo);

    const addresses = this.#emailAddressService.getAddress({
      from: {
        address: senderEmail,
        ...(senderName ? { name: senderName } : {}),
      },
      replyTo: senderReplyTo ? { address: senderReplyTo } : defaultReplyTo,
    });

    return {
      from: formatAddressForDelivery(addresses.from),
      ...(addresses.replyTo
        ? {
            replyTo: formatAddressForDelivery(addresses.replyTo),
          }
        : {}),
    };
  }

  async #loadWelcomeEmailsCollection() {
    return this.#models.Automation.findAll({
      filter: WELCOME_EMAIL_FILTER,
      withRelated: ['welcomeEmailAutomatedEmail', 'welcomeEmailAutomatedEmail.emailDesignSetting'],
    });
  }

  async #getDefaultEmailDesignSettings() {
    const designSettings = await this.#models.EmailDesignSetting.findOne({
      slug: DEFAULT_EMAIL_DESIGN_SETTING_SLUG,
    });

    if (!designSettings?.id) {
      throw new errors.NotFoundError({
        message: 'Default automated email design setting not found',
      });
    }

    return designSettings;
  }

  #normalizeSharedSenderValue(value: string | null | undefined) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return trimmed === '' ? null : trimmed;
    }

    return value;
  }

  #normalizeSharedSenderAttrs(attrs: SharedSenderAttrs = {}) {
    const normalized: SharedSenderAttrs = {};

    for (const field of SHARED_SENDER_FIELDS) {
      if (!Object.hasOwn(attrs, field)) {
        continue;
      }

      normalized[field] = this.#normalizeSharedSenderValue(attrs[field]);
    }

    return normalized;
  }

  #validateSharedSenderField(field: string, value: string | null | undefined) {
    const validationType = EMAIL_VALIDATION_TYPE_BY_FIELD[field];

    if (!validationType || !value) {
      return {
        requiresVerification: false,
      };
    }

    const validated = this.#emailAddressService.validate(value, validationType);
    if (!validated.allowed) {
      throw new errors.ValidationError({
        message: `You cannot set ${field} to ${value}`,
      });
    }

    return {
      requiresVerification: validated.verificationEmailRequired,
    };
  }

  async #prepareSharedSenderUpdate(attrs: SharedSenderAttrs = {}) {
    const designSettings = await this.#getDefaultEmailDesignSettings();
    const normalizedAttrs = this.#normalizeSharedSenderAttrs(attrs);
    const attrsToPersist: SharedSenderAttrs = {};
    const emailsToVerify: { property: string; email: string }[] = [];

    for (const [field, value] of Object.entries(normalizedAttrs)) {
      if (trimValue(designSettings.get(field)) === trimValue(value)) {
        continue;
      }

      const { requiresVerification } = this.#validateSharedSenderField(field, value);
      // Verification is only ever required for a nonempty value.
      if (requiresVerification && value) {
        emailsToVerify.push({ property: field, email: value });
        continue;
      }

      attrsToPersist[field] = value;
    }

    return {
      attrsToPersist,
      emailsToVerify,
      designSettings,
    };
  }

  async #sendSharedSenderVerifications(emailsToVerify: { property: string; email: string }[] = []) {
    for (const { property, email } of emailsToVerify) {
      await this.#sendEmailVerificationMagicLink({ property, email });
    }
  }

  async #sendEmailVerificationMagicLink({ email, property }: { email: string; property: string }) {
    this.#magicLinkService.transporter = {
      sendMail: (message) => {
        if (process.env.NODE_ENV !== 'production') {
          this.#logging.warn(message.text);
        }

        return this.#transactionalMailer.send({
          subject: 'Verify email address',
          forceTextContent: true,
          ...message,
        });
      },
    };

    return this.#magicLinkService.sendMagicLink({
      email,
      tokenData: {
        property,
        value: email,
      },
    });
  }

  async loadMemberWelcomeEmails() {
    this.#defaultNewsletterSenderOptions = await this.#getDefaultNewsletterSenderOptions();

    for (const [memberStatus, slug] of Object.entries(MEMBER_WELCOME_EMAIL_SLUGS)) {
      const row = await this.#models.Automation.findOne(
        { slug },
        {
          withRelated: [
            'welcomeEmailAutomatedEmail',
            'welcomeEmailAutomatedEmail.emailDesignSetting',
          ],
        },
      );

      if (!row) {
        this.#memberWelcomeEmails[memberStatus] = null;
        continue;
      }

      const email = row.related('welcomeEmailAutomatedEmail');
      const lexical = email?.get('lexical');

      if (!email || !lexical) {
        this.#memberWelcomeEmails[memberStatus] = null;
        continue;
      }

      const designSettings = email.related('emailDesignSetting');

      this.#memberWelcomeEmails[memberStatus] = {
        lexical,
        subject: email.get('subject'),
        status: row.get('status'),
        designSettings: designSettings?.id ? designSettings.toJSON() : null,
      };
    }
  }

  async #sendWelcomeEmail({
    member,
    email,
  }: {
    member: {
      name?: null | string;
      email: string;
      uuid: string;
    };
    email: {
      lexical: string;
      subject: string;
      designSettings: DesignSettingsJson | null;
    };
  }): Promise<unknown> {
    if (!member.email) {
      throw new errors.IncorrectUsageError({
        message: MESSAGES.MISSING_RECIPIENT_EMAIL,
      });
    }

    const name = member?.name ? `${member.name} at ` : '';
    this.#logging.info(
      {
        system: {
          event: 'member_welcome_email.sending',
        },
      },
      `${MEMBER_WELCOME_EMAIL_LOG_KEY} Sending welcome email to ${name}${member.email}`,
    );

    const rendered = await this.#renderer.render({
      lexical: email.lexical,
      subject: email.subject,
      designSettings: email.designSettings,
      siteSettings: this.#getSiteSettings(),
    });
    const { html, text, subject } = this.#renderer.personalize(rendered, {
      member: {
        name: member.name,
        email: member.email,
        uuid: member.uuid,
      },
    });

    const senderOptions = await this.#getEffectiveSenderOptions(
      getSenderDetails(email.designSettings),
    );

    return await this.#sendTransactionalEmail({
      to: member.email,
      subject,
      html,
      text,
      tags: [MEMBER_WELCOME_EMAIL_TAG],
      ...senderOptions,
    });
  }

  async #sendEmail({
    member,
    email,
    trackOpens,
    trackClicks = false,
    automationActionRevisionId = null,
    automationRunStepId = null,
    getUnsubscribeUrl,
  }: {
    member: {
      name?: null | string;
      email: string;
      uuid: string;
    };
    email: {
      lexical: string;
      subject: string;
      designSettings: DesignSettingsJson | null;
    };
    trackOpens?: boolean;
    trackClicks?: boolean;
    automationActionRevisionId?: string | null;
    automationRunStepId?: string | null;
    /**
     * When set, the footer links to this unsubscribe URL and the email carries one-click
     * List-Unsubscribe headers pointing at it
     */
    getUnsubscribeUrl?: (memberUuid: string | undefined) => string;
  }): Promise<unknown> {
    if (!member.email) {
      throw new errors.IncorrectUsageError({
        message: MESSAGES.MISSING_RECIPIENT_EMAIL,
      });
    }

    const name = member?.name ? `${member.name} at ` : '';
    this.#logging.info(
      {
        system: {
          event: 'member_welcome_email.automation_sending',
        },
      },
      `${MEMBER_WELCOME_EMAIL_LOG_KEY} Sending automation email to ${name}${member.email}`,
    );

    const rendered = await this.#renderer.render({
      lexical: email.lexical,
      subject: email.subject,
      designSettings: email.designSettings,
      siteSettings: this.#getSiteSettings(),
      getUnsubscribeUrl,
      // Tracked links carry the member UUID and step ID, so track only when both exist.
      trackClicks: trackClicks && Boolean(automationRunStepId && member.uuid),
      automationActionRevisionId,
    });
    const { html, text, subject, listUnsubscribe } = this.#renderer.personalize(rendered, {
      member: {
        name: member.name,
        email: member.email,
        uuid: member.uuid,
      },
      automationRunStepId,
    });

    const senderOptions = await this.#getEffectiveSenderOptions(
      getSenderDetails(email.designSettings),
    );

    const tags = [AUTOMATION_EMAIL_TAG];
    const mailgunTagFromConfig = this.#config.get('bulkEmail:mailgun:tag');
    if (typeof mailgunTagFromConfig === 'string' && mailgunTagFromConfig.length > 0) {
      tags.push(mailgunTagFromConfig);
    }
    const sendEmail =
      process.env.GHOST_BENCHMARK_AUTOMATIONS_DRAIN === '1'
        ? this.#sendTransactionalEmail.bind(this)
        : this.#sendBulkEmail.bind(this);

    return await sendEmail({
      to: member.email,
      subject,
      html,
      text,
      tags,
      trackOpens,
      listUnsubscribe,
      ...senderOptions,
    });
  }

  async #sendTransactionalEmail({
    to,
    subject,
    html,
    text,
    from,
    replyTo,
    tags,
    trackOpens,
    listUnsubscribe,
  }: OutgoingEmail): Promise<unknown> {
    const headers = listUnsubscribe
      ? {
          'List-Unsubscribe': `<${listUnsubscribe}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        }
      : undefined;

    return await this.#transactionalMailer.send({
      to,
      subject,
      html,
      text,
      forceTextContent: true,
      tags,
      ...(headers ? { headers } : {}),
      ...(typeof trackOpens === 'boolean' ? { trackOpens } : {}),
      from,
      replyTo,
    });
  }

  async #sendBulkEmail({
    to,
    subject,
    html,
    text,
    from,
    replyTo,
    tags,
    trackOpens,
    listUnsubscribe,
  }: OutgoingEmail): Promise<unknown> {
    return await this.#bulkMailer.send(
      {
        subject,
        html,
        plaintext: text,
        from,
        replyTo,
        tags,
        ...(typeof trackOpens === 'boolean' ? { track_opens: trackOpens } : {}),
      },
      {
        [to]: listUnsubscribe ? { list_unsubscribe: listUnsubscribe } : {},
      },
      [],
    );
  }

  async send({
    member,
    memberStatus,
  }: {
    member: {
      name?: null | string;
      email: string;
      uuid: string;
    };
    memberStatus: MemberStatus;
  }) {
    const email = this.#memberWelcomeEmails[memberStatus];

    if (!email) {
      throw new errors.IncorrectUsageError({
        message: MESSAGES.NO_MEMBER_WELCOME_EMAIL,
      });
    }

    if (email.status !== 'active') {
      throw new errors.IncorrectUsageError({
        message: MESSAGES.memberWelcomeEmailInactive(memberStatus),
      });
    }

    await this.#sendWelcomeEmail({ member, email });
  }

  // TODO(NY-1319) This isn't the right place for automation email sends. We
  // should do a refactor to get this out of here.
  async sendAutomationEmail({
    email,
    member,
    trackOpens,
    trackClicks,
    automationActionRevisionId,
    automationRunStepId,
  }: {
    email: {
      designSettingId: null | string;
      lexical: string;
      subject: string;
    };
    member: {
      email: string;
      name: null | string;
      uuid: string;
    };
    trackOpens: boolean;
    trackClicks: boolean;
    automationActionRevisionId: string;
    automationRunStepId: string;
  }): Promise<unknown> {
    const designSettings = email.designSettingId
      ? await this.#models.EmailDesignSetting.findOne({ id: email.designSettingId })
      : null;
    const designSettingsJson = designSettings?.id ? designSettings.toJSON() : null;

    // Real automation sends carry an unsubscribe link to the "Updates & Announcements"
    // preference. The visible footer link and the one-click List-Unsubscribe header both point
    // at the same /unsubscribe/?...&updatesAndAnnouncements=1 URL (handled by the unsubscribe
    // controller), just like newsletters. Preview/test sends render separately and never reach
    // this path.
    const getUnsubscribeUrl =
      this.#labs.isSet('automations') && member.uuid
        ? (memberUuid: string | undefined) =>
            this.#settingsHelpers.createUnsubscribeUrl(memberUuid, {
              updatesAndAnnouncements: true,
            })
        : undefined;

    return await this.#sendEmail({
      member,
      email: {
        lexical: email.lexical,
        subject: email.subject,
        designSettings: designSettingsJson,
      },
      trackOpens,
      trackClicks,
      automationActionRevisionId,
      automationRunStepId,
      getUnsubscribeUrl,
    });
  }

  /** The most recipients `sendAutomationEmailBatch` takes in one call */
  getBatchSize(): number {
    return this.#bulkMailer.getBatchSize();
  }

  /**
   * Sends one automation email to a batch of recipients in one Mailgun call. The email is
   * rendered once; each recipient's values go out as Mailgun recipient variables, and each
   * recipient gets its own Message-Id, built from its step so a retry reuses it. Throws when the
   * send fails, which means no recipient in the batch was sent the email.
   *
   * `recipients` holds at most `getBatchSize()`, with no address twice. Resolves to each step's
   * result by step ID; a step has a Mailgun Message-Id only when Mailgun sent it.
   */
  async sendAutomationEmailBatch({
    email,
    automationActionRevisionId,
    trackOpens,
    trackClicks,
    recipients,
  }: {
    email: {
      designSettingId: null | string;
      lexical: string;
      subject: string;
    };
    automationActionRevisionId: string;
    trackOpens: boolean;
    trackClicks: boolean;
    recipients: {
      stepId: string;
      member: {
        email: string;
        name: null | string;
        uuid: string;
      };
    }[];
  }): Promise<Map<string, { mailgunMessageId?: string }>> {
    const stepIdByAddress = new Map<string, string>();
    const lowercaseAddresses = new Set<string>();
    for (const { stepId, member } of recipients) {
      if (!member.email) {
        throw new errors.IncorrectUsageError({
          message: MESSAGES.MISSING_RECIPIENT_EMAIL,
        });
      }
      // Mailgun keys recipient variables by address, so one address can't be two recipients.
      const lowercaseAddress = member.email.toLowerCase();
      if (lowercaseAddresses.has(lowercaseAddress)) {
        throw new errors.IncorrectUsageError({
          message: 'An automation email batch cannot include an address twice',
        });
      }
      lowercaseAddresses.add(lowercaseAddress);
      stepIdByAddress.set(member.email, stepId);
    }

    this.#logging.info(
      {
        system: {
          event: 'member_welcome_email.automation_sending',
        },
      },
      `${MEMBER_WELCOME_EMAIL_LOG_KEY} Sending automation email to ${recipients.length} recipient(s)`,
    );

    const designSettings = email.designSettingId
      ? await this.#models.EmailDesignSetting.findOne({ id: email.designSettingId })
      : null;
    const designSettingsJson = designSettings?.id ? designSettings.toJSON() : null;

    // Real automation sends carry an unsubscribe link to the "Updates & Announcements"
    // preference. The visible footer link and the one-click List-Unsubscribe header both point
    // at the same /unsubscribe/?...&updatesAndAnnouncements=1 URL (handled by the unsubscribe
    // controller), just like newsletters. Preview/test sends render separately and never reach
    // this path.
    const getUnsubscribeUrl = this.#labs.isSet('automations')
      ? (memberUuid: string | undefined) =>
          this.#settingsHelpers.createUnsubscribeUrl(memberUuid, {
            updatesAndAnnouncements: true,
          })
      : undefined;

    const rendered = await this.#renderer.render({
      lexical: email.lexical,
      subject: email.subject,
      designSettings: designSettingsJson,
      siteSettings: this.#getSiteSettings(),
      getUnsubscribeUrl,
      trackClicks,
      automationActionRevisionId,
    });

    const senderOptions = await this.#getEffectiveSenderOptions(
      getSenderDetails(designSettingsJson),
    );

    const tags = [AUTOMATION_EMAIL_TAG];
    const mailgunTagFromConfig = this.#config.get('bulkEmail:mailgun:tag');
    if (typeof mailgunTagFromConfig === 'string' && mailgunTagFromConfig.length > 0) {
      tags.push(mailgunTagFromConfig);
    }

    if (process.env.GHOST_BENCHMARK_AUTOMATIONS_DRAIN === '1') {
      // The transactional mailer sends to one recipient at a time.
      await Promise.all(
        recipients.map(async ({ stepId, member }) => {
          const { html, text, subject, listUnsubscribe } = this.#renderer.personalize(rendered, {
            member,
            automationRunStepId: stepId,
          });
          await this.#sendTransactionalEmail({
            to: member.email,
            subject,
            html,
            text,
            tags,
            trackOpens,
            listUnsubscribe,
            ...senderOptions,
          });
        }),
      );
      return new Map(recipients.map(({ stepId }) => [stepId, {}]));
    }

    const { replacementDefinitions } = rendered;
    const htmlEscapedIds = getHtmlEscapedIds(replacementDefinitions);
    const recipientData: Record<string, Record<string, unknown>> = {};
    for (const { stepId, member } of recipients) {
      const recipient = { member, automationRunStepId: stepId };
      recipientData[member.email] = createRecipientVariables(
        replacementDefinitions.map((definition) => ({
          id: definition.id,
          value: definition.getValue(recipient),
        })),
        htmlEscapedIds,
      );
    }

    // Only the client knows the sending domain, so the ids are recorded as it builds them.
    // Mailgun doesn't build them when it isn't configured, and then nothing is sent.
    const messageIdByAddress = new Map<string, string>();
    await this.#bulkMailer.send(
      {
        subject: replaceTokensWithRecipientVariables(
          rendered.subject,
          replacementDefinitions,
          'subject',
        ),
        html: replaceTokensWithRecipientVariables(rendered.html, replacementDefinitions, 'html'),
        plaintext: replaceTokensWithRecipientVariables(
          rendered.text,
          replacementDefinitions,
          'plaintext',
        ),
        ...senderOptions,
        tags,
        track_opens: trackOpens,
        buildRecipientMessageId: ({
          recipientEmail,
          domain,
        }: {
          recipientEmail: string;
          domain: string;
        }) => {
          const messageId = buildRecipientMessageId({
            emailId: stepIdByAddress.get(recipientEmail),
            recipientEmail,
            domain,
          });
          messageIdByAddress.set(recipientEmail, messageId);
          return messageId;
        },
      },
      recipientData,
      [],
    );

    return new Map(
      recipients.map(({ stepId, member }) => {
        const mailgunMessageId = messageIdByAddress.get(member.email);
        return [stepId, mailgunMessageId ? { mailgunMessageId } : {}];
      }),
    );
  }

  async isMemberWelcomeEmailActive(memberStatus: MemberStatus = 'free') {
    const slug = MEMBER_WELCOME_EMAIL_SLUGS[memberStatus];

    if (!slug) {
      return false;
    }

    const row = await this.#models.Automation.findOne(
      { slug },
      { withRelated: ['welcomeEmailAutomatedEmail'] },
    );
    if (!row) {
      return false;
    }
    const email = row.related('welcomeEmailAutomatedEmail');
    return Boolean(email && email.get('lexical') && row.get('status') === 'active');
  }

  // `subject` and `lexical` come from the request body unvalidated, so they are checked here.
  async #renderAutomationEmailPreview({
    automationId,
    subject,
    lexical,
    memberEmail = 'jamie@example.com',
    requireWelcomeEmail = false,
  }: {
    automationId: string;
    subject: unknown;
    lexical: unknown;
    memberEmail?: string;
    requireWelcomeEmail?: boolean;
  }) {
    const automation = await this.#models.Automation.findOne(
      { id: automationId },
      {
        withRelated: [
          'welcomeEmailAutomatedEmail',
          'welcomeEmailAutomatedEmail.emailDesignSetting',
        ],
      },
    );
    const automatedEmail = automation?.related('welcomeEmailAutomatedEmail');

    if (!automation || (requireWelcomeEmail && !automatedEmail?.id)) {
      throw new errors.NotFoundError({
        message: MESSAGES.NO_MEMBER_WELCOME_EMAIL,
      });
    }

    if (typeof lexical !== 'string' || !lexical.trim()) {
      throw new errors.ValidationError({
        message: MESSAGES.MISSING_EMAIL_CONTENT,
      });
    }

    if (typeof subject !== 'string' || !subject.trim()) {
      throw new errors.ValidationError({
        message: MESSAGES.MISSING_EMAIL_SUBJECT,
      });
    }

    const testMember = {
      name: 'Jamie Larson',
      email: memberEmail,
      uuid: '00000000-0000-4000-8000-000000000000',
    };

    const designSettings = requireWelcomeEmail
      ? automatedEmail?.related('emailDesignSetting')
      : await this.#getDefaultEmailDesignSettings();
    const designSettingsJson = designSettings?.id ? designSettings.toJSON() : null;

    const rendered = await this.#renderer.render({
      lexical,
      subject,
      designSettings: designSettingsJson,
      siteSettings: this.#getSiteSettings(),
    });
    const {
      html,
      text,
      subject: renderedSubject,
    } = this.#renderer.personalize(rendered, {
      member: testMember,
    });

    return {
      html,
      text,
      subject: renderedSubject,
      designSettings,
    };
  }

  async previewEmail({
    subject,
    lexical,
    automatedEmailId,
  }: {
    subject: unknown;
    lexical: unknown;
    automatedEmailId: string;
  }) {
    const {
      html,
      text,
      subject: renderedSubject,
    } = await this.#renderAutomationEmailPreview({
      automationId: automatedEmailId,
      requireWelcomeEmail: true,
      subject,
      lexical,
    });

    return {
      html,
      plaintext: text,
      subject: renderedSubject,
    };
  }

  async previewAutomationEmail({
    subject,
    lexical,
    automationId,
  }: {
    subject: unknown;
    lexical: unknown;
    automationId: string;
  }) {
    const {
      html,
      text,
      subject: renderedSubject,
    } = await this.#renderAutomationEmailPreview({
      automationId,
      subject,
      lexical,
    });

    return {
      html,
      plaintext: text,
      subject: renderedSubject,
    };
  }

  async sendTestEmail({
    email,
    subject,
    lexical,
    automatedEmailId,
  }: {
    email: string;
    subject: unknown;
    lexical: unknown;
    automatedEmailId: string;
  }) {
    await this.#sendTestAutomationEmail({
      email,
      subject,
      lexical,
      automationId: automatedEmailId,
      requireWelcomeEmail: true,
    });
  }

  async sendTestAutomationEmail({
    email,
    subject,
    lexical,
    automationId,
  }: {
    email: string;
    subject: unknown;
    lexical: unknown;
    automationId: string;
  }) {
    await this.#sendTestAutomationEmail({
      email,
      subject,
      lexical,
      automationId,
    });
  }

  async #sendTestAutomationEmail({
    email,
    subject,
    lexical,
    automationId,
    requireWelcomeEmail = false,
  }: {
    email: string;
    subject: unknown;
    lexical: unknown;
    automationId: string;
    requireWelcomeEmail?: boolean;
  }) {
    const {
      html,
      text,
      subject: renderedSubject,
      designSettings,
    } = await this.#renderAutomationEmailPreview({
      automationId,
      requireWelcomeEmail,
      subject,
      lexical,
      memberEmail: email,
    });

    // Test sends should always reflect latest newsletter fallback values.
    this.#defaultNewsletterSenderOptions = await this.#getDefaultNewsletterSenderOptions();
    const designSettingsJson = designSettings?.id ? designSettings.toJSON() : null;
    const senderOptions = await this.#getEffectiveSenderOptions(
      getSenderDetails(designSettingsJson),
    );

    await this.#sendTransactionalEmail({
      to: email,
      subject: `[Test] ${renderedSubject}`,
      html,
      text,
      ...senderOptions,
    });
  }

  async editSharedSenderOptions(attrs: SharedSenderAttrs = {}) {
    const { attrsToPersist, emailsToVerify, designSettings } =
      await this.#prepareSharedSenderUpdate(attrs);

    if (Object.keys(attrsToPersist).length > 0) {
      await this.#models.EmailDesignSetting.edit(attrsToPersist, { id: designSettings.id });
    }

    await this.#sendSharedSenderVerifications(emailsToVerify);

    const response = await this.#loadWelcomeEmailsCollection();
    if (emailsToVerify.length > 0) {
      return {
        data: response.models,
        meta: {
          ...response.meta,
          sent_email_verification: emailsToVerify.map(({ property }) => property),
        },
      };
    }

    return {
      data: response.models,
      meta: response.meta,
    };
  }

  async verifySenderPropertyUpdate(token: string) {
    const data = await this.#magicLinkService.getDataFromToken(token);
    const { property, value } = data;

    if (!VERIFIED_SENDER_PROPERTIES.includes(property)) {
      throw new errors.IncorrectUsageError({
        message: 'Not allowed to update this sender setting via token',
      });
    }

    const normalizedValue = this.#normalizeSharedSenderValue(value);
    const attrs = {
      [property]: normalizedValue,
    };

    const designSettings = await this.#getDefaultEmailDesignSettings();
    await this.#models.EmailDesignSetting.edit(attrs, { id: designSettings.id });

    const response = await this.#loadWelcomeEmailsCollection();
    return {
      data: response.models,
      meta: {
        ...response.meta,
        email_verified: property,
      },
    };
  }
}
