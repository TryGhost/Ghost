import fs from 'fs';
import jsdom from 'jsdom';
import prettier from '@prettier/sync';
import startCase from 'lodash/startCase.js';
import {E2E_PORT} from '../../playwright.config';
import {expect, test} from '@playwright/test';

const {JSDOM} = jsdom;
const browserCtrlOrCmdMap = new WeakMap();

// Where the editors under test keep card fields. The suite runs once for each:
// `pnpm test:acceptance` with nested editors, as a host that passes nothing
// gets, and `pnpm test:acceptance:slots` with slots. The same variable tells
// the demo's dev server which to build its editors with.
export const CARD_FIELD_MODE = process.env.VITE_CARD_FIELD_MODE === 'slots' ? 'slots' : 'nested';

// The two kinds of field put different elements in the page: a nested
// editor's root, or the container of a slot. A test that has to name the
// element asks for it here, so one test covers both.

// CSS selector for the element that holds a card field's content
export function cardFieldSelector(name?: string) {
    if (CARD_FIELD_MODE === 'nested') {
        return '[data-lexical-editor]';
    }
    return name ? `[data-lexical-slot="${name}"]` : '[data-lexical-slot]';
}

// That element with `content` in it, for DOM snapshots. A slot that holds
// several paragraphs has one more element around them (`blocks`). A snapshot
// that compares classes says so with `proseClass`: the editor's text styles
// are on the parent of the paragraphs.
export function cardFieldHtml(name: string, content: string, {editable = false, blocks = false, proseClass = false} = {}) {
    const prose = proseClass ? 'class="kg-prose" ' : '';
    if (CARD_FIELD_MODE === 'nested') {
        const attributes = editable
            ? 'contenteditable="true" role="textbox" spellcheck="true" data-lexical-editor="true"'
            : 'contenteditable="false" spellcheck="true" data-lexical-editor="true" tabindex="-1"';
        return `<div ${prose}${attributes}>${content}</div>`;
    }
    if (blocks) {
        return `<div contenteditable="${editable}" data-lexical-slot="${name}"><div ${prose}>${content}</div></div>`;
    }
    return `<div ${prose}contenteditable="${editable}" data-lexical-slot="${name}">${content}</div>`;
}

export async function initialize({page, uri = '/#/?content=false'}) {
    const url = `http://localhost:${E2E_PORT}${uri}`;

    const currentViewportSize = page.viewportSize();
    if (currentViewportSize.width !== 1000 || currentViewportSize.height !== 1000) {
        await page.setViewportSize({width: 1000, height: 1000});
    }

    const currentUrl = page.url();
    if (currentUrl === 'about:blank') {
        // First page load
        await page.goto(url);

        await page.waitForSelector('.koenig-lexical');

        await exposeLexicalEditor(page);
    } else {
        // Subsequent pages navigated to using react router
        await page.evaluate(async ([navigateTo, force]) => {
            window.lexicalEditor.blur();
            window.lexicalEditor.setEditorState(window.originalEditorState);

            if (force) {
                // Purposefully navigate away from the current page to ensure component is reloaded
                window.navigate('/404');
                await new Promise((res) => {
                    setTimeout(() => {
                        // Navigate in a task to ensure React Router cannot optimise out our first navigation
                        window.navigate(navigateTo);
                        res();
                    }, 10);
                });
            } else {
                await window.navigate(navigateTo);
            }
        }, [uri.slice(2), currentUrl === url]);
        await exposeLexicalEditor(page);
    }

    browserCtrlOrCmdMap.set(page, await page.evaluate(() => {
        return navigator.platform.includes('Mac') ? 'Meta' : 'Control';
    }));
}

async function exposeLexicalEditor(page) {
    await page.waitForSelector('[data-lexical-editor]');
    await page.evaluate(() => {
        window.lexicalEditor = document.querySelector('[data-lexical-editor]').__lexicalEditor;
        window.originalEditorState = window.lexicalEditor.getEditorState();
    });
}

