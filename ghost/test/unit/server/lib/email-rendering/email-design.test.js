// @ts-check
const assert = require('node:assert/strict');
const {
  getEmailDesign,
  getEmailDesignOptions,
  getNewsletterEmailDesign,
} = require('../../../../../core/server/lib/email-rendering/email-design');

const VALID_HEX_COLORS = ['#f00', '#F00', '#ab9801', '#AB9801'];
const INVALID_HEX_COLORS = [
  null,
  undefined,
  0xabcdef,
  ['#ff9900'],
  '',
  'invalid',
  'accent',
  'light',
  'dark',
  '#',
  '#F',
  '#F0',
  '#F00A',
  '#F00AB',
  '#AB9801F',
  '#AB9801FF',
  'f00',
  'ab9801',
  'foo#AB9801',
  '#AB9801qux',
  'foo#AB9801qux',
];

/**
 * @param {string} actual
 * @param {string} expected
 */
const assertColorsEqual = (actual, expected) => {
  assert.equal(
    actual.toUpperCase(),
    expected.toUpperCase(),
    `Expected ${actual} to be the same color as ${expected}`,
  );
};

describe('getEmailDesign', function () {
  /** @type {Parameters<typeof getEmailDesign>[0]} */
  const baseSettings = {
    accentColor: null,
    backgroundColor: null,
    buttonColor: null,
    buttonCorners: null,
    buttonStyle: null,
    dividerColor: null,
    headerBackgroundColor: null,
    imageCorners: 'square',
    linkColor: null,
    linkStyle: null,
    postTitleColor: null,
    sectionTitleColor: null,
    titleFontWeight: 'bold',
  };

  describe('accentColor', function () {
    it('returns the provided accent color when input is valid', function () {
      for (const accentColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, accentColor });
        assertColorsEqual(result.accentColor, accentColor);
      }
    });

    it('returns the default accent color when input is invalid', function () {
      for (const accentColor of INVALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, accentColor });
        assertColorsEqual(result.accentColor, '#15212a');
      }
    });
  });

  describe('accentContrastColor', function () {
    it('returns white for a dark accent color', function () {
      const result = getEmailDesign({ ...baseSettings, accentColor: '#333' });
      assertColorsEqual(result.accentContrastColor, '#ffffff');
    });

    it('returns black for a light accent color', function () {
      const result = getEmailDesign({ ...baseSettings, accentColor: '#ddd' });
      assertColorsEqual(result.accentContrastColor, '#000000');
    });

    it('returns white for invalid accent colors', function () {
      for (const accentColor of INVALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, accentColor });
        assertColorsEqual(result.accentContrastColor, '#ffffff');
      }
    });
  });

  describe('backgroundColor', function () {
    it('returns the provided background color when input is valid', function () {
      for (const backgroundColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, backgroundColor });
        assertColorsEqual(result.backgroundColor, backgroundColor);
      }
    });

    it('returns the default background color when input is invalid', function () {
      for (const backgroundColor of INVALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, backgroundColor });
        assertColorsEqual(result.backgroundColor, '#ffffff');
      }
    });
  });

  describe('backgroundIsDark', function () {
    it('returns true for dark background colors', function () {
      for (const backgroundColor of ['#000', '#333']) {
        const result = getEmailDesign({ ...baseSettings, backgroundColor });
        assert(result.backgroundIsDark);
      }
    });

    it('returns false for light background colors', function () {
      for (const backgroundColor of ['#fff', '#ddd']) {
        const result = getEmailDesign({ ...baseSettings, backgroundColor });
        assert(!result.backgroundIsDark);
      }
    });

    it('returns false for invalid background colors', function () {
      for (const backgroundColor of INVALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, backgroundColor });
        assert(!result.backgroundIsDark);
      }
    });
  });

  describe('buttonBorderRadius', function () {
    it('returns 0 when button corners are square', function () {
      const result = getEmailDesign({ ...baseSettings, buttonCorners: 'square' });
      assert.equal(result.buttonBorderRadius, '0');
    });

    it('returns 9999px when button corners are pill', function () {
      const result = getEmailDesign({ ...baseSettings, buttonCorners: 'pill' });
      assert.equal(result.buttonBorderRadius, '9999px');
    });

    it('returns 6px for any other value', function () {
      for (const buttonCorners of ['rounded', null, undefined, '', 'foo', 123]) {
        const result = getEmailDesign({ ...baseSettings, buttonCorners });
        assert.equal(result.buttonBorderRadius, '6px');
      }
    });
  });

  describe('buttonColor', function () {
    it('returns the accent color when button color is set to "accent"', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: '#f00',
        buttonColor: 'accent',
      });
      assertColorsEqual(result.buttonColor, '#f00');
    });

    it('returns the default accent color when the button color is set to "accent" but the accent color is invalid', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: 'invalid',
        buttonColor: 'accent',
      });
      assertColorsEqual(result.buttonColor, '#15212a');
    });

    it('returns the background contrast color when button color is null', function () {
      assertColorsEqual(
        getEmailDesign({ ...baseSettings, backgroundColor: '#333', buttonColor: null }).buttonColor,
        '#ffffff',
      );
      assertColorsEqual(
        getEmailDesign({ ...baseSettings, backgroundColor: '#ddd', buttonColor: null }).buttonColor,
        '#000000',
      );
    });

    it('returns the provided button color when input is valid', function () {
      for (const buttonColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, buttonColor });
        assertColorsEqual(result.buttonColor, buttonColor);
      }
    });

    it('returns the accent color when input is invalid', function () {
      for (const buttonColor of INVALID_HEX_COLORS.filter(
        (color) => color !== 'accent' && color !== null,
      )) {
        const result = getEmailDesign({ ...baseSettings, accentColor: '#f00', buttonColor });
        assertColorsEqual(result.buttonColor, '#f00');
      }
    });
  });

  describe('buttonCorners', function () {
    it('returns the provided button corners when input is a string', function () {
      for (const buttonCorners of ['square', 'rounded', 'pill', 'foo']) {
        const result = getEmailDesign({ ...baseSettings, buttonCorners });
        assert.equal(result.buttonCorners, buttonCorners);
      }
    });

    it('returns null when input is not a string', function () {
      for (const buttonCorners of [null, undefined, 0, ['pill']]) {
        const result = getEmailDesign({ ...baseSettings, buttonCorners });
        assert.equal(result.buttonCorners, null);
      }
    });
  });

  describe('buttonStyle', function () {
    it('returns the provided button style when input is a string', function () {
      for (const buttonStyle of ['solid', 'outline', 'foo']) {
        const result = getEmailDesign({ ...baseSettings, buttonStyle });
        assert.equal(result.buttonStyle, buttonStyle);
      }
    });

    it('returns null when input is not a string', function () {
      for (const buttonStyle of [null, undefined, 0, ['outline']]) {
        const result = getEmailDesign({ ...baseSettings, buttonStyle });
        assert.equal(result.buttonStyle, null);
      }
    });
  });

  describe('buttonTextColor', function () {
    it('returns white for a dark button color', function () {
      const result = getEmailDesign({ ...baseSettings, buttonColor: '#333' });
      assertColorsEqual(result.buttonTextColor, '#ffffff');
    });

    it('returns black for a light button color', function () {
      const result = getEmailDesign({ ...baseSettings, buttonColor: '#ddd' });
      assertColorsEqual(result.buttonTextColor, '#000000');
    });

    it('returns white when the button color falls back to a dark accent color', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: '#333',
        buttonColor: 'invalid',
      });
      assertColorsEqual(result.buttonTextColor, '#ffffff');
    });

    it('returns black when the button color falls back to a light accent color', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: '#ddd',
        buttonColor: 'invalid',
      });
      assertColorsEqual(result.buttonTextColor, '#000000');
    });
  });

  describe('dividerColor', function () {
    it('returns the accent color when divider color is set to "accent"', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: '#f00',
        dividerColor: 'accent',
      });
      assertColorsEqual(result.dividerColor, '#f00');
    });

    it('returns the default accent color when the divider color is set to "accent" but the accent color is invalid', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: 'invalid',
        dividerColor: 'accent',
      });
      assertColorsEqual(result.dividerColor, '#15212a');
    });

    it('returns the provided divider color when input is valid', function () {
      for (const dividerColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, dividerColor });
        assertColorsEqual(result.dividerColor, dividerColor);
      }
    });

    it('returns the default divider color when input is invalid', function () {
      for (const dividerColor of INVALID_HEX_COLORS.filter((color) => color !== 'accent')) {
        const result = getEmailDesign({ ...baseSettings, dividerColor });
        assertColorsEqual(result.dividerColor, '#e0e7eb');
      }
    });
  });

  describe('hasOutlineButtons', function () {
    it('is true when button style is outline', function () {
      const result = getEmailDesign({ ...baseSettings, buttonStyle: 'outline' });
      assert(result.hasOutlineButtons);
    });

    it('is false for any other value', function () {
      for (const buttonStyle of ['solid', null, undefined, '', 'foo', 123]) {
        const result = getEmailDesign({ ...baseSettings, buttonStyle });
        assert(!result.hasOutlineButtons);
      }
    });
  });

  describe('hasRoundedImageCorners', function () {
    it('is true if corners are set to rounded', function () {
      const result = getEmailDesign({ ...baseSettings, imageCorners: 'rounded' });
      assert(result.hasRoundedImageCorners);
    });

    it('is false for any other value', function () {
      for (const imageCorners of ['square', null, undefined, '', 'foo']) {
        const result = getEmailDesign({ ...baseSettings, imageCorners });
        assert(!result.hasRoundedImageCorners);
      }
    });
  });

  describe('headerBackgroundColor', function () {
    it('returns the accent color when header background color is set to "accent"', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: '#f00',
        headerBackgroundColor: 'accent',
      });
      assertColorsEqual(result.headerBackgroundColor, '#f00');
    });

    it('returns the default accent color when the header background color is set to "accent" but the accent color is invalid', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: 'invalid',
        headerBackgroundColor: 'accent',
      });
      assertColorsEqual(result.headerBackgroundColor, '#15212a');
    });

    it('returns the provided header background color when input is valid', function () {
      for (const headerBackgroundColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, headerBackgroundColor });
        assertColorsEqual(result.headerBackgroundColor, headerBackgroundColor);
      }
    });

    it('returns null when input is invalid', function () {
      for (const headerBackgroundColor of INVALID_HEX_COLORS.filter(
        (color) => color !== 'accent',
      )) {
        const result = getEmailDesign({ ...baseSettings, headerBackgroundColor });
        assert.equal(result.headerBackgroundColor, null);
      }
    });
  });

  describe('headerBackgroundIsDark', function () {
    it('returns true for dark header background colors', function () {
      const result = getEmailDesign({ ...baseSettings, headerBackgroundColor: '#333' });
      assert(result.headerBackgroundIsDark);
    });

    it('returns false for light header background colors', function () {
      const result = getEmailDesign({ ...baseSettings, headerBackgroundColor: '#ddd' });
      assert(!result.headerBackgroundIsDark);
    });

    it('falls back to the background color when header background color is invalid', function () {
      assert(
        getEmailDesign({
          ...baseSettings,
          backgroundColor: '#333',
          headerBackgroundColor: 'invalid',
        }).headerBackgroundIsDark,
      );
      assert(
        !getEmailDesign({
          ...baseSettings,
          backgroundColor: '#ddd',
          headerBackgroundColor: 'invalid',
        }).headerBackgroundIsDark,
      );
    });
  });

  describe('imageCorners', function () {
    it('returns the provided image corners when input is a string', function () {
      for (const imageCorners of ['square', 'rounded', 'foo']) {
        const result = getEmailDesign({ ...baseSettings, imageCorners });
        assert.equal(result.imageCorners, imageCorners);
      }
    });

    it('returns null when input is not a string', function () {
      for (const imageCorners of [null, undefined, 0, ['rounded']]) {
        const result = getEmailDesign({ ...baseSettings, imageCorners });
        assert.equal(result.imageCorners, null);
      }
    });
  });

  describe('linkColor', function () {
    it('returns the accent color when link color is set to "accent"', function () {
      const result = getEmailDesign({ ...baseSettings, accentColor: '#f00', linkColor: 'accent' });
      assertColorsEqual(result.linkColor, '#f00');
    });

    it('returns the default accent color when the link color is set to "accent" but the accent color is invalid', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: 'invalid',
        linkColor: 'accent',
      });
      assertColorsEqual(result.linkColor, '#15212a');
    });

    it('returns the background contrast color when link color is null', function () {
      assertColorsEqual(
        getEmailDesign({ ...baseSettings, backgroundColor: '#333', linkColor: null }).linkColor,
        '#ffffff',
      );
      assertColorsEqual(
        getEmailDesign({ ...baseSettings, backgroundColor: '#ddd', linkColor: null }).linkColor,
        '#000000',
      );
    });

    it('returns the provided link color when input is valid', function () {
      for (const linkColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, linkColor });
        assertColorsEqual(result.linkColor, linkColor);
      }
    });

    it('returns the accent color when input is invalid', function () {
      for (const linkColor of INVALID_HEX_COLORS.filter(
        (color) => color !== 'accent' && color !== null,
      )) {
        const result = getEmailDesign({ ...baseSettings, accentColor: '#f00', linkColor });
        assertColorsEqual(result.linkColor, '#f00');
      }
    });
  });

  describe('linkStyle', function () {
    it('returns the provided link style when input is a string', function () {
      for (const linkStyle of ['underline', 'plain', 'foo']) {
        const result = getEmailDesign({ ...baseSettings, linkStyle });
        assert.equal(result.linkStyle, linkStyle);
      }
    });

    it('returns underline when input is not a string', function () {
      for (const linkStyle of [null, undefined, 0, ['underline']]) {
        const result = getEmailDesign({ ...baseSettings, linkStyle });
        assert.equal(result.linkStyle, 'underline');
      }
    });
  });

  describe('postTitleColor', function () {
    it('returns the accent color when post title color is set to "accent"', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: '#f00',
        postTitleColor: 'accent',
      });
      assertColorsEqual(result.postTitleColor, '#f00');
    });

    it('returns the default accent color when the post title color is set to "accent" but the accent color is invalid', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: 'invalid',
        postTitleColor: 'accent',
      });
      assertColorsEqual(result.postTitleColor, '#15212a');
    });

    it('returns the provided post title color when input is valid', function () {
      for (const postTitleColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, postTitleColor });
        assertColorsEqual(result.postTitleColor, postTitleColor);
      }
    });

    it('returns the header background contrast color when input is invalid and the header background color is set', function () {
      assertColorsEqual(
        getEmailDesign({
          ...baseSettings,
          headerBackgroundColor: '#333',
          postTitleColor: 'invalid',
        }).postTitleColor,
        '#ffffff',
      );
      assertColorsEqual(
        getEmailDesign({
          ...baseSettings,
          headerBackgroundColor: '#ddd',
          postTitleColor: 'invalid',
        }).postTitleColor,
        '#000000',
      );
    });

    it('returns the background contrast color when input is invalid and the header background color is not set', function () {
      assertColorsEqual(
        getEmailDesign({ ...baseSettings, backgroundColor: '#333', postTitleColor: 'invalid' })
          .postTitleColor,
        '#ffffff',
      );
      assertColorsEqual(
        getEmailDesign({ ...baseSettings, backgroundColor: '#ddd', postTitleColor: 'invalid' })
          .postTitleColor,
        '#000000',
      );
    });
  });

  describe('sectionTitleColor', function () {
    it('returns the accent color when section title color is set to "accent"', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: '#f00',
        sectionTitleColor: 'accent',
      });
      assertColorsEqual(result.sectionTitleColor, '#f00');
    });

    it('returns the default accent color when the section title color is set to "accent" but the accent color is invalid', function () {
      const result = getEmailDesign({
        ...baseSettings,
        accentColor: 'invalid',
        sectionTitleColor: 'accent',
      });
      assertColorsEqual(result.sectionTitleColor, '#15212a');
    });

    it('returns the provided section title color when input is valid', function () {
      for (const sectionTitleColor of VALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, sectionTitleColor });
        assertColorsEqual(result.sectionTitleColor, sectionTitleColor);
      }
    });

    it('returns null when input is invalid', function () {
      for (const sectionTitleColor of INVALID_HEX_COLORS.filter((color) => color !== 'accent')) {
        const result = getEmailDesign({ ...baseSettings, sectionTitleColor });
        assert.equal(result.sectionTitleColor, null);
      }
    });
  });

  describe('textColor', function () {
    it('returns white for dark background colors', function () {
      const result = getEmailDesign({ ...baseSettings, backgroundColor: '#333' });
      assertColorsEqual(result.textColor, '#ffffff');
    });

    it('returns black for light or invalid background colors', function () {
      const result = getEmailDesign({ ...baseSettings, backgroundColor: '#ddd' });
      assertColorsEqual(result.textColor, '#000000');
    });

    it('returns black for invalid background colors', function () {
      for (const backgroundColor of INVALID_HEX_COLORS) {
        const result = getEmailDesign({ ...baseSettings, backgroundColor });
        assertColorsEqual(result.textColor, '#000000');
      }
    });
  });

  describe('titleFontWeight', function () {
    it('returns the provided title font weight when input is a string', function () {
      for (const titleFontWeight of ['normal', 'medium', 'semibold', 'bold', 'foo']) {
        const result = getEmailDesign({ ...baseSettings, titleFontWeight });
        assert.equal(result.titleFontWeight, titleFontWeight);
      }
    });

    it('returns null when input is not a string', function () {
      for (const titleFontWeight of [null, undefined, 400, ['bold']]) {
        const result = getEmailDesign({ ...baseSettings, titleFontWeight });
        assert.equal(result.titleFontWeight, null);
      }
    });
  });

  describe('titleStrongWeight', function () {
    it('returns 700 when title weight is less than that', function () {
      for (const titleFontWeight of ['normal', 'medium', 'semibold']) {
        const result = getEmailDesign({ ...baseSettings, titleFontWeight });
        assert.equal(result.titleStrongWeight, '700');
      }
    });

    it('returns 800 when title weight is bold', function () {
      const result = getEmailDesign({ ...baseSettings, titleFontWeight: 'bold' });
      assert.equal(result.titleStrongWeight, '800');
    });

    it('returns 800 when title weight is invalid', function () {
      for (const titleFontWeight of [null, undefined, 400, '', 'foo', 'hasOwnProperty']) {
        const result = getEmailDesign({ ...baseSettings, titleFontWeight });
        assert.equal(result.titleStrongWeight, '800');
      }
    });
  });

  describe('titleWeight', function () {
    it('maps title font weight settings to numeric CSS values', function () {
      assert.equal(
        getEmailDesign({ ...baseSettings, titleFontWeight: 'normal' }).titleWeight,
        '400',
      );
      assert.equal(
        getEmailDesign({ ...baseSettings, titleFontWeight: 'medium' }).titleWeight,
        '500',
      );
      assert.equal(
        getEmailDesign({ ...baseSettings, titleFontWeight: 'semibold' }).titleWeight,
        '600',
      );
      assert.equal(getEmailDesign({ ...baseSettings, titleFontWeight: 'bold' }).titleWeight, '700');
    });

    it('returns bold when no mapping exists', function () {
      for (const titleFontWeight of [null, undefined, 400, '', 'foo', 'hasOwnProperty']) {
        const result = getEmailDesign({ ...baseSettings, titleFontWeight });
        assert.equal(result.titleWeight, '700');
      }
    });
  });
});

