import { GiftEmailRenderer, Translate } from './gift-email-renderer';
import { buildGiftManageUrl } from './gift-manage-link';
import type { GiftRecipientNoticeData } from './email-templates/gift-buyer-notice';
import type { GiftCadence } from './gift-schema';
import { Color } from '@tryghost/color-utils';
import errors from '@tryghost/errors';
import { getMailgunMessageId } from '../../lib/mailgun/mailgun-message-id';
import { GIFT_DELIVERY_EMAIL_TAG } from './constants';
import type { ConfigInstance } from '../../../shared/config/loader';
import { formatGiftDate } from './gift-date';

const DEFAULT_ACCENT_COLOR = '#15212A';

interface TransactionalMailer {
  send(message: {
    to: string;
    subject: string;
    html: string;
    text: string;
    from: string;
    replyTo: string;
    forceTextContent: boolean;
    tags?: string[];
    trackOpens?: boolean;
    disableTracking?: boolean;
  }): Promise<unknown>;
}

interface BulkMailer {
  isConfigured(): boolean;
  send(
    message: {
      subject: string;
      html: string;
      plaintext: string;
      from: string;
      replyTo: string;
      tags: string[];
      disable_tracking: boolean;
    },
    recipientData: Record<string, Record<string, never>>,
    replacements: never[],
  ): Promise<unknown>;
}

interface SettingsCache {
  get(key: string, options?: unknown): string | undefined;
}

interface UrlUtils {
  getSiteUrl(): string;
}

interface BlogIcon {
  getIconUrl(options: { absolute: boolean; fallbackToDefault: boolean }): string | null;
}

interface PurchaseConfirmationData {
  buyerEmail: string;
  token: string;
  tierName: string;
  cadence: GiftCadence;
  duration: number;
  expiresAt: Date;
  scheduledAt: Date | null;
  recipientEmail?: string | null;
  /** Lets a scheduled gift's receipt carry the buyer's delivery details link. */
  giftId?: string | null;
}

interface ReminderData {
  memberEmail: string;
  memberName: string | null;
  tierName: string;
  consumesAt: Date;
}

interface GiftDeliverySendData {
  recipientEmail: string;
  recipientName: string | null;
  buyerEmail: string;
  buyerName: string;
  personalMessage: string | null;
  token: string;
  tierName: string;
  benefits: string[];
  cadence: GiftCadence;
  duration: number;
  expiresAt: Date;
}

// Buyer notices about a delivery share one payload today; the neutral name
// keeps either email free to grow fields without silently widening the other.
interface GiftDeliveryNoticeData {
  buyerEmail: string;
  recipientEmail: string;
  token: string;
  expiresAt: Date;
}

type GiftDeliveryFailureNotificationData = GiftDeliveryNoticeData;
type GiftSentConfirmationData = GiftDeliveryNoticeData;

export class GiftEmailService {
  private readonly transactionalMailer: TransactionalMailer;
  private readonly config: Pick<ConfigInstance, 'get'>;
  private readonly bulkMailer: BulkMailer;
  private readonly settingsCache: SettingsCache;
  private readonly urlUtils: UrlUtils;
  private readonly getFromAddress: () => string;
  private readonly getReplyToAddress: () => string;
  private readonly blogIcon: BlogIcon;
  private readonly renderer: GiftEmailRenderer;
  private readonly t: Translate;
  private readonly getManageSecret: () => string | null;

  constructor({
    config,
    transactionalMailer,
    bulkMailer,
    settingsCache,
    urlUtils,
    getFromAddress,
    getReplyToAddress,
    blogIcon,
    t,
    getManageSecret = () => null,
  }: {
    config: Pick<ConfigInstance, 'get'>;
    transactionalMailer: TransactionalMailer;
    bulkMailer: BulkMailer;
    settingsCache: SettingsCache;
    urlUtils: UrlUtils;
    getFromAddress: () => string;
    getReplyToAddress: () => string;
    blogIcon: BlogIcon;
    t: Translate;
    getManageSecret?: () => string | null;
  }) {
    this.config = config;
    this.transactionalMailer = transactionalMailer;
    this.bulkMailer = bulkMailer;
    this.settingsCache = settingsCache;
    this.urlUtils = urlUtils;
    this.getFromAddress = getFromAddress;
    this.getReplyToAddress = getReplyToAddress;
    this.blogIcon = blogIcon;
    this.t = t;
    this.getManageSecret = getManageSecret;

    this.renderer = new GiftEmailRenderer({ t });
  }

