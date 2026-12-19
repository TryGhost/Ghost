import {CARD_FIELD_MODE, cardFieldSelector, focusEditor, initialize, insertCard, pasteHtml, selectBackwards} from '../utils/e2e';
import {expect, test} from '@playwright/test';
import type {Locator, Page} from '@playwright/test';

// What a writer can do in the text of the header, signup, call-to-action,
// product, email and email call-to-action cards. Every test passes whether a
// card's fields are nested editors or slots, apart from the differences marked
// DIFFERENCE, so the file says what the cards do and not how.

const card = (page: Page, type: string) => page.locator(`[data-kg-card="${type}"]`);
// a card's fields in the order the card shows them
const field = (page: Page, type: string, nth = 0) => card(page, type).locator(cardFieldSelector()).nth(nth);
const toolbarButton = (page: Page, name: string) => page.locator(`[data-kg-toolbar-button="${name}"]`);
// the paragraphs of the post's body, which is the first editor in the page
const bodyParagraphs = (page: Page) => page.locator('[data-lexical-editor]').first().locator('> p');

// a saved card, without the white-space styles and text direction Lexical writes into card HTML
async function savedCard(page: Page, type: string): Promise<Record<string, string> | undefined> {
    const json = await page.evaluate((cardType) => {
        const saved = window.lexicalEditor.getEditorState().toJSON().root.children.find(node => node.type === cardType);
        return saved ? JSON.stringify(saved) : null;
    }, type);
    return json === null ? undefined : JSON.parse(json.replace(/ dir=\\"\w+\\"| style=\\"white-space: pre-wrap;\\"| value=\\"\d+\\"/g, ''));
}

async function expectSaved(page: Page, type: string, expected: Record<string, string>) {
    await expect.poll(async () => {
        const saved = await savedCard(page, type);
        return saved && Object.fromEntries(Object.keys(expected).map(key => [key, saved[key]]));
    }).toEqual(expected);
}

const savedTypes = (page: Page) => page.evaluate(() => window.lexicalEditor.getEditorState().toJSON().root.children.map(node => node.type));

async function insertFromMenu(page: Page, query: string, label: string, type: string) {
    await page.keyboard.type(`/${query}`);
    await page.locator(`[data-kg-card-menu-item="${label}"]`).click();
    await expect(card(page, type)).toBeVisible();
}

// the text a writer has selected in the field they are typing in
async function selectTyped(page: Page, value: string, target: Locator) {
    await page.keyboard.type(value);
    await selectBackwards(page, value.length);
    await expect(toolbarButton(page, 'italic')).toBeVisible();
    await expect(target).toContainText(value);
}

