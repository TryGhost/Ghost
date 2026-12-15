import { IncomingRecommendationEmailRenderer } from './incoming-recommendation-email-renderer';
import { RecommendationService } from './recommendation-service';
import type { GhostLogger } from '@tryghost/logging';
import { type Condition, builder as f, parseCondition } from '../../../lib/filters';

export type IncomingRecommendation = {
  id: string;
  title: string;
  url: URL;
  excerpt: string | null;
  favicon: URL | null;
  featuredImage: URL | null;
  recommendingBack: boolean;
};

export type Report = {
  startDate: Date;
  endDate: Date;
  recommendations: IncomingRecommendation[];
};

type Mention = {
  id: string;
  source: URL;
  sourceTitle: string;
  sourceSiteTitle: string | null;
  sourceAuthor: string | null;
  sourceExcerpt: string | null;
  sourceFavicon: URL | null;
  sourceFeaturedImage: URL | null;
};

type MentionMeta = {
  pagination: {
    page: number;
    limit: number;
    pages: number;
    total: number;
    next: null | number;
    prev: null | number;
  };
};

type MentionsAPI = {
  refreshMentions(options: { filter: Condition; limit: number | 'all' }): Promise<void>;
  listMentions(options: {
    filter: Condition;
    page: number;
    limit: number | 'all';
  }): Promise<{ data: Mention[]; meta?: MentionMeta }>;
};

export type EmailRecipient = {
  email: string;
};

type EmailService = {
  send(to: string, subject: string, html: string, text: string): Promise<void>;
};

export class IncomingRecommendationService {
  #mentionsApi: MentionsAPI;
  #recommendationService: RecommendationService;

  #emailService: EmailService;
  #emailRenderer: IncomingRecommendationEmailRenderer;
  #getEmailRecipients: () => Promise<EmailRecipient[]>;
  #logging: Pick<GhostLogger, 'info' | 'error'>;

  constructor(deps: {
    recommendationService: RecommendationService;
    mentionsApi: MentionsAPI;
    emailService: EmailService;
    emailRenderer: IncomingRecommendationEmailRenderer;
    getEmailRecipients: () => Promise<EmailRecipient[]>;
    logging: Pick<GhostLogger, 'info' | 'error'>;
  }) {
    this.#recommendationService = deps.recommendationService;
    this.#logging = deps.logging;
    this.#mentionsApi = deps.mentionsApi;
    this.#emailService = deps.emailService;
    this.#emailRenderer = deps.emailRenderer;
    this.#getEmailRecipients = deps.getEmailRecipients;
  }

  async init() {
    // When we boot, it is possible that we missed some webmentions from other sites recommending you
    // More importantly, we might have missed some deletes which we can detect.
    // So we do a slow revalidation of all incoming recommendations
    // This also prevents doing multiple external fetches when doing quick reboots of Ghost after each other (requires Ghost to be up for at least 15 seconds)
    if (!process.env.NODE_ENV?.startsWith('test') && process.env.NODE_ENV !== 'development') {
      setTimeout(
        () => {
          this.#logging.info('Updating incoming recommendations on boot');
          this.#updateIncomingRecommendations().catch((err) => {
            this.#logging.error('Failed to update incoming recommendations on boot', err);
          });
        },
        15 * 1000 + Math.random() * 5 * 60 * 1000,
      );
    }
  }

  #getMentionFilter() {
    return parseCondition(`source:~$'/.well-known/recommendations.json'`);
  }

  async #updateIncomingRecommendations() {
    // We refresh all incoming recommendations, including:
    // - recommendations that were not verified, as the verification could have failed
    // - recommendations that were deleted previously. Implementation note: given that we have `deleted:false` as default filter in the Mention model, we need to override it here
    const filter = f.and(this.#getMentionFilter(), f.in('deleted', [true, false]));
    await this.#mentionsApi.refreshMentions({ filter, limit: 100 });
  }

  async #mentionToIncomingRecommendation(mention: Mention): Promise<IncomingRecommendation | null> {
    try {
      const url = new URL(
        mention.source.toString().replace(/\/.well-known\/recommendations\.json$/, ''),
      );

      // Check if we are also recommending this URL
      const existing = await this.#recommendationService.readRecommendationByUrl(url);
      const recommendingBack = !!existing;

      return {
        id: mention.id,
        title: mention.sourceSiteTitle || mention.sourceTitle,
        url,
        excerpt: mention.sourceExcerpt,
        favicon: mention.sourceFavicon,
        featuredImage: mention.sourceFeaturedImage,
        recommendingBack,
      };
    } catch (e) {
      this.#logging.error('Failed to parse mention to incoming recommendation data type', e);
    }
    return null;
  }

  async sendRecommendationEmail(mention: Mention) {
    const recommendation = await this.#mentionToIncomingRecommendation(mention);
    if (!recommendation) {
      return;
    }
    const recipients = await this.#getEmailRecipients();

    for (const recipient of recipients) {
      const subject = await this.#emailRenderer.renderSubject(recommendation);
      const html = await this.#emailRenderer.renderHTML(recommendation, recipient);
      const text = await this.#emailRenderer.renderText(recommendation, recipient);

      await this.#emailService.send(recipient.email, subject, html, text);
    }
  }

  async listIncomingRecommendations(options: {
    page?: number;
    limit?: number | 'all';
  }): Promise<{ incomingRecommendations: IncomingRecommendation[]; meta?: MentionMeta }> {
    const page = options.page ?? 1;
    const limit = options.limit ?? 5;
    const filter = this.#getMentionFilter();

    const mentions = await this.#mentionsApi.listMentions({ filter, page, limit });
    const mentionsToIncomingRecommendations = await Promise.all(
      mentions.data.map((mention) => this.#mentionToIncomingRecommendation(mention)),
    );
    const incomingRecommendations = mentionsToIncomingRecommendations.filter(
      (recommendation): recommendation is IncomingRecommendation => !!recommendation,
    );

    return {
      incomingRecommendations,
      meta: mentions.meta,
    };
  }
}
