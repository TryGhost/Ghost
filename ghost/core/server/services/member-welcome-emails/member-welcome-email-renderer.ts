import { finalize } from '../../lib/email-rendering/finalize';
import { IncorrectUsageError } from '@tryghost/errors';
import Handlebars from 'handlebars';
import { utils } from '@tryghost/kg-default-nodes';
import { replace as replaceLinks } from '../../lib/link-replacer';
import * as emailDesign from '../../lib/email-rendering/email-design';
import { MESSAGES } from './constants';

const { wrapReplacementStrings } = utils.replacementStrings;

type TemplateName =
  | 'baseStyles'
  | 'contentStyles'
  | 'cardStyles'
  | 'styles'
  | 'emailWrapper'
  | 'wrapper';
type Member = { name?: string | null; email?: string; uuid?: string };
type SiteSettings = {
  title: string;
  url: string;
  accentColor?: string;
  iconUrl?: string | null;
  locale?: string;
};
type Translate = (key: string, options?: object) => string;
type Dependencies = {
  t: Translate;
  dir?: (locale: string) => string;
  labs: object;
  urlUtils: { transformReadyToAbsolute: (lexical: string) => string };
  linkTracking: {
    addAutomationTrackingToUrl: (
      url: URL,
      revisionId: string,
      stepId: string,
      uuid: string,
    ) => Promise<URL>;
  };
  registerHelpers: (handlebars: typeof Handlebars, labs: object, t: Translate) => void;
  renderLexical: (lexical: string, options: { target: 'email'; design: object }) => Promise<string>;
  readTemplate: (name: TemplateName) => string;
};
type RenderOptions = {
  lexical: string;
  subject: string;
  designSettings?: Record<string, unknown> | null;
  siteSettings: SiteSettings;
  getUnsubscribeUrl?: (memberUuid: string | undefined) => string;
  trackClicks?: boolean;
  automationActionRevisionId?: string | null;
};
type Recipient = { member: Member; automationRunStepId?: string | null };
type ReplacementDefinition = {
  id: string;
  token: RegExp;
  getValue: (recipient: Recipient) => string;
  trusted: boolean;
};
type RenderedTemplate = {
  html: string;
  text: string;
  subject: string;
  replacementDefinitions: ReplacementDefinition[];
};

const REPLACEMENT_REGEX = /%%\{(\w+?)(?:,? *"(.*?)")?\}%%/g;
const UNMATCHED_TOKEN_REGEX = /%%\{.*?\}%%/g;
const PLACEHOLDER_REGEX = /%%\{(\w+)\}%%/g;
// Marks member placeholders while unknown tokens are removed, so that removal can't reach them.
const MARKER = '\uE000';
const MARKED_PLACEHOLDER_REGEX = /\uE000(\w+)\uE000/g;
// Stand-ins for the tracking parameters until the URL is a string, as the newsletter renderer
// does with `--uuid--`: URL objects percent-encode `%%{...}%%`.
const UUID_MARKER = '--uuid--';
const STEP_ID_MARKER = '--step-id--';
// Only the m and step values: the redirect path, which includes the site's own path, may
// contain the marker text too.
const UUID_PARAM_REGEX = new RegExp(`([?&])m=${UUID_MARKER}(?=&|$)`);
const STEP_ID_PARAM_REGEX = new RegExp(`([?&])step=${STEP_ID_MARKER}(?=&|$)`);

const MEMBER_VALUES: Record<string, (recipient: Recipient) => string | null | undefined> = {
  first_name: ({ member }) => {
    const name = member.name?.trim();
    if (!name) {
      return undefined;
    }
    return name.split(/\s+/)[0];
  },
  name: ({ member }) => member.name,
  email: ({ member }) => member.email,
  uuid: ({ member }) => member.uuid,
};

// Server-generated values, inserted unescaped as newsletters do.
const TRUSTED_IDS = new Set(['uuid', 'step_id', 'unsubscribe_url', 'list_unsubscribe']);