  /** The buyer's private delivery details link, if it can be signed. */
  private manageUrl(giftId: string | null | undefined): string | null {
    const secret = this.getManageSecret();
    return giftId && secret ? buildGiftManageUrl(this.urlUtils.getSiteUrl(), giftId, secret) : null;
  }

  private get siteDomain(): string {
    try {
      return new URL(this.urlUtils.getSiteUrl()).hostname;
    } catch {
      return '';
    }
  }

  private get accentColor(): string {
    return this.settingsCache.get('accent_color') || DEFAULT_ACCENT_COLOR;
  }

  private mixAccentColor(target: string, accentWeight: number, fallback: string): string {
    try {
      return Color(target).mix(Color(this.accentColor), accentWeight).hex().toLowerCase();
    } catch {
      return fallback;
    }
  }

  private get accentTint(): string {
    return this.mixAccentColor('#FFFFFF', 0.07, '#F4F5F6');
  }

  private get accentShade(): string {
    return this.mixAccentColor('#15212A', 0.72, '#738A94');
  }

  private formatDate(date: Date): string {
    return formatGiftDate(date, {
      locale: this.settingsCache.get('locale'),
      timeZone: this.settingsCache.get('timezone'),
    });
  }

  async sendPurchaseConfirmation({
    buyerEmail,
    token,
    tierName,
    cadence,
    duration,
    expiresAt,
    scheduledAt,
    recipientEmail = null,
    giftId = null,
  }: PurchaseConfirmationData): Promise<void> {
    const siteDomain = this.siteDomain;
    const siteUrl = this.urlUtils.getSiteUrl();
    const siteTitle = this.settingsCache.get('title') ?? siteDomain;

    const giftLink = `${siteUrl.replace(/\/$/, '')}/gift/${token}`;
    const scheduled = Boolean(recipientEmail) && scheduledAt && scheduledAt.getTime() > Date.now();
    const deliveryDate = scheduled ? this.formatDate(scheduledAt) : null;
    const { html, text } = await this.renderer.renderPurchaseConfirmation({
      siteTitle,
      siteUrl,
      siteIconUrl: this.blogIcon.getIconUrl({ absolute: true, fallbackToDefault: false }),
      siteDomain,
      accentColor: this.settingsCache.get('accent_color'),
      buttonColor: this.accentColor,
      toEmail: buyerEmail,
      gift: {
        // Only a scheduled gift has a delivery left to change.
        manageUrl: scheduled ? this.manageUrl(giftId) : null,
        tierName,
        duration,
        isMonthly: cadence === 'month',
        link: giftLink,
        expiresAt: this.formatDate(expiresAt),
        recipientEmail,
        deliveryDate,
      },
    });

    await this.transactionalMailer.send({
      to: buyerEmail,
      subject: scheduled
        ? this.t('Your gift will be sent on {deliveryDate}', {
            deliveryDate,
            interpolation: { escapeValue: false },
          })
        : recipientEmail
          ? this.t('Your gift is on its way')
          : this.t('Your gift is ready'),
      html,
      text,
      from: this.getFromAddress(),
      replyTo: this.getReplyToAddress(),
      forceTextContent: true,
      disableTracking: true,
    });
  }

  async sendGiftSentConfirmation(data: GiftSentConfirmationData): Promise<void> {
    await this.sendBuyerNotice(data, {
      subject: this.t('Your gift has been sent'),
      render: (payload) => this.renderer.renderSentConfirmation(payload),
    });
  }

  async sendDeliveryFailureNotification(data: GiftDeliveryFailureNotificationData): Promise<void> {
    await this.sendBuyerNotice(data, {
      subject: this.t("We couldn't deliver your gift"),
      render: (payload) => this.renderer.renderDeliveryFailure(payload),
    });
  }