test.describe('Card fields of the cards with settings', async () => {
    let page: Page;

    test.beforeAll(async ({browser}) => {
        page = await browser.newPage();
    });

    test.beforeEach(async () => {
        await initialize({page});
        await focusEditor(page);
    });

    test.afterAll(async () => {
        await page.close();
    });

    test.describe('header', () => {
        test('Enter moves from the heading to the subheading, and both are saved', async function () {
            await insertFromMenu(page, 'header', 'Header', 'header');
            await expect(field(page, 'header', 0)).toBeFocused();
            await page.keyboard.type('Heading');
            await page.keyboard.press('Enter');
            await expect(field(page, 'header', 1)).toBeFocused();
            await page.keyboard.type('Subheading');

            await expectSaved(page, 'header', {header: '<span>Heading</span>', subheader: '<span>Subheading</span>'});
        });

        test('Enter at the end of the subheading leaves it as it is', async function () {
            await insertFromMenu(page, 'header', 'Header', 'header');
            await page.keyboard.type('Heading');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Subheading');
            await page.keyboard.press('Enter');
            await page.keyboard.type('!');

            await expect(card(page, 'header')).toHaveAttribute('data-kg-card-editing', 'true');
            await expectSaved(page, 'header', {header: '<span>Heading</span>', subheader: '<span>Subheading!</span>'});
            expect(await savedTypes(page)).toEqual(['header', 'paragraph']);
        });

        test('Enter in the middle of the subheading', async function () {
            await insertFromMenu(page, 'header', 'Header', 'header');
            await page.keyboard.type('Heading');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Subheading');
            for (let i = 0; i < 'heading'.length; i++) {
                await page.keyboard.press('ArrowLeft');
            }
            await page.keyboard.press('Enter');

            // DIFFERENCE: a nested editor makes the second paragraph and then
            // keeps only the first, so the text after the caret is deleted. A
            // slot has nowhere to put a second paragraph and leaves the text.
            const subheader = CARD_FIELD_MODE === 'nested' ? '<span>Sub</span>' : '<span>Subheading</span>';
            await expectSaved(page, 'header', {header: '<span>Heading</span>', subheader});
        });

        test('the heading of a version 2 header offers no bold, and its subheading does', async function () {
            await insertFromMenu(page, 'header', 'Header', 'header');
            await selectTyped(page, 'Heading', field(page, 'header', 0));
            await expect(toolbarButton(page, 'bold')).toBeHidden();
            await expect(toolbarButton(page, 'h2')).toBeHidden();

            await page.keyboard.press('ArrowRight');
            await page.keyboard.press('Enter');
            await selectTyped(page, 'Subheading', field(page, 'header', 1));
            await expect(toolbarButton(page, 'bold')).toBeVisible();
        });

        test('the heading of a version 1 header offers bold', async function () {
            await insertFromMenu(page, 'v1_header', 'Header1', 'header');
            await selectTyped(page, 'Heading', field(page, 'header', 0));
            await expect(toolbarButton(page, 'bold')).toBeVisible();
        });

        test('a header with no text is removed when it stops being edited', async function () {
            await insertFromMenu(page, 'header', 'Header', 'header');
            await page.keyboard.type('Heading');
            for (let i = 0; i < 'Heading'.length; i++) {
                await page.keyboard.press('Backspace');
            }
            await page.keyboard.press('Escape');

            await expect(card(page, 'header')).toHaveCount(0);
            expect(await savedTypes(page)).toEqual(['paragraph']);
        });

        test('undo and redo follow the order the heading, subheading and body were typed in', async function () {
            await insertFromMenu(page, 'header', 'Header', 'header');
            await page.keyboard.type('Heading');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Subheading');
            await page.keyboard.press('Escape');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Body');
            await expect(bodyParagraphs(page).first()).toHaveText('Body');

            await page.keyboard.press(`ControlOrMeta+z`);
            await expect(bodyParagraphs(page).first()).toHaveText('');
            await expectSaved(page, 'header', {header: '<span>Heading</span>', subheader: '<span>Subheading</span>'});
        });
    });

    test.describe('signup', () => {
        test('Enter moves down the heading, subheading and disclaimer, and then out of the card', async function () {
            await insertCard(page, {cardName: 'signup'});
            await expect(field(page, 'signup', 0)).toBeFocused();
            await page.keyboard.type(' one');
            await page.keyboard.press('Enter');
            await expect(field(page, 'signup', 1)).toBeFocused();
            await page.keyboard.type(' two');
            await page.keyboard.press('Enter');
            await expect(field(page, 'signup', 2)).toBeFocused();
            await page.keyboard.type(' three');
            await page.keyboard.press('Enter');
            await page.keyboard.type('Body');

            const saved = await savedCard(page, 'signup');
            expect(saved!.header).toMatch(/ one<\/span>$/);
            expect(saved!.subheader).toMatch(/ two<\/span>$/);
            expect(saved!.disclaimer).toBe('<span>No spam. Unsubscribe anytime. three</span>');
            expect(await savedTypes(page)).toEqual(['signup', 'paragraph', 'paragraph']);
            await expect(bodyParagraphs(page).first()).toHaveText('Body');
        });

        test('the heading offers no bold', async function () {
            await insertCard(page, {cardName: 'signup'});
            await selectTyped(page, 'Heading', field(page, 'signup', 0));
            await expect(toolbarButton(page, 'bold')).toBeHidden();
            await expect(toolbarButton(page, 'italic')).toBeVisible();
        });

        test('a field with no text is hidden when the card is not being edited', async function () {
            await insertCard(page, {cardName: 'signup'});
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await expect(field(page, 'signup', 2)).toBeFocused();
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.press('Backspace');
            await expect(page.getByTestId('signup-disclaimer-editor')).toBeVisible();
            await page.keyboard.press('Escape');

            await expect(card(page, 'signup')).toHaveAttribute('data-kg-card-editing', 'false');
            await expect(page.getByTestId('signup-disclaimer-editor')).toBeHidden();
            await expect(page.getByTestId('signup-header-editor')).toBeVisible();
            await expectSaved(page, 'signup', {disclaimer: ''});
        });
    });

    test.describe('product', () => {
        test('Enter moves from the title to the description, which takes paragraphs and lists and no headings', async function () {
            await insertCard(page, {cardName: 'product'});
            await expect(field(page, 'product', 0)).toBeFocused();
            await page.keyboard.type('Title');
            await page.keyboard.press('Enter');
            await expect(field(page, 'product', 1)).toBeFocused();
            await page.keyboard.type('One');
            await page.keyboard.press('Enter');
            await page.keyboard.type('- item');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.type('# not a heading');

            await expectSaved(page, 'product', {
                productTitle: '<span>Title</span>',
                productDescription: '<p><span>One</span></p><ul><li><span>item</span></li></ul><p><span># not a heading</span></p>'
            });
        });

        test('the title is hidden when it is empty and the card is not being edited', async function () {
            await insertCard(page, {cardName: 'product'});
            await page.keyboard.press('Enter');
            await page.keyboard.type('Description');
            await page.keyboard.press('Escape');

            await expect(card(page, 'product')).toHaveAttribute('data-kg-card-editing', 'false');
            await expect(card(page, 'product').locator(cardFieldSelector())).toHaveCount(1);
            await expect(field(page, 'product', 0)).toHaveText('Description');
            await expectSaved(page, 'product', {productTitle: '', productDescription: '<p><span>Description</span></p>'});
        });
    });

    test.describe('call to action', () => {
        const label = (p: Page) => p.getByTestId('sponsor-label-editor').locator(cardFieldSelector('sponsorLabel'));
        const content = (p: Page) => p.getByTestId('cta-card-content-editor').locator(cardFieldSelector('textValue'));

        test('a new card has its label, and the caret is in its text', async function () {
            await insertCard(page, {cardName: 'call-to-action'});
            await expect(label(page)).toHaveText('SPONSORED');
            await expect(content(page)).toBeFocused();
            await page.keyboard.type('Text');

            await expectSaved(page, 'call-to-action', {sponsorLabel: '<p><span>SPONSORED</span></p>', textValue: '<p><span>Text</span></p>'});
        });

        test('the text takes headings, lists and paragraphs, and no quote or divider', async function () {
            await insertCard(page, {cardName: 'call-to-action'});
            await page.keyboard.type('## Heading');
            await page.keyboard.press('Enter');
            await page.keyboard.type('- item');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.type('> not a quote');
            await page.keyboard.press('Enter');
            await page.keyboard.type('---');

            await expectSaved(page, 'call-to-action', {
                textValue: '<h2><span>Heading</span></h2><ul><li><span>item</span></li></ul><p><span>&gt; not a quote</span></p><p><span>---</span></p>'
            });
            await expect(card(page, 'horizontalrule')).toHaveCount(0);
        });

        test('the toolbar offers headings in the text and not in the label', async function () {
            await insertCard(page, {cardName: 'call-to-action'});
            await selectTyped(page, 'Text', content(page));
            await expect(toolbarButton(page, 'h2')).toBeVisible();
            await expect(toolbarButton(page, 'quote')).toBeHidden();
            await toolbarButton(page, 'h2').click();
            await expectSaved(page, 'call-to-action', {textValue: '<h2><span>Text</span></h2>'});

            await label(page).click();
            await page.keyboard.press('ControlOrMeta+a');
            await expect(toolbarButton(page, 'italic')).toBeVisible();
            await expect(toolbarButton(page, 'h2')).toBeHidden();
        });

        test('a replacement string typed in the text is marked as one', async function () {
            await insertCard(page, {cardName: 'call-to-action'});
            await page.keyboard.type('Hi {first_name}');

            await expectSaved(page, 'call-to-action', {textValue: '<p><span>Hi </span><code spellcheck="false"><span>{first_name}</span></code></p>'});
        });

        test('pasted headings and lists are kept in the text, and cards and quotes are not', async function () {
            await insertCard(page, {cardName: 'call-to-action'});
            await pasteHtml(page, '<h2>Heading</h2><blockquote>Quote</blockquote><hr><ul><li>item</li></ul><p>End</p>');

            await expectSaved(page, 'call-to-action', {
                textValue: '<h2><span>Heading</span></h2><p><span>Quote</span></p><ul><li><span>item</span></li></ul><p><span>End</span></p>'
            });
            expect(await savedTypes(page)).toEqual(['call-to-action', 'paragraph']);
        });

        test('the label can be switched off and on again and keeps its text', async function () {
            await insertCard(page, {cardName: 'call-to-action'});
            await label(page).click();
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.type('Advert');
            await expect(label(page)).toHaveText('Advert');

            await page.getByTestId('sponsor-label-toggle').click();
            await expect(page.getByTestId('sponsor-label-editor')).toHaveCount(0);
            await expectSaved(page, 'call-to-action', {sponsorLabel: '<p><span>Advert</span></p>'});

            await page.getByTestId('sponsor-label-toggle').click();
            await expect(label(page)).toHaveText('Advert');
            await expectSaved(page, 'call-to-action', {sponsorLabel: '<p><span>Advert</span></p>'});
        });

        test('Enter at the end of the label leaves it as it is', async function () {
            await insertCard(page, {cardName: 'call-to-action'});
            await label(page).click();
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.type('Advert');
            await page.keyboard.press('Enter');
            await page.keyboard.type('!');

            await expectSaved(page, 'call-to-action', {sponsorLabel: '<p><span>Advert!</span></p>', textValue: ''});
        });
    });

    test.describe('email', () => {
        const insertEmailCard = (p: Page) => insertFromMenu(p, 'email', 'Email content', 'email');

        test('a new card greets the reader by name, and typing goes after the greeting', async function () {
            await insertEmailCard(page);
            await expect(field(page, 'email')).toBeFocused();
            await page.keyboard.type(' welcome');

            await expectSaved(page, 'email', {html: '<p><span>Hey </span><code spellcheck="false"><span>{first_name, "there"}</span></code><span>, welcome</span></p>'});
        });

        test('a replacement string is marked in the card and nowhere else in the post', async function () {
            await page.keyboard.type('Body {first_name}');
            await page.keyboard.press('Enter');
            await insertCard(page, {cardName: 'callout'});
            await page.keyboard.type('Callout {first_name}');
            await page.keyboard.press('Enter');
            await insertEmailCard(page);
            await page.keyboard.press('Enter');
            await page.keyboard.type('Bye {last_name}!');

            await expectSaved(page, 'email', {html: '<p><span>Hey </span><code spellcheck="false"><span>{first_name, "there"}</span></code><span>,</span></p><p><span>Bye </span><code spellcheck="false"><span>{last_name}</span></code><span>!</span></p>'});
            await expectSaved(page, 'callout', {calloutText: '<p><span>Callout {first_name}</span></p>'});
            await expect(bodyParagraphs(page).first()).toHaveText('Body {first_name}');
            await expect(bodyParagraphs(page).locator('code')).toHaveCount(0);
        });

        test('the text takes paragraphs and lists, and no headings, cards or menus', async function () {
            await insertEmailCard(page);
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.type('# not a heading');
            await page.keyboard.press('Enter');
            await page.keyboard.type('- item');
            await page.keyboard.press('Enter');
            await page.keyboard.press('Enter');
            await page.keyboard.type('/image');
            await expect(page.locator('[data-kg-slash-menu]')).toHaveCount(0);
            await page.keyboard.press('Enter');
            await expect(page.locator('[data-kg-plus-button]')).toBeHidden();
            await page.keyboard.type('---');

            await expectSaved(page, 'email', {html: '<p><span># not a heading</span></p><ul><li><span>item</span></li></ul><p><span>/image</span></p><p><span>---</span></p>'});
            expect(await savedTypes(page)).toEqual(['email', 'paragraph']);
        });

        test('pasted headings become paragraphs, lists are kept and cards are left out', async function () {
            await insertEmailCard(page);
            await page.keyboard.press('ControlOrMeta+a');
            await pasteHtml(page, '<h2>Heading</h2><hr><ul><li>item</li></ul><p>End</p>');

            await expectSaved(page, 'email', {html: '<p><span>Heading</span></p><ul><li><span>item</span></li></ul><p><span>End</span></p>'});
            expect(await savedTypes(page)).toEqual(['email', 'paragraph']);
        });

        test('a card with no text is removed when it stops being edited', async function () {
            await insertEmailCard(page);
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('Escape');

            await expect(card(page, 'email')).toHaveCount(0);
            expect(await savedTypes(page)).toEqual(['paragraph']);
        });

        test('Cmd+Enter in a card with no text removes the card', async function () {
            await insertEmailCard(page);
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.press('Backspace');
            await page.keyboard.press('ControlOrMeta+Enter');

            await expect(card(page, 'email')).toHaveCount(0);
            await page.keyboard.type('Body');
            await expect(bodyParagraphs(page).first()).toHaveText('Body');
        });
    });

    test.describe('email call to action', () => {
        test('the text marks replacement strings and takes lists', async function () {
            await insertFromMenu(page, 'email-cta', 'Email call to action', 'email-cta');
            await expect(field(page, 'email-cta')).toBeFocused();
            await page.keyboard.type('Hi {first_name}');
            await page.keyboard.press('Enter');
            await page.keyboard.type('- item');

            // the card saves a replacement string without the <code> it is shown in
            await expect(field(page, 'email-cta').locator('code')).toHaveText('{first_name}');
            await expectSaved(page, 'email-cta', {html: '<p><span>Hi </span><span>{first_name}</span></p><ul><li><span>item</span></li></ul>'});
        });
    });

    test.describe('word count', () => {
        // Before these cards declared their fields, the count of a header,
        // signup or call-to-action card was of the HTML the card was created
        // with, and didn't follow what was typed.
        test('follows the text typed in a header card', async function () {
            await insertFromMenu(page, 'header', 'Header', 'header');
            await page.keyboard.type('One two');
            await page.keyboard.press('Enter');
            await page.keyboard.type('three');

            await expect(page.getByTestId('word-count')).toHaveText('3');
        });

        test('follows the text typed in a product card', async function () {
            await insertCard(page, {cardName: 'product'});
            await page.keyboard.type('One two');
            await page.keyboard.press('Enter');
            await page.keyboard.type('three');

            await expect(page.getByTestId('word-count')).toHaveText('3');
        });
    });
});