// The token names authors can write in content and subjects; anything else is removed.
const CONTENT_TOKEN_IDS = [...Object.keys(MEMBER_VALUES), 'site_title', 'site_url'];
// Lexical renders `{token}` as inline code; this matches those wrappers so they can be removed.
const CODE_WRAPPED_TOKEN_REGEX = new RegExp(
  `<code>(\\{(?:${CONTENT_TOKEN_IDS.join('|')})(?:\\s*,?\\s*"[^"]*")?\\})<\\/code>`,
  'g',
);

export class MemberWelcomeEmailRenderer {
  Handlebars: typeof Handlebars;
  #wrapperTemplate: Handlebars.TemplateDelegate;
  #dir: Dependencies['dir'];
  #urlUtils: Dependencies['urlUtils'];
  #linkTracking: Dependencies['linkTracking'];
  #renderLexical: Dependencies['renderLexical'];

  constructor({
    t,
    dir,
    labs,
    urlUtils,
    linkTracking,
    registerHelpers,
    renderLexical,
    readTemplate,
  }: Dependencies) {
    this.#dir = dir;
    this.#urlUtils = urlUtils;
    this.#linkTracking = linkTracking;
    this.#renderLexical = renderLexical;
    this.Handlebars = Handlebars.create();
    registerHelpers(this.Handlebars, labs, t);
    const partials = [
      'baseStyles',
      'contentStyles',
      'cardStyles',
      'styles',
      'emailWrapper',
    ] as const;
    for (const partial of partials) {
      this.Handlebars.registerPartial(partial, readTemplate(partial));
    }
    this.#wrapperTemplate = this.Handlebars.compile(readTemplate('wrapper'));
  }