// Lexical reads a caret move on the browser's selectionchange event, which
// Chrome dispatches a few milliseconds after the move. From Lexical 0.47
// Backspace and Delete measure what to delete from the caret Lexical last read
// (facebook/lexical#8774), so a test that deletes straight after moving the
// caret waits for the move to be read first, as a person's next key would.
export async function waitForSelectionRead(page) {
    await page.evaluate(() => new Promise((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve));
    }));
}

export async function focusEditor(page, parentSelector = '.koenig-lexical') {
    const selector = `${parentSelector} div[contenteditable="true"]`;
    await page.focus(selector);
}

export async function assertHTML(
    page,
    expectedHtml,
    {
        selector = 'div[contenteditable="true"]',
        ignoreClasses = true,
        ignoreInlineStyles = true,
        ignoreInnerSVG = true,
        getBase64FileFormat = true,
        ignoreCardContents = false,
        ignoreCardSettings = false,
        ignoreCardToolbarContents = false,
        ignoreDragDropAttrs = true,
        ignoreDataTestId = true,
        ignoreCardCaptionContents = false,
        ignoreAutoDirection = true,
        ignoreManagedLineBreaks = true,
        ignoreDecoratorBoundaryAnchors = true
    } = {}
) {
    const actualHtml = await page.$eval(selector, e => e.innerHTML);
    const actual = prettifyHTML(actualHtml.replace(/\n/gm, ''), {
        ignoreClasses,
        ignoreInlineStyles,
        ignoreInnerSVG,
        getBase64FileFormat,
        ignoreCardContents,
        ignoreCardSettings,
        ignoreCardToolbarContents,
        ignoreDragDropAttrs,
        ignoreDataTestId,
        ignoreCardCaptionContents,
        ignoreAutoDirection,
        ignoreManagedLineBreaks,
        ignoreDecoratorBoundaryAnchors
    });
    const expected = prettifyHTML(expectedHtml.replace(/\n/gm, ''), {
        ignoreClasses,
        ignoreInlineStyles,
        ignoreInnerSVG,
        getBase64FileFormat,
        ignoreCardContents,
        ignoreCardSettings,
        ignoreCardToolbarContents,
        ignoreDragDropAttrs,
        ignoreDataTestId,
        ignoreCardCaptionContents,
        ignoreAutoDirection,
        ignoreManagedLineBreaks,
        ignoreDecoratorBoundaryAnchors
    });
    expect(actual).toEqual(expected);
}

