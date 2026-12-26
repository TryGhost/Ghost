import assert from 'node:assert/strict';
import * as cheerio from 'cheerio/slim';
import sinon from 'sinon';
import { GiftEmailService } from '../../../../../core/server/services/gifts/gift-email-service';
import { buildGiftManageUrl } from '../../../../../core/server/services/gifts/gift-manage-link';
import type { ConfigInstance } from '../../../../../core/shared/config/loader';

type GiftEmailServiceDeps = ConstructorParameters<typeof GiftEmailService>[0];
type TransactionalMessage = Parameters<GiftEmailServiceDeps['transactionalMailer']['send']>[0];
type BulkSendArgs = Parameters<GiftEmailServiceDeps['bulkMailer']['send']>;
type BulkMessage = BulkSendArgs[0];
type PurchaseConfirmationData = Parameters<GiftEmailService['sendPurchaseConfirmation']>[0];
type TranslateOptions = { interpolation?: { escapeValue?: boolean }; [key: string]: unknown };

const transactionalBodyFields: Array<'html' | 'text'> = ['html', 'text'];
const bulkBodyFields: Array<'html' | 'plaintext'> = ['html', 'plaintext'];

describe('GiftEmailService', function () {
  let transactionalMailer: {
    send: sinon.SinonStub<[TransactionalMessage], Promise<unknown>>;
  };
  let bulkMailer: {
    isConfigured: sinon.SinonStub<[], boolean>;
    send: sinon.SinonStub<[BulkMessage, BulkSendArgs[1], BulkSendArgs[2]], Promise<unknown>>;
  };
  let service: GiftEmailService;
  let config: { get: sinon.SinonStubbedMember<ConfigInstance['get']> };

  const settingsCache = {
    get: (key: string) => {
      if (key === 'title') {
        return 'Test Site';
      }
      if (key === 'accent_color') {
        return '#ff5500';
      }

      return '';
    },
  };

  const urlUtils = {
    getSiteUrl: () => 'https://example.com/',
  };

  const getFromAddress = () => 'Test Site <noreply@example.com>';
  const getReplyToAddress = () => 'support@example.com';

  const blogIcon = {
    getIconUrl: () => 'https://example.com/icon.png',
  };

  const translate =
    (translations: Record<string, string> = {}) =>
    (key: string, options: TranslateOptions = {}) => {
      const translatedKey = translations[key] || key;
      const escapeValue = options.interpolation?.escapeValue !== false;
      const params = { ...options };
      delete params.interpolation;

      return translatedKey.replace(/\{(\w+)\}/g, (_, name) => {
        if (params[name] === undefined) {
          return `{${name}}`;
        }
        const value = String(params[name]);

        return escapeValue
          ? value
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;')
              .replace(/"/g, '&quot;')
              .replace(/\//g, '&#x2F;')
              .replace(/'/g, '&#39;')
          : value;
      });
    };

  const defaultData: PurchaseConfirmationData = {
    buyerEmail: 'buyer@example.com',
    token: 'abc-123',
    tierName: 'Gold',
    cadence: 'year',
    duration: 1,
    scheduledAt: null,
    expiresAt: new Date('2027-04-07'),
  };

  beforeEach(function () {
    config = { get: sinon.stub() };
    transactionalMailer = {
      send: sinon.stub<[TransactionalMessage], Promise<unknown>>().resolves(),
    };
    bulkMailer = {
      isConfigured: sinon.stub<[], boolean>().returns(true),
      send: sinon
        .stub<[BulkMessage, BulkSendArgs[1], BulkSendArgs[2]], Promise<unknown>>()
        .resolves({ id: '<provider-123>' }),
    };
    service = new GiftEmailService({
      config,
      transactionalMailer,
      bulkMailer,
      settingsCache,
      urlUtils,
      getFromAddress,
      getReplyToAddress,
      blogIcon,
      t: translate(),
      getManageSecret: () => null,
    });
  });

  afterEach(function () {
    sinon.restore();
  });

  it('sends to the buyer email with correct subject and from address', async function () {
    await service.sendPurchaseConfirmation(defaultData);

    sinon.assert.calledOnce(transactionalMailer.send);
    sinon.assert.calledWith(
      transactionalMailer.send,
      sinon.match({
        to: 'buyer@example.com',
        subject: 'Your gift is ready',
        from: 'Test Site <noreply@example.com>',
        replyTo: 'support@example.com',
        disableTracking: true,
      }),
    );
  });

  it('tells the buyer an email gift is on its way to the recipient', async function () {
    await service.sendPurchaseConfirmation({
      ...defaultData,
      recipientEmail: 'recipient@example.com',
    });

    const message = transactionalMailer.send.firstCall.firstArg;
    assert.equal(message.subject, 'Your gift is on its way');
    for (const field of transactionalBodyFields) {
      sinon.assert.match(message[field], sinon.match('recipient@example.com'));
      sinon.assert.match(message[field], sinon.match('is on its way to'));
      sinon.assert.match(
        message[field],
        sinon.match((value) => !value.includes('has been sent to')),
      );
      sinon.assert.match(message[field], sinon.match('You can also share the link below yourself'));
    }
  });

  describe('purchase confirmation wording', function () {
    const giftId = '6b167c116e2a8031d7e12d84';
    const secret = 'members-link-secret';
    const manageUrl = buildGiftManageUrl('https://example.com/', giftId, secret);
    const giftLink = 'https://example.com/gift/abc-123';
    const expiry = 'The link expires on 7 Apr 2027 and can only be redeemed once.';
    const footer = '---\nThis message was sent from example.com to buyer@example.com.';
    const share = 'You can also share the link below yourself.';
    const scheduledGift: Partial<PurchaseConfirmationData> = {
      recipientEmail: 'recipient@example.com',
      scheduledAt: new Date('2099-12-24T09:00:00.000Z'),
    };

    // A gift id and secret are always given, so only the kind of gift decides on the link.
    async function sendReceipt(
      data: Partial<PurchaseConfirmationData>,
      getManageSecret: () => string | null = () => secret,
    ) {
      const receiptService = new GiftEmailService({
        config,
        transactionalMailer,
        bulkMailer,
        settingsCache,
        urlUtils,
        getFromAddress,
        getReplyToAddress,
        blogIcon,
        t: translate(),
        getManageSecret,
      });
      await receiptService.sendPurchaseConfirmation({ ...defaultData, giftId, ...data });

      sinon.assert.calledOnce(transactionalMailer.send);
      return transactionalMailer.send.firstCall.firstArg;
    }

    // The paragraphs between the heading and the footer, as they read and as they are styled.
    function getParagraphs(html: string) {
      const body = html.slice(html.indexOf('</h1>'), html.indexOf('This message was sent from'));
      return [...body.matchAll(/<p style="([^"]*)">([\s\S]*?)<\/p>/g)].map(
        ([, style, content]) => ({
          style,
          content,
          text: cheerio.load(content, null, false).text(),
        }),
      );
    }

    for (const { cadence, duration, name } of [
      { cadence: 'year', duration: 1, name: '1-year' },
      { cadence: 'month', duration: 3, name: '3-month' },
    ] as const) {
      const sending = `Thank you for your support. Your gift — a ${name} Gold membership to Test Site — will be sent to recipient@example.com on 24 Dec 2099.`;

      it(`tells the buyer when a scheduled ${name} gift will be sent, and how to change it`, async function () {
        const message = await sendReceipt({ ...scheduledGift, cadence, duration });

        assert.equal(message.subject, 'Your gift will be sent on 24 Dec 2099');
        assert.deepEqual(message.text.split('\n\n'), [
          'Your gift is scheduled',
          `${sending} Wrong email or date? Change delivery details: ${manageUrl}`,
          share,
          giftLink,
          expiry,
          footer,
        ]);

        const paragraphs = getParagraphs(message.html);
        assert.match(message.html, />Your gift is scheduled<\/h1>/);
        assert.deepEqual(
          paragraphs.map(({ text }) => text),
          [`${sending} Wrong email or date? Change delivery details`, share, giftLink, expiry],
        );
        assert.equal(paragraphs[1].style, paragraphs[0].style);
        assert.match(paragraphs[0].content, new RegExp(`<strong>${name}</strong>`));
      });
    }

    it('links to the page for that gift, in the accent colour', async function () {
      const message = await sendReceipt(scheduledGift);

      const [intro] = getParagraphs(message.html);
      const [, href, style] =
        intro.content.match(
          /Wrong email or date\? <a href="([^"]*)"[^>]*style="([^"]*)"[^>]*>Change delivery details<\/a>$/,
        ) ?? [];
      assert.equal(href, manageUrl);
      assert.match(style, /color: #ff5500;/);
      assert.match(style, /text-decoration: none;/);
    });

    const receiptsWithoutLink: Array<{
      name: string;
      data: Partial<PurchaseConfirmationData>;
      getManageSecret?: () => string | null;
      heading: string;
      intro: string[];
    }> = [
      {
        name: 'a scheduled gift whose link cannot be signed',
        data: scheduledGift,
        getManageSecret: () => null,
        heading: 'Your gift is scheduled',
        intro: [
          'Thank you for your support. Your gift — a 1-year Gold membership to Test Site — will be sent to recipient@example.com on 24 Dec 2099.',
          share,
        ],
      },
      {
        name: 'a gift sent straight away',
        data: { recipientEmail: 'recipient@example.com' },
        heading: 'Your gift is on its way',
        intro: [
          `Thank you for your support. Your gift — a 1-year Gold membership to Test Site — is on its way to recipient@example.com. ${share}`,
        ],
      },
      {
        name: 'a gift the buyer shares themselves',
        data: { recipientEmail: null },
        heading: 'Your gift is ready',
        intro: [
          "Thank you for your support. Share the link below with whoever you'd like to gift them a 1-year Gold membership to Test Site.",
        ],
      },
    ];

    for (const { name, data, getManageSecret, heading, intro } of receiptsWithoutLink) {
      it(`has no delivery details link for ${name}`, async function () {
        const message = await sendReceipt(data, getManageSecret);

        assert.deepEqual(message.text.split('\n\n'), [heading, ...intro, giftLink, expiry, footer]);
        assert.ok(message.html.includes(`>${heading}</h1>`));
        assert.deepEqual(
          getParagraphs(message.html).map(({ text }) => text),
          [...intro, giftLink, expiry],
        );
        assert.ok(!message.html.includes('/portal/gift/manage/'));
      });
    }
  });

  it('sends a best-effort buyer confirmation after recipient acceptance', async function () {
    await service.sendGiftSentConfirmation({
      buyerEmail: 'buyer@example.com',
      recipientEmail: 'recipient@example.com',
      token: 'abc-123',
      expiresAt: new Date('2027-04-07'),
    });

    const message = transactionalMailer.send.firstCall.firstArg;
    sinon.assert.match(message, {
      to: 'buyer@example.com',
      subject: 'Your gift has been sent',
      replyTo: 'support@example.com',
      disableTracking: true,
    });
    for (const field of transactionalBodyFields) {
      sinon.assert.match(message[field], sinon.match('recipient@example.com'));
      sinon.assert.match(message[field], sinon.match('https://example.com/gift/abc-123'));
    }
  });

  it('tells the buyer to share the gift link after permanent delivery failure', async function () {
    await service.sendDeliveryFailureNotification({
      buyerEmail: 'buyer@example.com',
      recipientEmail: 'recipient@example.com',
      token: 'abc-123',
      expiresAt: new Date('2027-04-07'),
    });

    const message = transactionalMailer.send.firstCall.firstArg;
    sinon.assert.match(message, {
      to: 'buyer@example.com',
      subject: "We couldn't deliver your gift",
      replyTo: 'support@example.com',
      disableTracking: true,
    });
    assert.equal(message.tags, undefined);
    for (const field of transactionalBodyFields) {
      sinon.assert.match(message[field], sinon.match('recipient@example.com'));
      sinon.assert.match(message[field], sinon.match('https://example.com/gift/abc-123'));
      sinon.assert.match(message[field], sinon.match('Send them the gift link below'));
    }
  });

  it('includes gift link, tier name, and cadence in both HTML and text', async function () {
    await service.sendPurchaseConfirmation(defaultData);

    const msg = transactionalMailer.send.getCall(0).args[0];

    for (const field of transactionalBodyFields) {
      sinon.assert.match(msg[field], sinon.match('https://example.com/gift/abc-123'));
      sinon.assert.match(msg[field], sinon.match('Gold'));
    }
    sinon.assert.match(msg.html, sinon.match('<strong>1-year</strong>'));
    sinon.assert.match(msg.text, sinon.match('1-year'));
  });

  it('formats month cadence correctly', async function () {
    await service.sendPurchaseConfirmation({ ...defaultData, cadence: 'month' });

    const message = transactionalMailer.send.firstCall.firstArg;
    sinon.assert.match(message.html, sinon.match('<strong>1-month</strong>'));
    sinon.assert.match(message.text, sinon.match('1-month'));
  });

  it('formats the expiry date with the active locale', async function () {
    const localizedSettingsCache = {
      get: (key: string) => {
        if (key === 'title') {
          return 'Test Site';
        }
        if (key === 'accent_color') {
          return '#ff5500';
        }
        if (key === 'locale') {
          return 'fr';
        }

        return '';
      },
    };
    const localizedService = new GiftEmailService({
      config,
      transactionalMailer,
      bulkMailer,
      settingsCache: localizedSettingsCache,
      urlUtils,
      getFromAddress,
      getReplyToAddress,
      blogIcon,
      t: translate(),
      getManageSecret: () => null,
    });

    await localizedService.sendPurchaseConfirmation(defaultData);

    const msg = transactionalMailer.send.getCall(0).args[0];
    const expectedDate = new Intl.DateTimeFormat('fr', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Etc/UTC',
    }).format(defaultData.expiresAt);

    sinon.assert.match(msg.html, sinon.match(expectedDate));
    sinon.assert.match(msg.text, sinon.match(expectedDate));
  });

  it('falls back to site domain when site title is undefined', async function () {
    const noTitleSettingsCache = {
      get: (key: string) => {
        if (key === 'title') {
          return undefined;
        }
        if (key === 'accent_color') {
          return '#ff5500';
        }

        return '';
      },
    };

    const noTitleService = new GiftEmailService({
      config,
      transactionalMailer,
      bulkMailer,
      settingsCache: noTitleSettingsCache,
      urlUtils,
      getFromAddress,
      getReplyToAddress,
      blogIcon,
      t: translate(),
      getManageSecret: () => null,
    });
    await noTitleService.sendPurchaseConfirmation(defaultData);

    sinon.assert.calledWith(
      transactionalMailer.send,
      sinon.match.has('text', sinon.match('membership to example.com')),
    );
  });

  it('escapes user-controlled values containing HTML in the purchase confirmation HTML', async function () {
    const hostileSettingsCache = {
      get: (key: string) => {
        if (key === 'title') {
          return 'Evil <script>alert(1)</script> Site';
        }
        if (key === 'accent_color') {
          return '#ff5500';
        }
        return '';
      },
    };

    const hostileService = new GiftEmailService({
      config,
      transactionalMailer,
      bulkMailer,
      settingsCache: hostileSettingsCache,
      urlUtils,
      getFromAddress,
      getReplyToAddress,
      blogIcon,
      t: translate(),
      getManageSecret: () => null,
    });
    await hostileService.sendPurchaseConfirmation({
      ...defaultData,
      buyerEmail: 'buyer">@example.com',
      tierName: 'Gold <img src=x onerror=alert(1)>',
    });

    const msg = transactionalMailer.send.getCall(0).args[0];

    // raw markup from injected fields must not appear in the HTML body
    sinon.assert.match(
      msg.html,
      sinon.match((value) => !value.includes('<script>alert(1)</script>')),
    );
    sinon.assert.match(
      msg.html,
      sinon.match((value) => !value.includes('<img src=x onerror=alert(1)>')),
    );
    sinon.assert.match(
      msg.html,
      sinon.match((value) => !value.includes('buyer">@example.com')),
    );

    // but the structural <strong> + <a> tags from the template must still render
    sinon.assert.match(msg.html, sinon.match(/<strong>Gold &lt;img/));
    sinon.assert.match(msg.html, sinon.match(/<a class="small" href="mailto:buyer/));
  });

  describe('sendGiftDelivery', function () {
    it.each([undefined, '', 'blog-123'])(
      'sends gift delivery with site tag %s and without open or click tracking',
      async function (siteTag) {
        config.get.withArgs('bulkEmail:mailgun:tag').returns(siteTag);
        const result = await service.sendGiftDelivery({
          recipientEmail: 'recipient@example.com',
          recipientName: 'Recipient',
          buyerEmail: 'buyer@example.com',
          buyerName: 'Buyer',
          personalMessage: 'Enjoy this gift',
          token: 'abc-123',
          tierName: 'Gold',
          benefits: ['All stories'],
          cadence: 'year',
          duration: 1,
          expiresAt: new Date('2027-04-07'),
        });

        assert.deepEqual(result, { providerMessageId: 'provider-123' });
        sinon.assert.notCalled(transactionalMailer.send);
        const message = bulkMailer.send.firstCall.firstArg;
        sinon.assert.match(message, {
          subject: 'Buyer sent you a gift',
          replyTo: 'support@example.com',
          tags: ['gift-delivery', ...(siteTag ? [siteTag] : [])],
          disable_tracking: true,
        });
        assert.deepEqual(bulkMailer.send.firstCall.args[1], { 'recipient@example.com': {} });
        for (const field of bulkBodyFields) {
          sinon.assert.match(message[field], sinon.match('Recipient'));
          sinon.assert.match(message[field], sinon.match('Enjoy this gift'));
          sinon.assert.match(message[field], sinon.match('All stories'));
          sinon.assert.match(message[field], sinon.match('https://example.com/gift/abc-123'));
        }
        sinon.assert.match(
          message.plaintext,
          sinon.match('Buyer has gifted you a 1-year Gold membership to Test Site'),
        );
        sinon.assert.match(
          message.plaintext,
          sinon.match('Redeem your gift:\nhttps://example.com/gift/abc-123'),
        );
        sinon.assert.match(
          message.plaintext,
          sinon.match(
            'This message was sent from example.com to recipient@example.com on behalf of Buyer (buyer@example.com).',
          ),
        );
        sinon.assert.match(message.html, sinon.match('Redeem your gift</a>'));
        sinon.assert.match(
          message.html,
          sinon.match((value) => !value.includes('Redeem your gift:')),
        );
        sinon.assert.match(
          message.html,
          sinon.match(
            '<strong>Buyer</strong> has gifted you a <strong>1-year</strong> <strong>Gold</strong> membership to Test Site',
          ),
        );
        sinon.assert.match(
          message.html,
          sinon.match(
            'This message was sent from example.com to recipient@example.com on behalf of Buyer (buyer@example.com).',
          ),
        );
        sinon.assert.match(message.html, sinon.match('background:#fff3ed'));
        sinon.assert.match(message.html, sinon.match('color:#bd460c'));
      },
    );

    it('shows the publication title when the publication has no icon', async function () {
      const iconlessService = new GiftEmailService({
        config,
        transactionalMailer,
        bulkMailer,
        settingsCache,
        urlUtils,
        getFromAddress,
        getReplyToAddress,
        blogIcon: { getIconUrl: () => null },
        t: translate(),
        getManageSecret: () => null,
      });

      await iconlessService.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: null,
        buyerEmail: 'buyer@example.com',
        buyerName: 'Buyer',
        personalMessage: null,
        token: 'abc-123',
        tierName: 'Gold',
        benefits: [],
        cadence: 'year',
        duration: 1,
        expiresAt: new Date('2027-04-07'),
      });

      const html = bulkMailer.send.firstCall.firstArg.html;
      assert.match(html, /<span[^>]*>Test Site<\/span>/);
      assert.doesNotMatch(html, /<img /);
    });

    it('formats the claim deadline in the publication locale and timezone', async function () {
      const siteSettingsCache = {
        get: (key: string) => {
          if (key === 'title') {
            return 'Test Site';
          }
          if (key === 'accent_color') {
            return '#ff5500';
          }
          if (key === 'locale') {
            return 'en-GB';
          }
          if (key === 'timezone') {
            return 'America/Los_Angeles';
          }
          return '';
        },
      };
      const siteDateService = new GiftEmailService({
        config,
        transactionalMailer,
        bulkMailer,
        settingsCache: siteSettingsCache,
        urlUtils,
        getFromAddress,
        getReplyToAddress,
        blogIcon,
        t: translate(),
        getManageSecret: () => null,
      });

      await siteDateService.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: null,
        buyerEmail: 'buyer@example.com',
        buyerName: 'Buyer',
        personalMessage: null,
        token: 'abc-123',
        tierName: 'Gold',
        benefits: [],
        cadence: 'year',
        duration: 1,
        expiresAt: new Date('2027-04-07T01:00:00.000Z'),
      });

      const message = bulkMailer.send.firstCall.firstArg;
      sinon.assert.match(message.html, sinon.match('6 Apr 2027'));
      sinon.assert.match(message.plaintext, sinon.match('6 Apr 2027'));
    });

    it('keeps the publication timezone when its locale is not a valid tag', async function () {
      const invalidLocaleSettingsCache = {
        get: (key: string) => {
          if (key === 'locale') {
            return 'en_US';
          }
          if (key === 'timezone') {
            return 'America/Los_Angeles';
          }
          return settingsCache.get(key);
        },
      };
      const invalidLocaleService = new GiftEmailService({
        config,
        transactionalMailer,
        bulkMailer,
        settingsCache: invalidLocaleSettingsCache,
        urlUtils,
        getFromAddress,
        getReplyToAddress,
        blogIcon,
        t: translate(),
        getManageSecret: () => null,
      });

      await invalidLocaleService.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: null,
        buyerEmail: 'buyer@example.com',
        buyerName: 'Buyer',
        personalMessage: null,
        token: 'abc-123',
        tierName: 'Gold',
        benefits: [],
        cadence: 'year',
        duration: 1,
        expiresAt: new Date('2027-04-07T01:00:00.000Z'),
      });

      const message = bulkMailer.send.firstCall.firstArg;
      sinon.assert.match(message.html, sinon.match('6 Apr 2027'));
      sinon.assert.match(message.plaintext, sinon.match('6 Apr 2027'));
    });

    it('falls back to neutral delivery colors when the accent color is invalid', async function () {
      const invalidColorSettingsCache = {
        get: (key: string) => (key === 'accent_color' ? 'invalid' : settingsCache.get(key)),
      };
      const invalidColorService = new GiftEmailService({
        config,
        transactionalMailer,
        bulkMailer,
        settingsCache: invalidColorSettingsCache,
        urlUtils,
        getFromAddress,
        getReplyToAddress,
        blogIcon,
        t: translate(),
        getManageSecret: () => null,
      });

      await invalidColorService.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: 'Recipient',
        buyerEmail: 'buyer@example.com',
        buyerName: 'Buyer',
        personalMessage: 'Enjoy this gift',
        token: 'abc-123',
        tierName: 'Gold',
        benefits: [],
        cadence: 'year',
        duration: 1,
        expiresAt: new Date('2027-04-07'),
      });

      const html = bulkMailer.send.firstCall.firstArg.html;
      sinon.assert.match(html, sinon.match('background:#F4F5F6'));
      sinon.assert.match(html, sinon.match('color:#738A94'));
    });

    it('falls back to transactional email when bulk Mailgun is not configured', async function () {
      bulkMailer.isConfigured.returns(false);

      const result = await service.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: 'Recipient',
        buyerEmail: 'buyer@example.com',
        buyerName: 'Buyer',
        personalMessage: 'Enjoy this gift',
        token: 'abc-123',
        tierName: 'Gold',
        benefits: ['All stories'],
        cadence: 'year',
        duration: 1,
        expiresAt: new Date('2027-04-07'),
      });

      assert.deepEqual(result, { providerMessageId: null });
      sinon.assert.notCalled(bulkMailer.send);
      sinon.assert.calledOnceWithExactly(
        transactionalMailer.send,
        sinon.match({
          to: 'recipient@example.com',
          subject: 'Buyer sent you a gift',
          from: 'Test Site <noreply@example.com>',
          replyTo: 'support@example.com',
          tags: ['gift-delivery'],
          disableTracking: true,
          forceTextContent: true,
          html: sinon.match('https://example.com/gift/abc-123'),
          text: sinon.match('https://example.com/gift/abc-123'),
        }),
      );
    });

    it.each([3, 6])('uses an attributive cadence for a %s-month gift', async function (duration) {
      await service.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: null,
        buyerEmail: 'buyer@example.com',
        buyerName: 'Buyer',
        personalMessage: null,
        token: 'abc-123',
        tierName: 'Gold',
        benefits: [],
        cadence: 'month',
        duration,
        expiresAt: new Date('2027-04-07'),
      });

      const message = bulkMailer.send.firstCall.firstArg;
      sinon.assert.match(message.plaintext, sinon.match(`a ${duration}-month Gold membership`));
      sinon.assert.match(message.html, sinon.match(`<strong>${duration}-month</strong>`));
      sinon.assert.match(
        message.html,
        sinon.match((value) => !value.includes(`${duration} months`)),
      );
      sinon.assert.match(
        message.plaintext,
        sinon.match((value) => !value.includes(`${duration} months`)),
      );
    });

    it('escapes recipient-controlled delivery content in HTML', async function () {
      await service.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: '<img src=x onerror=alert(1)>',
        buyerEmail: 'buyer@example.com',
        buyerName: '<script>alert(1)</script>',
        personalMessage: '<b>not markup</b>',
        token: 'abc-123',
        tierName: 'Gold',
        benefits: ['<i>benefit</i>'],
        cadence: 'month',
        duration: 1,
        expiresAt: new Date('2027-04-07'),
      });

      const html = bulkMailer.send.firstCall.firstArg.html;
      assert.ok(!html.includes('<script>alert(1)</script>'));
      assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
      assert.ok(!html.includes('<b>not markup</b>'));
      assert.ok(!html.includes('<i>benefit</i>'));
    });

    it('preserves literal interpolation characters in the subject and plain-text body', async function () {
      const literalSettingsCache = {
        get: (key: string) => {
          if (key === 'title') {
            return 'Research & <Notes>';
          }
          if (key === 'accent_color') {
            return '#ff5500';
          }
          return '';
        },
      };
      const literalService = new GiftEmailService({
        config,
        transactionalMailer,
        bulkMailer,
        settingsCache: literalSettingsCache,
        urlUtils,
        getFromAddress,
        getReplyToAddress,
        blogIcon,
        t: translate(),
        getManageSecret: () => null,
      });

      await literalService.sendGiftDelivery({
        recipientEmail: 'recipient@example.com',
        recipientName: "Pat O'Neil & Co",
        buyerEmail: 'buyer@example.com',
        buyerName: 'Sam & Alex <Team>',
        personalMessage: null,
        token: 'abc-123',
        tierName: 'Gold & Silver <Plus>',
        benefits: [],
        cadence: 'year',
        duration: 1,
        expiresAt: new Date('2027-04-07'),
      });

      const message = bulkMailer.send.firstCall.firstArg;
      assert.equal(message.subject, 'Sam & Alex <Team> sent you a gift');
      assert.match(message.plaintext, /Hi Pat O'Neil & Co,/);
      assert.match(
        message.plaintext,
        /Sam & Alex <Team> has gifted you a 1-year Gold & Silver <Plus> membership to Research & <Notes>/,
      );
      assert.match(message.plaintext, /on behalf of Sam & Alex <Team> \(buyer@example.com\)\./);
      assert.doesNotMatch(message.plaintext, /&(amp|lt|gt|#39);/);
    });

    it('rejects delivery when bulk Mailgun does not return an acceptance ID', async function () {
      bulkMailer.send.resolves('Message sent');

      await assert.rejects(
        service.sendGiftDelivery({
          recipientEmail: 'recipient@example.com',
          recipientName: null,
          buyerEmail: 'buyer@example.com',
          buyerName: 'Buyer',
          personalMessage: null,
          token: 'abc-123',
          tierName: 'Gold',
          benefits: [],
          cadence: 'month',
          duration: 1,
          expiresAt: new Date('2027-04-07'),
        }),
        { code: 'EMAIL_NOT_ACCEPTED' },
      );
      sinon.assert.notCalled(transactionalMailer.send);
    });

    it('does not fall back when configured bulk Mailgun rejects the send', async function () {
      const error = new Error('Mailgun rejected the send');
      bulkMailer.send.rejects(error);

      await assert.rejects(
        service.sendGiftDelivery({
          recipientEmail: 'recipient@example.com',
          recipientName: null,
          buyerEmail: 'buyer@example.com',
          buyerName: 'Buyer',
          personalMessage: null,
          token: 'abc-123',
          tierName: 'Gold',
          benefits: [],
          cadence: 'month',
          duration: 1,
          expiresAt: new Date('2027-04-07'),
        }),
        (thrown) => thrown === error,
      );
      sinon.assert.notCalled(transactionalMailer.send);
    });
  });

  describe('sendReminder', function () {
    const reminderData = {
      memberEmail: 'member@example.com',
      memberName: 'Jamie Rivera',
      tierName: 'Gold',
      consumesAt: new Date('2026-04-23T00:00:00.000Z'),
    };

    it('sends to the redeemer with the correct subject and from address', async function () {
      await service.sendReminder(reminderData);

      sinon.assert.calledOnce(transactionalMailer.send);
      sinon.assert.calledWith(
        transactionalMailer.send,
        sinon.match({
          to: 'member@example.com',
          subject: 'Your gift subscription is ending soon',
          from: 'Test Site <noreply@example.com>',
          replyTo: 'support@example.com',
        }),
      );
    });

    it('includes consumesAt and manage subscription url in both HTML and text', async function () {
      await service.sendReminder(reminderData);

      const msg = transactionalMailer.send.getCall(0).args[0];
      const expectedDate = new Intl.DateTimeFormat('en-gb', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Etc/UTC',
      }).format(reminderData.consumesAt);

      for (const field of transactionalBodyFields) {
        sinon.assert.match(msg[field], sinon.match(expectedDate));
        sinon.assert.match(msg[field], sinon.match('https://example.com/#/portal/account'));
      }
    });

    it('renders a "Continue subscription" CTA', async function () {
      await service.sendReminder(reminderData);

      const msg = transactionalMailer.send.getCall(0).args[0];

      sinon.assert.match(msg.html, sinon.match('Continue subscription'));
      sinon.assert.match(msg.text, sinon.match('Continue subscription'));
    });

    it('greets the redeemer by first name when a name is available', async function () {
      await service.sendReminder(reminderData);

      const msg = transactionalMailer.send.getCall(0).args[0];

      for (const field of transactionalBodyFields) {
        sinon.assert.match(msg[field], sinon.match('Hi Jamie,'));
      }
    });

    it('falls back to a generic greeting when no name is available', async function () {
      await service.sendReminder({ ...reminderData, memberName: null });

      const msg = transactionalMailer.send.getCall(0).args[0];

      for (const field of transactionalBodyFields) {
        sinon.assert.match(msg[field], sinon.match('Hey there,'));
      }
    });

    it('formats the expiry date with the active locale', async function () {
      const localizedSettingsCache = {
        get: (key: string) => {
          if (key === 'title') {
            return 'Test Site';
          }
          if (key === 'accent_color') {
            return '#ff5500';
          }
          if (key === 'locale') {
            return 'fr';
          }

          return '';
        },
      };
      const localizedService = new GiftEmailService({
        config,
        transactionalMailer,
        bulkMailer,
        settingsCache: localizedSettingsCache,
        urlUtils,
        getFromAddress,
        getReplyToAddress,
        blogIcon,
        t: translate(),
        getManageSecret: () => null,
      });

      await localizedService.sendReminder(reminderData);

      const msg = transactionalMailer.send.getCall(0).args[0];
      const expectedDate = new Intl.DateTimeFormat('fr', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Etc/UTC',
      }).format(reminderData.consumesAt);

      for (const field of transactionalBodyFields) {
        sinon.assert.match(msg[field], sinon.match(expectedDate));
      }
    });
  });
});