describe('getEmailDesignOptions', function () {
  // Today's email: 20px gutter (10px border spacing + 10px `.wrapper` padding on phones),
  // 1.6 paragraph line height, 1.5em paragraph gap, 1.5 for text set directly in the
  // content cell, and the byline and View in browser shown.
  const TODAY = {
    hasCardLayout: false,
    cardColor: '#ffffff',
    cardRadius: 12,
    cardPageGap: 50,
    pageBackgroundColor: '#ffffff',
    contentGutter: 20,
    contentGutterMobile: 20,
    contentGutterMobileSpacing: 10,
    contentLineHeight: 1.6,
    contentParagraphGap: 1.5,
    contentTextLineHeight: 1.5,
    dividerStyle: 'thin',
    hasCustomLineSpacing: false,
    showByline: true,
    showViewInBrowser: true,
  };

  it("returns today's values with no settings (flag off, welcome emails)", function () {
    assert.deepEqual(getEmailDesignOptions(), TODAY);
    assert.deepEqual(getEmailDesignOptions({}), TODAY);
  });

  it("returns today's values for the settings existing newsletters have", function () {
    const result = getEmailDesignOptions({
      contentWidth: 'wide',
      lineSpacing: 'default',
      dividerStyle: 'thin',
      showByline: true,
      showViewInBrowser: true,
    });
    assert.deepEqual(result, TODAY);
  });

  it('maps each content width to desktop and mobile gutters', function () {
    const expected = {
      narrow: { desktop: 72, mobile: 28 },
      default: { desktop: 44, mobile: 24 },
      wide: { desktop: 20, mobile: 20 },
    };
    for (const [contentWidth, { desktop, mobile }] of Object.entries(expected)) {
      const result = getEmailDesignOptions({ contentWidth });
      assert.equal(result.contentGutter, desktop, contentWidth);
      assert.equal(result.contentGutterMobile, mobile, contentWidth);
      // The mobile `.wrapper` padding (10px) makes up the rest of the phone gutter
      assert.equal(result.contentGutterMobileSpacing, mobile - 10, contentWidth);
    }
  });

  it('maps each line spacing to line heights and paragraph gap', function () {
    const expected = {
      tight: { lineHeight: 1.5, textLineHeight: 1.4, paragraphGap: 1.41 },
      default: { lineHeight: 1.6, textLineHeight: 1.5, paragraphGap: 1.5 },
      loose: { lineHeight: 1.7, textLineHeight: 1.6, paragraphGap: 1.6 },
    };
    for (const [lineSpacing, values] of Object.entries(expected)) {
      const result = getEmailDesignOptions({ lineSpacing });
      assert.equal(result.contentLineHeight, values.lineHeight, lineSpacing);
      assert.equal(result.contentTextLineHeight, values.textLineHeight, lineSpacing);
      assert.equal(result.contentParagraphGap, values.paragraphGap, lineSpacing);
    }
  });

  it('passes each divider style through', function () {
    for (const dividerStyle of ['thin', 'dots', 'short']) {
      assert.equal(getEmailDesignOptions({ dividerStyle }).dividerStyle, dividerStyle);
    }
  });

  it('marks line spacing as custom only when it differs from today', function () {
    assert.equal(getEmailDesignOptions({ lineSpacing: 'tight' }).hasCustomLineSpacing, true);
    assert.equal(getEmailDesignOptions({ lineSpacing: 'loose' }).hasCustomLineSpacing, true);
    assert.equal(getEmailDesignOptions({ lineSpacing: 'default' }).hasCustomLineSpacing, false);
  });

  it("falls back to today's values for invalid settings", function () {
    for (const value of [null, undefined, '', 'foo', 'hasOwnProperty', 1, ['narrow']]) {
      const result = getEmailDesignOptions({
        contentWidth: value,
        lineSpacing: value,
        dividerStyle: value,
      });
      assert.deepEqual(result, TODAY);
    }
  });

  it('hides the byline and View in browser only when they are switched off', function () {
    const hidden = getEmailDesignOptions({ showByline: false, showViewInBrowser: false });
    assert.equal(hidden.showByline, false);
    assert.equal(hidden.showViewInBrowser, false);

    for (const value of [true, null, undefined]) {
      const result = getEmailDesignOptions({ showByline: value, showViewInBrowser: value });
      assert.equal(result.showByline, true);
      assert.equal(result.showViewInBrowser, true);
    }
  });

  it('uses the card layout only when the layout is card', function () {
    assert.equal(getEmailDesignOptions({ layout: 'card' }).hasCardLayout, true);
    for (const layout of ['flat', null, undefined, '', 'Card', 'hasOwnProperty']) {
      assert.equal(getEmailDesignOptions({ layout }).hasCardLayout, false, String(layout));
    }
  });

  it('uses a white card when the card colour is missing or invalid', function () {
    for (const cardColor of VALID_HEX_COLORS) {
      assert.equal(getEmailDesignOptions({ cardColor }).cardColor, cardColor);
    }
    for (const cardColor of INVALID_HEX_COLORS) {
      assert.equal(getEmailDesignOptions({ cardColor }).cardColor, '#ffffff');
    }
  });

  it('gives the card a 12px radius unless its corners are square', function () {
    assert.equal(getEmailDesignOptions({ cardCorners: 'square' }).cardRadius, 0);
    for (const cardCorners of ['rounded', null, undefined, 'foo']) {
      assert.equal(getEmailDesignOptions({ cardCorners }).cardRadius, 12, String(cardCorners));
    }
  });

  it('uses the background colour as the page colour', function () {
    assert.equal(
      getEmailDesignOptions({ backgroundColor: '#e8e2d6' }).pageBackgroundColor,
      '#e8e2d6',
    );
    assert.equal(
      getEmailDesignOptions({ backgroundColor: 'light' }).pageBackgroundColor,
      '#ffffff',
    );
  });

  it('does not add values to getEmailDesign, which welcome emails also use', function () {
    const design = getEmailDesign({});
    for (const key of Object.keys(TODAY)) {
      assert.equal(Object.hasOwn(design, key), false, key);
    }
  });
});