  private async sendBuyerNotice(
    { buyerEmail, recipientEmail, token, expiresAt }: GiftDeliveryNoticeData,
    {
      subject,
      render,
    }: {
      subject: string;
      render: (_payload: GiftRecipientNoticeData) => Promise<{ html: string; text: string }>;
    },
  ): Promise<void> {
    const siteDomain = this.siteDomain;
    const siteUrl = this.urlUtils.getSiteUrl();
    const siteTitle = this.settingsCache.get('title') ?? siteDomain;
    const giftLink = `${siteUrl.replace(/\/$/, '')}/gift/${token}`;
    const { html, text } = await render({
      siteTitle,
      siteUrl,
      siteIconUrl: this.blogIcon.getIconUrl({ absolute: true, fallbackToDefault: false }),
      siteDomain,
      toEmail: buyerEmail,
      gift: {
        link: giftLink,
        expiresAt: this.formatDate(expiresAt),
        recipientEmail,
      },
    });

    await this.transactionalMailer.send({
      to: buyerEmail,
      subject,
      html,
      text,
      from: this.getFromAddress(),
      replyTo: this.getReplyToAddress(),
      forceTextContent: true,
      disableTracking: true,
    });
  }

  async sendReminder({
    memberEmail,
    memberName,
    tierName,
    consumesAt,
  }: ReminderData): Promise<void> {
    const siteDomain = this.siteDomain;
    const siteUrl = this.urlUtils.getSiteUrl();
    const siteTitle = this.settingsCache.get('title') ?? siteDomain;

    const manageSubscriptionUrl = new URL('#/portal/account', siteUrl).href;
    const firstName = memberName?.trim().split(/\s+/)[0] || null;

    const { html, text } = await this.renderer.renderReminder({
      siteTitle,
      siteUrl,
      siteIconUrl: this.blogIcon.getIconUrl({ absolute: true, fallbackToDefault: false }),
      siteDomain,
      accentColor: this.settingsCache.get('accent_color'),
      memberEmail,
      firstName,
      gift: {
        tierName,
        consumesAt: this.formatDate(consumesAt),
        manageSubscriptionUrl,
      },
    });

    await this.transactionalMailer.send({
      to: memberEmail,
      subject: this.t('Your gift subscription is ending soon'),
      html,
      text,
      from: this.getFromAddress(),
      replyTo: this.getReplyToAddress(),
      forceTextContent: true,
    });
  }

  async sendGiftDelivery({
    recipientEmail,
    recipientName,
    buyerEmail,
    buyerName,
    personalMessage,
    token,
    tierName,
    benefits,
    cadence,
    duration,
    expiresAt,
  }: GiftDeliverySendData): Promise<{ providerMessageId: string | null }> {
    const siteDomain = this.siteDomain;
    const siteUrl = this.urlUtils.getSiteUrl();
    const siteTitle = this.settingsCache.get('title') ?? siteDomain;
    const giftLink = `${siteUrl.replace(/\/$/, '')}/gift/${token}`;
    const { html, text } = await this.renderer.renderDelivery({
      siteTitle,
      siteIconUrl: this.blogIcon.getIconUrl({ absolute: true, fallbackToDefault: false }),
      siteDomain,
      accentColor: this.accentColor,
      accentTint: this.accentTint,
      accentShade: this.accentShade,
      toEmail: recipientEmail,
      buyerEmail,
      buyerName,
      recipientName,
      personalMessage,
      gift: {
        tierName,
        benefits,
        duration,
        isMonthly: cadence === 'month',
        link: giftLink,
        expiresAt: this.formatDate(expiresAt),
      },
    });
    const subject = this.t('{buyerName} sent you a gift', {
      buyerName,
      interpolation: { escapeValue: false },
    });

    const tags = [GIFT_DELIVERY_EMAIL_TAG];
    const mailgunTagFromConfig = this.config.get('bulkEmail:mailgun:tag');
    if (typeof mailgunTagFromConfig === 'string' && mailgunTagFromConfig.length > 0) {
      tags.push(mailgunTagFromConfig);
    }

    if (!this.bulkMailer.isConfigured()) {
      await this.transactionalMailer.send({
        to: recipientEmail,
        subject,
        html,
        text,
        from: this.getFromAddress(),
        replyTo: this.getReplyToAddress(),
        forceTextContent: true,
        tags,
        disableTracking: true,
      });

      return { providerMessageId: null };
    }

    const response = await this.bulkMailer.send(
      {
        subject,
        html,
        plaintext: text,
        from: this.getFromAddress(),
        replyTo: this.getReplyToAddress(),
        tags,
        disable_tracking: true,
      },
      { [recipientEmail]: {} },
      [],
    );
    const providerMessageId = getMailgunMessageId(response) ?? null;

    if (!providerMessageId) {
      throw new errors.EmailError({
        message: 'Bulk Mailgun did not accept gift delivery',
        code: 'EMAIL_NOT_ACCEPTED',
      });
    }

    return { providerMessageId };
  }
}
