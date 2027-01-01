const assert = require('node:assert/strict');
const sinon = require('sinon');
const htmlToPlaintext = require('@tryghost/html-to-plaintext');
const gating = require('../../../../../../../../core/server/api/endpoints/utils/serializers/output/utils/post-gating');
const membersContentGating = require('../../../../../../../../core/server/services/members/content-gating');

describe('Unit: endpoints/utils/serializers/output/utils/post-gating', function () {
  afterEach(function () {
    sinon.restore();
  });

  describe('for post', function () {
    let frame;

    beforeEach(function () {
      frame = {
        options: {},
        original: {
          context: {},
        },
      };
    });

    it('should NOT hide content attributes when visibility is public', function () {
      const attrs = {
        visibility: 'public',
        plaintext: 'no touching',
        html: '<p>I am here to stay</p>',
      };

      gating.forPost(attrs, frame);

      assert.equal(attrs.plaintext, 'no touching');
    });

    it('should hide content attributes when visibility is "members"', function () {
      const attrs = {
        visibility: 'members',
        plaintext: 'no touching. secret stuff',
        html: '<p>I am here to stay</p>',
      };

      gating.forPost(attrs, frame);

      assert.equal(attrs.plaintext, '');
      assert.equal(attrs.html, '');
    });

    it('should NOT hide content attributes when visibility is "members" and member is present', function () {
      const attrs = {
        visibility: 'members',
        plaintext: 'I see dead people',
        html: "<p>What's the matter?</p>",
      };

      frame.original.context.member = {};

      gating.forPost(attrs, frame);

      assert.equal(attrs.plaintext, 'I see dead people');
      assert.equal(attrs.html, "<p>What's the matter?</p>");
    });

    it('should hide content attributes when visibility is "paid" and member has status of "free"', function () {
      const attrs = {
        visibility: 'paid',
        plaintext: 'I see dead people',
        html: "<p>What's the matter?</p>",
      };

      frame.original.context.member = { status: 'free' };

      gating.forPost(attrs, frame);

      assert.equal(attrs.plaintext, '');
      assert.equal(attrs.html, '');
    });

    it('should NOT hide content attributes when visibility is "paid" and member has status of "paid"', function () {
      const attrs = {
        visibility: 'paid',
        plaintext: 'Secret paid content',
        html: '<p>Can read this</p>',
      };

      frame.original.context.member = { status: 'paid' };

      gating.forPost(attrs, frame);

      assert.equal(attrs.plaintext, 'Secret paid content');
      assert.equal(attrs.html, '<p>Can read this</p>');
    });

    it('should hide content attributes when the paywall is at the start of a "paid" post', function () {
      const attrs = {
        visibility: 'paid',
        html: '<!--members-only--><p>Paid content</p>',
        plaintext: 'Paid content',
        excerpt: 'Paid content',
      };

      gating.forPost(attrs, frame);

      assert.equal(attrs.html, '');
      assert.equal(attrs.plaintext, '');
      assert.equal(attrs.excerpt, '');
    });

    it('should keep only the preview text when the paywall follows a preview', function () {
      const attrs = {
        visibility: 'paid',
        html: '<p>Preview</p><!--members-only--><p>Paid content</p>',
        plaintext: 'Preview Paid content',
        excerpt: 'Preview Paid content',
      };

      gating.forPost(attrs, frame);

      assert.equal(attrs.html, '<p>Preview</p>');
      assert.equal(attrs.plaintext.trim(), 'Preview');
      assert.equal(attrs.excerpt.trim(), 'Preview');
    });

    describe('member UUID substitution', function () {
      it('replaces %7Buuid%7D placeholder with member UUID', function () {
        const attrs = {
          visibility: 'public',
          html: '<iframe src="https://partner.transistor.fm/ghost/embed/%7Buuid%7D"></iframe>',
        };

        frame.original.context.member = { uuid: 'test-member-uuid-123' };

        gating.forPost(attrs, frame);

        assert.equal(
          attrs.html,
          '<iframe src="https://partner.transistor.fm/ghost/embed/test-member-uuid-123"></iframe>',
        );
      });

      it('does not replace placeholder when no member is present', function () {
        const attrs = {
          visibility: 'public',
          html: '<iframe src="https://partner.transistor.fm/ghost/embed/%7Buuid%7D"></iframe>',
        };

        gating.forPost(attrs, frame);

        assert.equal(
          attrs.html,
          '<iframe src="https://partner.transistor.fm/ghost/embed/%7Buuid%7D"></iframe>',
        );
      });

      it('does not replace placeholder when member has no UUID', function () {
        const attrs = {
          visibility: 'public',
          html: '<iframe src="https://partner.transistor.fm/ghost/embed/%7Buuid%7D"></iframe>',
        };

        frame.original.context.member = { id: '123' };

        gating.forPost(attrs, frame);

        assert.equal(
          attrs.html,
          '<iframe src="https://partner.transistor.fm/ghost/embed/%7Buuid%7D"></iframe>',
        );
      });

      it('replaces multiple %7Buuid%7D placeholders', function () {
        const attrs = {
          visibility: 'public',
          html: '<iframe src="https://partner.transistor.fm/ghost/embed/%7Buuid%7D"></iframe><a href="https://example.com/%7Buuid%7D">Link</a>',
        };

        frame.original.context.member = { uuid: 'multi-uuid-789' };

        gating.forPost(attrs, frame);

        assert.equal(
          attrs.html,
          '<iframe src="https://partner.transistor.fm/ghost/embed/multi-uuid-789"></iframe><a href="https://example.com/multi-uuid-789">Link</a>',
        );
      });

      it('does not replace non-encoded {uuid} placeholder', function () {
        const attrs = {
          visibility: 'public',
          html: '<iframe src="https://partner.transistor.fm/ghost/embed/{uuid}"></iframe>',
        };

        frame.original.context.member = { uuid: 'test-member-uuid-456' };

        gating.forPost(attrs, frame);

        assert.equal(
          attrs.html,
          '<iframe src="https://partner.transistor.fm/ghost/embed/{uuid}"></iframe>',
        );
      });
    });

    describe('gated blocks', function () {
      it('does not call stripGatedBlocks when a post has no gated blocks', function () {
        const attrs = {
          visibility: 'public',
          html: '<p>no gated blocks</p>',
        };

        const stripGatedBlocksStub = sinon.stub(gating, 'stripGatedBlocks');
        gating.forPost(attrs, frame);
        sinon.assert.notCalled(stripGatedBlocksStub);
      });

      it('calls stripGatedBlocks when a post has gated blocks', function () {
        const attrs = {
          visibility: 'public',
          html: '<!--kg-gated-block:begin nonMember:true--><p>gated block</p><!--kg-gated-block:end-->',
        };

        const stripGatedBlocksStub = sinon.stub(gating, 'stripGatedBlocks');
        gating.forPost(attrs, frame);
        sinon.assert.calledOnce(stripGatedBlocksStub);
      });

      it('updates html, plaintext, and excerpt when a post has gated blocks', function () {
        const attrs = {
          visibility: 'public',
          html: `
                    <!--kg-gated-block:begin nonMember:false memberSegment:"status:free,status:-free"--><p>Members only.</p><!--kg-gated-block:end-->
                    <p>Everyone can see this.</p>
                    <!--kg-gated-block:begin nonMember:true--><p>Anonymous only.</p><!--kg-gated-block:end-->
                    `,
          plaintext: 'Members only. Everyone can see this. Anonymous only.',
          excerpt: 'Members only. Everyone can see this. Anonymous only.',
        };

        gating.forPost(attrs, frame);

        assert.match(attrs.html, /<p>Everyone can see this\.<\/p>\n\s+<p>Anonymous only.<\/p>/);
        assert.match(attrs.plaintext, /^\n+Everyone can see this.\n+Anonymous only.\n$/);
        assert.match(attrs.excerpt, /^\n+Everyone can see this.\n+Anonymous only.\n$/);
      });

      it('clears plaintext and excerpt when a denied gated block is the whole post', function () {
        const attrs = {
          visibility: 'public',
          html: '<!--kg-gated-block:begin nonMember:false memberSegment:"status:free,status:-free"--><p>Members only.</p><!--kg-gated-block:end-->',
          plaintext: 'Members only.',
          excerpt: 'Members only.',
        };

        gating.forPost(attrs, frame);

        assert.equal(attrs.html, '');
        assert.equal(attrs.plaintext, '');
        assert.equal(attrs.excerpt, '');
      });

      it('does not call htmlToPlaintext.excerpt more than once', function () {
        const excerptStub = sinon.stub(htmlToPlaintext, 'excerpt').returns('excerpt');

        const attrs = {
          visibility: 'public',
          html: '<!--kg-gated-block:begin nonMember:true--><p>gated block</p><!--kg-gated-block:end-->',
          excerpt: 'gated block',
        };

        gating.forPost(attrs, frame);
        sinon.assert.calledOnce(excerptStub);
      });
    });
  });

  describe('parseGatedBlockParams', function () {
    function testFn(input, expected) {
      const params = gating.parseGatedBlockParams(input);
      assert.deepEqual(params, expected);
    }

    const validTestCases = [
      {
        input: 'nonMember:true',
        output: { nonMember: true },
      },
      {
        input: 'nonMember:false',
        output: { nonMember: false },
      },
      {
        input: "nonMember:'true'",
        output: { nonMember: true },
      },
      {
        input: "nonMember:'false'",
        output: { nonMember: false },
      },
      {
        input: 'nonMember:"true"',
        output: { nonMember: true },
      },
      {
        input: "memberSegment:''",
        output: {},
      },
      {
        input: 'memberSegment:"status:free"',
        output: { memberSegment: 'status:free' },
      },
      {
        input: 'nonMember:true memberSegment:"status:free"',
        output: { nonMember: true, memberSegment: 'status:free' },
      },
      {
        input: 'memberSegment:"status:free" nonMember:true',
        output: { nonMember: true, memberSegment: 'status:free' },
      },
    ];

    validTestCases.forEach(function (testCase) {
      it(`should parse ${testCase.input} correctly`, function () {
        testFn(testCase.input, testCase.output);
      });
    });

    // we only support known keys and values with the correct types and allowed values
    // we should also handle malformed input gracefully
    const invalidTestCases = [
      {
        input: 'unknownKey:true nonMember:false',
        output: { nonMember: false },
      },
      {
        input: 'nonMember:invalid',
        output: {},
      },
      {
        input: 'nonMember: memberSegment:"status:free"',
        output: { memberSegment: 'status:free' },
      },
      {
        input: 'memberSegment:"status:paid"',
        output: {},
      },
      {
        input: 'nonMember:memberSegment:"status:free"',
        output: {},
      },
      {
        input: 'memberSegment',
        output: {},
      },
    ];

    invalidTestCases.forEach(function (testCase) {
      it(`should handle unexpected input ${testCase.input} correctly`, function () {
        testFn(testCase.input, testCase.output);
      });
    });
  });

  describe('stripGatedBlocks', function () {
    function stubCheckGatedBlockAccess(permitAccess) {
      return sinon.stub(membersContentGating, 'checkGatedBlockAccess').returns(permitAccess);
    }

    it('handles content with no gated blocks', function () {
      const checkGatedBlockAccessStub = stubCheckGatedBlockAccess(true);
      const html = '<p>no gated blocks</p>';
      const result = gating.stripGatedBlocks(html, {});
      assert.equal(result, html);
      sinon.assert.notCalled(checkGatedBlockAccessStub);
    });

    it('handles content with only a denied gated block', function () {
      const checkGatedBlockAccessStub = stubCheckGatedBlockAccess(false);
      const html =
        '<!--kg-gated-block:begin nonMember:false--><p>gated blocks</p><!--kg-gated-block:end-->';
      const result = gating.stripGatedBlocks(html, {});
      sinon.assert.calledWith(checkGatedBlockAccessStub, { nonMember: false }, {});
      assert.equal(result, '');
    });

    it('handles content with only a permitted gated block', function () {
      const checkGatedBlockAccessStub = stubCheckGatedBlockAccess(true);
      const html =
        '<!--kg-gated-block:begin nonMember:true--><p>gated blocks</p><!--kg-gated-block:end-->';
      const result = gating.stripGatedBlocks(html, {});
      sinon.assert.calledWith(checkGatedBlockAccessStub, { nonMember: true }, {});
      assert.equal(result, '<p>gated blocks</p>');
    });

    it('handles content with multiple permitted blocks', function () {
      const checkGatedBlockAccessStub = stubCheckGatedBlockAccess(true);
      const html = `
                <!--kg-gated-block:begin nonMember:true--><p>gated block 1</p><!--kg-gated-block:end-->
                <p>Non-gated block</p>
                <!--kg-gated-block:begin nonMember:true--><p>gated block 2</p><!--kg-gated-block:end-->
            `;
      const result = gating.stripGatedBlocks(html, {});
      sinon.assert.calledTwice(checkGatedBlockAccessStub);
      assert.equal(
        result,
        `
                <p>gated block 1</p>
                <p>Non-gated block</p>
                <p>gated block 2</p>
            `,
      );
    });

    it('handles mix of permitted and denied blocks', function () {
      const checkGatedBlockAccessStub = sinon
        .stub(membersContentGating, 'checkGatedBlockAccess')
        .onFirstCall()
        .returns(false)
        .onSecondCall()
        .returns(true);
      const html = `
                <!--kg-gated-block:begin nonMember:true--><p>gated block 1</p><!--kg-gated-block:end-->
                <p>Non-gated block</p>
                <!--kg-gated-block:begin nonMember:false--><p>gated block 2</p><!--kg-gated-block:end-->
            `;
      const result = gating.stripGatedBlocks(html, null);
      sinon.assert.calledTwice(checkGatedBlockAccessStub);
      assert.equal(
        result.trim(),
        `
                <p>Non-gated block</p>
                <p>gated block 2</p>
            `.trim(),
      );
    });

    it('handles malformed gated block comments', function () {
      const checkGatedBlockAccessStub = stubCheckGatedBlockAccess(true);
      const html = `
                <!--kg-gated-block:begin-><p>malformed gated block 1</p><!--kg-gated-block:end-->
                <p>Non-gated block</p>
                <!--kg-gated-block:begin <p>malformed gated block 2</p>
                <!--kg-gated-block:begin nonMember:true--><p>valid gated block</p><!--kg-gated-block:end-->
            `;
      const result = gating.stripGatedBlocks(html, null);
      sinon.assert.calledOnce(checkGatedBlockAccessStub);
      assert.equal(
        result.trim(),
        `
                <!--kg-gated-block:begin-><p>malformed gated block 1</p><!--kg-gated-block:end-->
                <p>Non-gated block</p>
                <!--kg-gated-block:begin <p>malformed gated block 2</p>
                <p>valid gated block</p>
            `.trim(),
      );
    });
  });

  describe('gateLexical', function () {
    const ALL = 'status:free,status:-free';
    const text = (value) => ({
      detail: 0,
      format: 0,
      mode: 'normal',
      style: '',
      text: value,
      type: 'extended-text',
      version: 1,
    });
    const paragraph = (value, extra = {}) => ({
      children: [text(value)],
      direction: 'ltr',
      format: '',
      indent: 0,
      type: 'paragraph',
      version: 1,
      ...extra,
    });
    const htmlCard = (html, web) => ({
      type: 'html',
      version: 1,
      html,
      ...(web ? { visibility: { web, email: { memberSegment: ALL } } } : {}),
    });
    const doc = (...children) =>
      JSON.stringify({
        root: { children, direction: 'ltr', format: '', indent: 0, type: 'root', version: 1 },
      });
    const paywall = { type: 'paywall', version: 1 };
    // What a reader can read, in document order
    const readable = (lexical) =>
      lexical === null ? null : JSON.stringify(JSON.parse(lexical)).match(/[A-Z][A-Z_]{3,}/g);

    const guest = null;
    const free = { status: 'free', products: [] };
    const comped = { status: 'comped', products: [{ slug: 'gold' }] };

    it('keeps only what comes before the paywall for a reader without access', function () {
      const lexical = doc(
        paragraph('BEFORE'),
        paywall,
        paragraph('AFTER'),
        htmlCard('<p>AFTER_CARD</p>'),
      );

      const gated = gating.gateLexical(lexical, free, 'preview');

      assert.deepEqual(readable(gated), ['BEFORE']);
      assert.doesNotMatch(gated, /paywall/);
    });

    it('drops the paywall marker but keeps the rest for a reader with access', function () {
      const gated = gating.gateLexical(
        doc(paragraph('BEFORE'), paywall, paragraph('AFTER')),
        comped,
        'full',
      );

      assert.deepEqual(readable(gated), ['BEFORE', 'AFTER']);
      assert.doesNotMatch(gated, /paywall/);
    });

    it('gives a reader without access nothing when there is no preview, or nothing before the paywall', function () {
      assert.equal(
        gating.gateLexical(doc(paragraph('SECRET'), paywall, paragraph('SECRET')), free, 'none'),
        null,
      );
      assert.equal(gating.gateLexical(doc(paragraph('SECRET')), free, 'preview'), null);
      assert.equal(gating.gateLexical(doc(paywall, paragraph('SECRET')), free, 'preview'), null);
    });

    it('cuts at a card whose html holds the paywall comment, as the html path does', function () {
      const lexical = doc(
        paragraph('BEFORE'),
        htmlCard('<p>CARD_START</p><!--members-only--><p>CARD_SECRET</p>'),
        paragraph('AFTER'),
      );

      assert.deepEqual(readable(gating.gateLexical(lexical, guest, 'preview')), ['BEFORE']);
    });

    it('keeps each card for the audiences its web visibility names', function () {
      const lexical = doc(
        htmlCard('<p>GUEST_CARD</p>', { nonMember: true, memberSegment: '' }),
        htmlCard('<p>FREE_CARD</p>', { nonMember: false, memberSegment: 'status:free' }),
        htmlCard('<p>PAID_CARD</p>', { nonMember: false, memberSegment: 'status:-free' }),
        htmlCard('<p>MEMBER_CARD</p>', { nonMember: false, memberSegment: ALL }),
      );

      assert.deepEqual(readable(gating.gateLexical(lexical, guest, 'full')), ['GUEST_CARD']);
      assert.deepEqual(readable(gating.gateLexical(lexical, free, 'full')), [
        'FREE_CARD',
        'MEMBER_CARD',
      ]);
      // comped is not free, so it is in the paid segment
      assert.deepEqual(readable(gating.gateLexical(lexical, comped, 'full')), [
        'PAID_CARD',
        'MEMBER_CARD',
      ]);
    });

    it('hides a card with an unknown segment or malformed visibility from everyone', function () {
      const lexical = doc(
        paragraph('OPEN'),
        htmlCard('<p>BAD_SEGMENT</p>', { nonMember: true, memberSegment: 'status:gold' }),
        { type: 'html', version: 1, html: '<p>BAD_VISIBILITY</p>', visibility: 'everyone' },
      );

      for (const member of [guest, free, comped]) {
        assert.deepEqual(readable(gating.gateLexical(lexical, member, 'full')), ['OPEN']);
      }
    });

    it('never returns email-only cards', function () {
      const lexical = doc(
        paragraph('OPEN'),
        { type: 'email', version: 1, html: '<p>EMAIL_ONLY</p>' },
        {
          type: 'email-cta',
          version: 1,
          html: '<p>EMAIL_CTA</p>',
          segment: '',
          alignment: 'left',
          showButton: false,
          showDividers: true,
          buttonText: '',
          buttonUrl: '',
        },
      );

      assert.deepEqual(readable(gating.gateLexical(lexical, comped, 'full')), ['OPEN']);
    });

    it('returns only the fields Ghost declares for each node', function () {
      const lexical = doc(paragraph('OPEN', { editorNote: 'PRIVATE_NOTE' }), {
        ...htmlCard('<p>CARD</p>'),
        editorNote: 'PRIVATE_NOTE',
      });

      const gated = gating.gateLexical(lexical, guest, 'full');

      assert.deepEqual(readable(gated), ['OPEN', 'CARD']);
      assert.doesNotMatch(gated, /editorNote|PRIVATE_NOTE/);
    });

    it('strips gated blocks written into a card html by hand', function () {
      const lexical = doc(
        htmlCard(
          '<p>OPEN</p><!--kg-gated-block:begin nonMember:false memberSegment:"status:-free" --><p>PAID_ONLY</p><!--kg-gated-block:end-->',
        ),
      );

      assert.deepEqual(readable(gating.gateLexical(lexical, free, 'full')), ['OPEN']);
      const paid = gating.gateLexical(lexical, comped, 'full');
      assert.deepEqual(readable(paid), ['OPEN', 'PAID_ONLY']);
      assert.doesNotMatch(paid, /kg-gated-block/);
    });

    it('ignores a paywall comment inside an email-only card when finding the preview', function () {
      const lexical = doc(
        paragraph('BEFORE'),
        { type: 'email', version: 1, html: '<p>EMAIL_ONLY</p><!--members-only-->' },
        paragraph('STILL_PREVIEW'),
        paywall,
        paragraph('AFTER'),
      );

      assert.deepEqual(readable(gating.gateLexical(lexical, free, 'preview')), [
        'BEFORE',
        'STILL_PREVIEW',
      ]);
    });

    it('returns nothing when a hand-written gated block spans several cards', function () {
      const lexical = doc(
        paragraph('OPEN'),
        htmlCard('<!--kg-gated-block:begin nonMember:false memberSegment:"status:-free" -->'),
        paragraph('PAID_ONLY'),
        htmlCard('<!--kg-gated-block:end-->'),
      );

      assert.equal(gating.gateLexical(lexical, free, 'full'), null);
      assert.equal(gating.gateLexical(lexical, comped, 'full'), null);
    });

    it('blanks the card parts the web leaves out while their toggle is off', function () {
      const cta = {
        type: 'call-to-action',
        version: 1,
        textValue: '<p>OPEN</p>',
        showButton: false,
        buttonText: 'HIDDEN_BUTTON',
        buttonUrl: 'https://example.com/HIDDEN_URL',
        hasSponsorLabel: false,
        sponsorLabel: '<p>HIDDEN_LABEL</p>',
      };
      const product = {
        type: 'product',
        version: 1,
        productTitle: 'SHOWN',
        productButtonEnabled: false,
        productButton: 'HIDDEN_BUTTON',
        productUrl: 'https://example.com/HIDDEN_URL',
      };
      const header = {
        type: 'header',
        version: 2,
        header: 'HEADING',
        buttonEnabled: false,
        buttonText: 'HIDDEN_BUTTON',
        buttonUrl: 'https://example.com/HIDDEN_URL',
      };

      const hidden = gating.gateLexical(doc(cta, product, header), comped, 'full');
      assert.match(hidden, /OPEN.*SHOWN.*HEADING/s);
      assert.doesNotMatch(hidden, /HIDDEN_/);

      const shown = gating.gateLexical(
        doc({ ...cta, showButton: true, hasSponsorLabel: true }),
        comped,
        'full',
      );
      assert.match(shown, /HIDDEN_BUTTON.*HIDDEN_URL.*HIDDEN_LABEL/s);
    });

    it('returns nothing for a document it cannot read', function () {
      // An unknown card must not silently drop itself and what follows it
      assert.equal(
        gating.gateLexical(
          doc(paragraph('OPEN'), { type: 'unknown-card', version: 1 }, paragraph('AFTER')),
          comped,
          'full',
        ),
        null,
      );
      assert.equal(gating.gateLexical('{not json', comped, 'full'), null);
      assert.equal(gating.gateLexical(null, comped, 'full'), null);
    });
  });

  describe('for post with gated Lexical requested', function () {
    const lexical = JSON.stringify({
      root: {
        children: [
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'BEFORE',
                type: 'extended-text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            type: 'paragraph',
            version: 1,
          },
          { type: 'paywall', version: 1 },
          {
            children: [
              {
                detail: 0,
                format: 0,
                mode: 'normal',
                style: '',
                text: 'AFTER',
                type: 'extended-text',
                version: 1,
              },
            ],
            direction: 'ltr',
            format: '',
            indent: 0,
            type: 'paragraph',
            version: 1,
          },
        ],
        direction: 'ltr',
        format: '',
        indent: 0,
        type: 'root',
        version: 1,
      },
    });
    const post = (visibility, html) => ({ visibility, html, lexical });
    const frameFor = (member, gatedLexicalRequested = true) => ({
      options: {},
      original: { context: { member } },
      gatedLexicalRequested,
    });

    it('reports how much of the post the reader can read', function () {
      const preview = gating.forPost(
        post('paid', '<p>BEFORE</p><!--members-only--><p>AFTER</p>'),
        frameFor({ status: 'free', products: [] }),
      );
      assert.equal(preview.content_access, 'preview');
      assert.match(preview.lexical, /BEFORE/);
      assert.doesNotMatch(preview.lexical, /AFTER/);

      const none = gating.forPost(post('paid', '<p>BEFORE AFTER</p>'), frameFor(null));
      assert.equal(none.content_access, 'none');
      assert.equal(none.lexical, null);

      const full = gating.forPost(
        post('paid', '<p>BEFORE</p><!--members-only--><p>AFTER</p>'),
        frameFor({ status: 'paid', products: [] }),
      );
      assert.equal(full.content_access, 'full');
      assert.match(full.lexical, /AFTER/);
    });

    it('leaves the post untouched when Lexical was not requested', function () {
      const attrs = gating.forPost(
        post('paid', '<p>BEFORE</p><!--members-only--><p>AFTER</p>'),
        frameFor(null, false),
      );

      assert.equal(Object.hasOwn(attrs, 'content_access'), false);
      assert.equal(attrs.lexical, lexical);
    });
  });
});