describe('getNewsletterEmailDesign', function () {
  const settings = {
    accentColor: '#ff1a75',
    backgroundColor: '#e8e2d6',
    buttonColor: null,
    dividerColor: null,
    headerBackgroundColor: null,
    linkColor: null,
    postTitleColor: null,
    sectionTitleColor: null,
  };

  it('is getEmailDesign for the flat layout', function () {
    const flat = getEmailDesignOptions({ layout: 'flat', cardColor: '#000000' });
    assert.deepEqual(getNewsletterEmailDesign(settings, flat), getEmailDesign(settings));
    assert.deepEqual(
      getNewsletterEmailDesign(settings, getEmailDesignOptions()),
      getEmailDesign(settings),
    );
  });

  it('derives the colours from the card colour in the card layout', function () {
    const card = getEmailDesignOptions({ layout: 'card', cardColor: '#ffffff' });
    const design = getNewsletterEmailDesign({ ...settings, backgroundColor: '#000000' }, card);

    assert.deepEqual(design, getEmailDesign({ ...settings, backgroundColor: '#ffffff' }));
    assert.equal(design.backgroundColor, '#ffffff');
    assert.equal(design.backgroundIsDark, false);
    assert.equal(design.textColor.toUpperCase(), '#000000');
  });

  it('turns auto colours light on a dark card, whatever the page colour', function () {
    const card = getEmailDesignOptions({ layout: 'card', cardColor: '#1f2430' });
    const design = getNewsletterEmailDesign(settings, card);

    assert.equal(design.backgroundColor, '#1f2430');
    assert.equal(design.backgroundIsDark, true);
    assert.equal(design.headerBackgroundIsDark, true);
    for (const key of ['textColor', 'buttonColor', 'linkColor', 'postTitleColor']) {
      assert.equal(design[key].toUpperCase(), '#FFFFFF', key);
    }
    assert.equal(design.buttonTextColor.toUpperCase(), '#000000');
    // Not derived from the background
    assert.equal(design.dividerColor, '#e0e7eb');
    assert.equal(design.sectionTitleColor, null);
  });

  it('keeps chosen colours in the card layout', function () {
    const card = getEmailDesignOptions({ layout: 'card', cardColor: '#1f2430' });
    const design = getNewsletterEmailDesign(
      {
        ...settings,
        linkColor: 'accent',
        postTitleColor: '#123456',
        headerBackgroundColor: '#ffffff',
      },
      card,
    );

    assert.equal(design.linkColor, '#ff1a75');
    assert.equal(design.postTitleColor, '#123456');
    // The header colour sits under the header, so header text follows it
    assert.equal(design.headerBackgroundIsDark, false);
  });
});