export function prettifyHTML(string, options = {}) {
    let output = string;

    if (options.ignoreInnerSVG) {
        output = output.replace(/<svg[^>]*>.*?<\/svg>/g, '<svg></svg>');
    }

    if (options.getBase64FileFormat) {
        output = output.replace(/(^|[\s">])data:([^;]*);([^"]*),([^"]*)/g, '$1data:$2;$3,BASE64DATA');
    }

    if (options.ignoreDragDropAttrs) {
        output = output.replace(/data-koenig-dnd-.*?=".*?"/g, '');
    }

    // Lexical keeps a card field that its card isn't showing, such as an empty
    // caption, in a hidden element at the start of the card's own element. It
    // is not part of what the card renders, and a nested editor that isn't
    // shown has no element at all.
    if (output.includes('data-lexical-slot')) {
        const {document} = (new JSDOM(output)).window;
        document.querySelectorAll('[data-lexical-decorator] > [data-lexical-slot]').forEach(element => element.remove());
        output = document.body.innerHTML;
    }

    // replace all instances of blob:http with "blob:..."
    output = output.replace(/blob:http[^"]*/g, 'blob:...');

    // perform these replacements before class and testid removal so we can use them in selectors
    if (options.ignoreCardContents || options.ignoreCardToolbarContents || options.ignoreCardCaptionContents || options.ignoreCardSettings) {
        const {document} = (new JSDOM(output)).window;

        const querySelectors = [];
        if (options.ignoreCardContents) {
            querySelectors.push('[data-kg-card]');
        }
        if (options.ignoreCardToolbarContents) {
            querySelectors.push('[data-kg-card-toolbar]');
        }
        if (options.ignoreCardCaptionContents) {
            querySelectors.push('figcaption');
        }
        if (options.ignoreCardSettings) {
            querySelectors.push('[data-testid="settings-panel"]');
        }

        document.querySelectorAll(querySelectors.join(', ')).forEach((element) => {
            element.innerHTML = '';
        });
        output = document.body.innerHTML;
    }

    if (options.ignoreClasses) {
        output = output.replace(/\sclass="([^"]*)"/g, '');
    }

    if (options.ignoreDataTestId) {
        output = output.replace(/\sdata-testid="([^"]*)"/g, '');
    }

    if (options.ignoreInlineStyles) {
        output = output.replace(/\sstyle="([^"]*)"/g, '');
    }

    // Lexical renders every top-level block whose direction isn't set with
    // dir="auto", so the browser works out each block's direction
    if (options.ignoreAutoDirection) {
        output = output.replace(/\sdir="auto"/g, '');
    }

    // From Lexical 0.46 the line break the editor adds to keep an empty block
    // selectable carries data-lexical-managed-linebreak
    if (options.ignoreManagedLineBreaks) {
        output = output.replace(/\sdata-lexical-managed-linebreak="true"/g, '');
    }

    // From Lexical 0.50 the editor puts a zero-size <img> outside a card that
    // is the first or last block, so browsers keep painting a selection that
    // ends next to it (facebook/lexical#8922). It is no part of the document.
    if (options.ignoreDecoratorBoundaryAnchors) {
        output = output.replace(/<img (?:[^>]+ )?data-lexical-decorator-boundary="true"(?: [^>]+)?>/g, '');
    }

    return prettier
        .format(output, {
            attributeGroups: ['$DEFAULT', '^data-'],
            attributeSort: 'ASC',
            bracketSameLine: true,
            htmlWhitespaceSensitivity: 'ignore',
            parser: 'html',
            plugins: ['prettier-plugin-organize-attributes']
        })
        .trim();
}

export function prettifyJSON(string) {
    let output = string;

    // replace urls inside markdown links
    output = output.replace(/\(blob:http[^"]*\)/g, '(blob:...)');
    // replace any other urls
    output = output.replace(/blob:http[^"]*/g, 'blob:...');

    return prettier.format(output, {
        parser: 'json'
    });
}

// This function does not suppose to do anything, it's only used as a trigger
// for prettier auto-formatting (https://prettier.io/blog/2020/08/24/2.1.0.html#api)
export function html(partials, ...params) {
    let output = '';
    for (let i = 0; i < partials.length; i++) {
        output += partials[i];
        if (i < partials.length - 1) {
            output += params[i];
        }
    }
    return output;
}

export async function assertSelection(page, expected) {
    // Assert the selection of the editor matches the snapshot
    const selection = await page.evaluate(() => {
        const rootElement = document.querySelector('div[contenteditable="true"]');

        // Lexical's decorator boundary anchors (see prettifyHTML) take a place
        // among the DOM's children but are no part of the document, so paths
        // and element offsets don't count them
        const anchorsBefore = (parent, index) => Array.from(parent.childNodes)
            .slice(0, index)
            .filter(child => child.nodeType === Node.ELEMENT_NODE && child.hasAttribute('data-lexical-decorator-boundary'))
            .length;

        const getPathFromNode = (node) => {
            const path = [];
            if (node === rootElement) {
                return [];
            }
            while (node !== null) {
                const parent = node.parentNode;
                if (parent === null || node === rootElement) {
                    break;
                }
                const index = Array.from(parent.childNodes).indexOf(node);
                path.push(index - anchorsBefore(parent, index));
                node = parent;
            }
            return path.reverse();
        };

        const getOffset = (node, offset) => {
            return node && node.nodeType === Node.ELEMENT_NODE ? offset - anchorsBefore(node, offset) : offset;
        };

        const {anchorNode, anchorOffset, focusNode, focusOffset} = window.getSelection();

        return {
            anchorOffset: getOffset(anchorNode, anchorOffset),
            anchorPath: getPathFromNode(anchorNode),
            focusOffset: getOffset(focusNode, focusOffset),
            focusPath: getPathFromNode(focusNode)
        };
    }, expected);

    expect(selection.anchorPath).toEqual(expected.anchorPath);

    if (Array.isArray(expected.anchorOffset)) {
        const [start, end] = expected.anchorOffset;
        expect(selection.anchorOffset).toBeGreaterThanOrEqual(start);
        expect(selection.anchorOffset).toBeLessThanOrEqual(end);
    } else {
        expect(selection.anchorOffset).toEqual(expected.anchorOffset);
    }

    expect(selection.focusPath).toEqual(expected.focusPath);

    if (Array.isArray(expected.focusOffset)) {
        const [start, end] = expected.focusOffset;
        expect(selection.focusOffset).toBeGreaterThanOrEqual(start);
        expect(selection.focusOffset).toBeLessThanOrEqual(end);
    } else {
        expect(selection.focusOffset).toEqual(expected.focusOffset);
    }
}

export async function assertPosition(page, selector, expectedBox, {threshold = 0} = {}) {
    const assertedElem = await page.$(selector);
    const assertedBox = await assertedElem.boundingBox();

    ['x', 'y'].forEach((boxProperty) => {
        if (Object.prototype.hasOwnProperty.call(expectedBox, boxProperty)) {
            expect(assertedBox[boxProperty], boxProperty).toBeGreaterThanOrEqual(expectedBox[boxProperty] - threshold);
            expect(assertedBox[boxProperty], boxProperty).toBeLessThanOrEqual(expectedBox[boxProperty] + threshold);
        }
    });
}

export async function getEditorStateJSON(page) {
    const json = await page.evaluate(() => {
        const rootElement = document.querySelector('div[contenteditable="true"]');
        const editor = rootElement.__lexicalEditor;
        return JSON.stringify(editor.getEditorState().toJSON());
    });

    return json;
}

export async function assertRootChildren(page, expectedState) {
    const state = await getEditorStateJSON(page);
    const actualState = JSON.stringify(JSON.parse(state).root.children);

    // key order is no part of the document, and Lexical changes it between versions
    const actual = JSON.parse(prettifyJSON(actualState));
    const expected = JSON.parse(prettifyJSON(expectedState));

    expect(actual).toEqual(expected);
}

// Firefox ignores the clipboardData passed to the ClipboardEvent constructor
// and gives the event an empty one of its own, so the test's data goes into
// the event's clipboardData after the event is made
async function dispatchPaste(page, data = {}, fileTransfer = null) {
    await page.evaluate(({textData, files}) => {
        const event = new ClipboardEvent('paste', {
            clipboardData: new DataTransfer(),
            bubbles: true,
            cancelable: true
        });

        for (const file of files?.files ?? []) {
            event.clipboardData.items.add(file);
        }
        Object.keys(textData).forEach((mimeType) => {
            event.clipboardData.setData(mimeType, textData[mimeType]);
        });

        document.activeElement.dispatchEvent(event);

        event.clipboardData.clearData();
    }, {textData: data, files: fileTransfer});
}

export async function paste(page, data) {
    await dispatchPaste(page, data);
}

export async function pasteText(page, content) {
    await paste(page, {'text/plain': content});
}

export async function pasteHtml(page, content) {
    await paste(page, {'text/html': content});
}

export async function pasteLexical(page, content) {
    await paste(page, {'application/x-lexical-editor': content});
}

export async function pasteFiles(page, files) {
    await dispatchPaste(page, {}, await createDataTransfer(page, files));
}

export async function pasteFilesWithText(page, files, text = {}) {
    await dispatchPaste(page, text, await createDataTransfer(page, files));
}

export async function dragMouse(
    page,
    fromBoundingBox,
    toBoundingBox,
    positionStart = 'middle',
    positionEnd = 'middle',
    mouseUp = true,
    hover = 0,
    steps = 1
) {
    let fromX = fromBoundingBox.x;
    let fromY = fromBoundingBox.y;
    if (positionStart === 'middle') {
        fromX += fromBoundingBox.width / 2;
        fromY += fromBoundingBox.height / 2;
    } else if (positionStart === 'end') {
        fromX += fromBoundingBox.width;
        fromY += fromBoundingBox.height;
    }
    await page.mouse.move(fromX, fromY);
    await page.mouse.down();

    let toX = toBoundingBox.x;
    let toY = toBoundingBox.y;
    if (positionEnd === 'middle') {
        toX += toBoundingBox.width / 2;
        toY += toBoundingBox.height / 2;
    } else if (positionEnd === 'end') {
        toX += toBoundingBox.width;
        toY += toBoundingBox.height;
    }

    await page.mouse.move(toX, toY, {steps});

    if (hover > 0) {
        await page.waitForTimeout(hover);
    }

    if (mouseUp) {
        await page.mouse.up();
    }
}

// Chromium needs permission for a page to read the clipboard. Firefox has no
// such permission and refuses to grant it.
export async function grantClipboardPermissions(context) {
    if (context.browser()?.browserType().name() === 'chromium') {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    }
}

export function isMac() {
    // issue https://github.com/microsoft/playwright/issues/12168
    return process.platform === 'darwin';
}

// Firefox on macOS keeps the Mac's keys: Home scrolls the page, and Cmd+Left
// moves the caret to the start of the line
export async function moveToLineStart(page) {
    const firefoxOnMac = isMac() && page.context().browser()?.browserType().name() === 'firefox';
    await page.keyboard.press(firefoxOnMac ? 'Meta+ArrowLeft' : 'Home');
}

// The Firefox project (`pnpm test:acceptance:firefox`) runs every test that
// isn't for Chrome. A test that can't run in Firefox calls skipInFirefox, and
// one that fails there calls fixmeInFirefox, each with the reason, so the run
// stays green and each mark names something to fix.
export function skipInFirefox(reason: string) {
    test.skip(test.info().project.name === 'firefox', reason);
}

export function fixmeInFirefox(reason: string) {
    test.fixme(test.info().project.name === 'firefox', reason);
}

// Why tests fail in Firefox. Each reason fails tests in Firefox at Lexical
// 0.13.1 too, before the upgrade.
export const FIREFOX_FAILURES = {
    codeCardShortcut: 'Playwright’s Firefox leaves a code card made with ``` out of edit mode, so its code editor never opens. Firefox 161 run through the moz-firefox channel opens it.',
    captionFocus: 'In Playwright’s Firefox the caption of a new image card takes focus a moment late, so the first character typed is lost.',
    arrowsLeaveCardEditor: 'In Firefox, ArrowUp and ArrowDown at the edge of a card’s editor or a paragraph don’t move between the card and the text around it.',
    atLink: 'In Firefox, typing @ doesn’t start a link search: AtLinkPlugin reads the editor state on the browser’s input event, and in Firefox Lexical hasn’t read the typed @ into the state by then.',
    mouseDrag: 'In Firefox, the mouse drags these tests make select or drop somewhere other than where Chrome does.',
    fileChooser: 'In Playwright’s Firefox, clicking the image card’s placeholder doesn’t open a file chooser.',
    notInvestigated: 'Fails in Firefox at Lexical 0.13.1 too. The cause hasn’t been investigated.'
};

export function ctrlOrCmd(page) {
    if (!page) {
        return isMac() ? 'Meta' : 'Control';
    }

    const modifier = browserCtrlOrCmdMap.get(page);

    if (!modifier) {
        throw new Error('ctrlOrCmd(page) requires initialize({page}) before use');
    }

    return modifier;
}

// note: we always use lowercase for the cardName but we use start case for the menu item attribute
export async function insertCard(page, {cardName, nth = 0}) {
    let card = startCase(cardName);
    await page.keyboard.type(`/${cardName}`);
    await expect(page.locator(`[data-kg-card-menu-item="${card}" i][data-kg-cardmenu-selected="true"]`)).toBeVisible();
    await page.keyboard.press('Enter');
    // hr is the one case we don't match the card name to the data attribute
    if (card === 'Divider') {
        await expect(page.locator(`[data-kg-card="horizontalrule"]`).nth(nth)).toBeVisible();
        return page.locator(`[data-kg-card="horizontalrule"]`).nth(nth);
    } else {
        await expect(page.locator(`[data-kg-card="${cardName}" i]`).nth(nth)).toBeVisible();
        return page.locator(`[data-kg-card="${cardName}" i]`).nth(nth);
    }
}

export async function createSnippet(page) {
    await page.waitForSelector('[data-testid="create-snippet"]');
    // Small wait for toolbar to stabilize after card state transitions
    // (React re-renders can detach and re-mount toolbar elements)
    await page.waitForTimeout(50);
    await page.getByTestId('create-snippet').click();
    await page.getByTestId('snippet-name').fill('snippet');
    await page.keyboard.press('Enter');
}

export async function getScrollPosition(page) {
    return await page.evaluate(() => {
        return document.querySelector('.h-full.overflow-auto').scrollTop;
    });
}

export async function enterUntilScrolled(page) {
    let scrollPosition = 0;

    while (scrollPosition === 0) {
        await page.keyboard.type('hello\nhello\nhello\nhello\nhello\nhello');
        await page.keyboard.press('Enter');

        // Get scroll position
        scrollPosition = await getScrollPosition(page);
    }
}

export async function expectUnchangedScrollPosition(page, wrapper) {
    const start = await getScrollPosition(page);
    await wrapper();
    const end = await getScrollPosition(page);
    expect(start).toEqual(end);
}

export async function createDataTransfer(page, data = []) {
    const filesData = [];

    data.forEach((file) => {
        const buffer = fs.readFileSync(file.filePath);

        filesData.push({
            buffer: buffer.toJSON().data,
            name: file.fileName,
            type: file.fileType
        });
    });

    return await page.evaluateHandle((dataset = []) => {
        const dt = new DataTransfer();

        dataset.forEach((fileData) => {
            const file = new File([new Uint8Array(fileData.buffer)], fileData.name, {type: fileData.type});
            dt.items.add(file);
        });

        return dt;
    }, filesData);
}

export async function getEditorState(page) {
    return await page.evaluate(() => {
        return window.lexicalEditor.getEditorState().toJSON();
    });
}

/**
 * Select text backwards from current cursor position by the given number of characters.
 * Uses keyboard Shift+ArrowLeft with a short wait to ensure Chrome for Testing
 * registers the selection correctly before subsequent keyboard actions.
 */
export async function selectBackwards(page, charCount) {
    await page.keyboard.down('Shift');
    for (let i = 0; i < charCount; i++) {
        await page.keyboard.press('ArrowLeft');
    }
    await page.keyboard.up('Shift');
    // Wait for selection to be registered in Chrome for Testing before keyboard actions
    await page.waitForTimeout(50);
}

/**
 * Select text forwards from current cursor position by the given number of characters.
 * Uses keyboard Shift+ArrowRight with a short wait to ensure Chrome for Testing
 * registers the selection correctly before subsequent keyboard actions.
 */
export async function selectForward(page, charCount) {
    await page.keyboard.down('Shift');
    for (let i = 0; i < charCount; i++) {
        await page.keyboard.press('ArrowRight');
    }
    await page.keyboard.up('Shift');
    // Wait for selection to be registered in Chrome for Testing before keyboard actions
    await page.waitForTimeout(50);
}