  /**
   * Resolves the tokens authors write in content and subjects. Site tokens become their values,
   * member tokens become `%%{<id>}%%` placeholders, and unknown tokens are removed.
   * Supports fallback values: {first_name, "friend"} renders "friend" if name is empty
   */
  #resolveTokens({
    text,
    siteSettings,
    placeholderFor,
    escapeHtml = false,
  }: {
    text: string;
    siteSettings: SiteSettings;
    placeholderFor: (property: string, fallback: string | undefined) => string;
    escapeHtml?: boolean;
  }): string {
    const siteValues: Record<string, string> = {
      site_title: siteSettings.title,
      site_url: siteSettings.url,
    };

    const processed = wrapReplacementStrings(text).replace(
      REPLACEMENT_REGEX,
      (match, property, fallback) => {
        if (Object.hasOwn(MEMBER_VALUES, property)) {
          return `${MARKER}${placeholderFor(property, fallback)}${MARKER}`;
        }
        if (Object.hasOwn(siteValues, property)) {
          const resolved = siteValues[property] || fallback || '';
          return escapeHtml ? this.Handlebars.Utils.escapeExpression(resolved) : resolved;
        }
        return match;
      },
    );

    return processed
      .replace(UNMATCHED_TOKEN_REGEX, '')
      .replace(MARKED_PLACEHOLDER_REGEX, '%%{$1}%%');
  }

  /**
   * Renders a member welcome email as a template that every recipient can share. Member values
   * stay as `%%{<id>}%%` placeholders; `personalize` fills them in for one recipient.
   */
  async render({
    lexical,
    subject,
    designSettings,
    siteSettings,
    getUnsubscribeUrl,
    trackClicks = false,
    automationActionRevisionId = null,
  }: RenderOptions): Promise<RenderedTemplate> {
    designSettings = designSettings || {};

    const design = emailDesign.getEmailDesign({
      accentColor: siteSettings.accentColor,
      backgroundColor: designSettings.background_color,
      buttonColor: designSettings.button_color,
      buttonCorners: designSettings.button_corners,
      buttonStyle: designSettings.button_style,
      dividerColor: designSettings.divider_color,
      headerBackgroundColor: designSettings.header_background_color,
      imageCorners: designSettings.image_corners,
      linkColor: designSettings.link_color,
      linkStyle: designSettings.link_style,
      postTitleColor: null,
      sectionTitleColor: designSettings.section_title_color,
      titleFontWeight: designSettings.title_font_weight,
    });

    let content;
    try {
      const absoluteLexical = this.#urlUtils.transformReadyToAbsolute(lexical);
      content = await this.#renderLexical(absoluteLexical, { target: 'email', design });
    } catch (err) {
      throw new IncorrectUsageError({
        message: MESSAGES.INVALID_LEXICAL_STRUCTURE,
        context: err instanceof Error ? err.message : undefined,
      });
    }

    // Remove <code> wrappers around replacement strings (Lexical treats curly braces as inline code)
    content = content.replace(CODE_WRAPPED_TOKEN_REGEX, '$1');

    // A token with a fallback gets its own placeholder, whose value applies the fallback.

    const getters = new Map<string, (recipient: Recipient) => string>();
    for (const [id, getValue] of Object.entries(MEMBER_VALUES)) {
      getters.set(id, (recipient) => getValue(recipient) || '');
    }
    getters.set('step_id', (recipient) => recipient.automationRunStepId || '');
    if (getUnsubscribeUrl) {
      getters.set('unsubscribe_url', (recipient) => getUnsubscribeUrl(recipient.member.uuid));
    }

    const fallbackIds = new Map<string, string>();
    const placeholderFor = (property: string, fallback: string | undefined) => {
      if (!fallback) {
        return property;
      }
      const key = JSON.stringify([property, fallback]);
      let id = fallbackIds.get(key);
      if (!id) {
        id = `${property}_${fallbackIds.size + 2}`;
        fallbackIds.set(key, id);
        getters.set(id, (recipient) => MEMBER_VALUES[property](recipient) || fallback);
      }
      return id;
    };

    const contentWithPlaceholders = this.#resolveTokens({
      text: content,
      siteSettings,
      placeholderFor,
      escapeHtml: true,
    });
    const subjectWithPlaceholders = this.#resolveTokens({
      text: subject,
      siteSettings,
      placeholderFor,
    });

    // Resolve relative links, including Ghost Portal routes such as #/portal/signup,
    // while preserving document-local anchors such as #section.
    const contentWithAbsoluteLinks = await replaceLinks(
      contentWithPlaceholders,
      async (url, originalPath) => {
        const isDocumentAnchor = originalPath.startsWith('#') && !originalPath.startsWith('#/');
        if (isDocumentAnchor) {
          return originalPath;
        }
        // A whole-href placeholder stays as written, as in newsletters: its value is only known
        // per recipient, so neither the site URL nor tracking can be added to it here.
        if (/^%%\{\w+\}%%$/.test(originalPath)) {
          return originalPath;
        }
        // Parsing percent-encodes placeholders in the path (`%%{uuid}%%` becomes `%%%7Buuid%7D%%`).
        const urlWithPlaceholders = url.toString().replace(/%%%7B(\w+)%7D%%/gi, '%%{$1}%%');
        const isTrackable = ['http:', 'https:'].includes(url.protocol);
        // The redirect fills in only %%{uuid}%% (from ?m=), so a link with any other member
        // placeholder can't share one redirect across recipients and stays untracked.
        const hasOtherPlaceholders = [...urlWithPlaceholders.matchAll(PLACEHOLDER_REGEX)].some(
          ([, id]) => id !== 'uuid',
        );
        if (trackClicks && automationActionRevisionId && isTrackable && !hasOtherPlaceholders) {
          const trackedUrl = await this.#linkTracking.addAutomationTrackingToUrl(
            url,
            automationActionRevisionId,
            STEP_ID_MARKER,
            UUID_MARKER,
          );
          return trackedUrl
            .toString()
            .replace(UUID_PARAM_REGEX, '$1m=%%{uuid}%%')
            .replace(STEP_ID_PARAM_REGEX, '$1step=%%{step_id}%%');
        }
        return urlWithPlaceholders;
      },
      { base: siteSettings.url },
    );

    const managePreferencesUrl = new URL('#/portal/account/newsletters', siteSettings.url).href;
    const year = new Date().getFullYear();
    const headerImage = designSettings.header_image || null;
    const showHeaderIcon =
      designSettings.show_header_icon !== false && Boolean(siteSettings.iconUrl);
    const showHeaderTitle = designSettings.show_header_title !== false;
    const showBadge = designSettings.show_badge !== false;
    const bodyFontCategory = designSettings.body_font_category === 'serif' ? 'serif' : 'sans_serif';

    const html = this.#wrapperTemplate({
      content: contentWithAbsoluteLinks,
      emailTitle: subjectWithPlaceholders,
      subject: subjectWithPlaceholders,
      footerContent: designSettings.footer_content || null,
      hasHeaderContent: Boolean(headerImage || showHeaderIcon || showHeaderTitle),
      headerImage,
      showBadge,
      showHeaderIcon,
      showHeaderName: false,
      showHeaderTitle,
      site: {
        iconUrl: siteSettings.iconUrl || null,
        title: siteSettings.title,
        url: siteSettings.url,
        locale: siteSettings.locale || 'en',
        direction: (this.#dir && this.#dir(siteSettings.locale || 'en')) || 'ltr',
      },
      siteTitle: siteSettings.title,
      siteUrl: siteSettings.url,
      managePreferencesUrl,
      unsubscribeUrl: getUnsubscribeUrl ? '%%{unsubscribe_url}%%' : null,
      year,
      ctaBgColors: ['grey', 'blue', 'green', 'yellow', 'red', 'pink', 'purple', 'white'],
      ...design,
      // The shared partials need these values. Welcome emails have no design options, so they keep today's look.
      ...emailDesign.getEmailDesignOptions(),
      classes: {
        container: 'container',
        content: bodyFontCategory !== 'serif' ? 'post-content-sans-serif' : 'post-content',
      },
    });

    const { html: inlinedHtml, plaintext: text } = finalize(html);

    const usedIds = new Set(
      [...`${inlinedHtml}${subjectWithPlaceholders}`.matchAll(PLACEHOLDER_REGEX)].map(
        ([, id]) => id,
      ),
    );

    const replacementDefinitions: ReplacementDefinition[] = [...getters]
      .filter(([id]) => usedIds.has(id))
      .map(([id, getValue]) => ({
        id,
        token: new RegExp(`%%\\{${id}\\}%%`, 'g'),
        getValue,
        trusted: TRUSTED_IDS.has(id),
      }));
    if (getUnsubscribeUrl) {
      replacementDefinitions.push({
        id: 'list_unsubscribe',
        token: /%%\{list_unsubscribe\}%%/g,
        getValue: (recipient) => getUnsubscribeUrl(recipient.member.uuid),
        trusted: true,
      });
    }

    return {
      html: inlinedHtml,
      text,
      subject: subjectWithPlaceholders,
      replacementDefinitions,
    };
  }

  /**
   * Fills in a rendered template's placeholders for one recipient, as Mailgun does with
   * recipient variables: one pass over each string, so an inserted value is never scanned
   * again. Values that aren't trusted are HTML-escaped in the HTML body only, with Handlebars'
   * escapeExpression, as newsletters escape their `_html` recipient variables.
   */
  personalize(
    { html, text, subject, replacementDefinitions }: RenderedTemplate,
    recipient: Recipient,
  ) {
    const values = new Map<string, { value: string; htmlValue: string }>();
    for (const definition of replacementDefinitions) {
      const value = definition.getValue(recipient);
      values.set(definition.id, {
        value,
        htmlValue: definition.trusted ? value : this.Handlebars.Utils.escapeExpression(value),
      });
    }
    const fill = (str: string, key: 'value' | 'htmlValue') =>
      str.replace(PLACEHOLDER_REGEX, (match, id) => values.get(id)?.[key] ?? match);
    return {
      html: fill(html, 'htmlValue'),
      text: fill(text, 'value'),
      subject: fill(subject, 'value'),
      listUnsubscribe: values.get('list_unsubscribe')?.value,
    };
  }
}
