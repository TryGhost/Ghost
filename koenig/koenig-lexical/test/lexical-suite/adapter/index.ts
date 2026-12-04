// Koenig's stand-in for the Lexical playground's test helpers. Lexical's tests
// import these names from upstream/utils/index.mjs, which re-exports this
// module, so they run against Koenig's demo editor without being edited.
//
// Every name Lexical's helper module exports is exported here, with the same
// signature, so a copied test always loads. Helpers that only drive editor
// content or the keyboard are ported from Lexical's helper module (MIT,
// Meta Platforms). Helpers that drive a playground feature Koenig doesn't have
// throw UnsupportedPlaygroundAction, and the expectations list those tests as
// `harness` or `not-applicable`.
import {E2E_PORT} from '../../test-server.ts';
import {applyExpectedDifference} from './expectations.ts';
import {test as base, expect} from '@playwright/test';
import {assertSelection as koenigAssertSelection, html as koenigHtml, initialize as koenigInitialize, prettifyHTML as koenigPrettifyHTML} from '../../utils/e2e.ts';
import {selectAll} from '../upstream/keyboardShortcuts/index.mjs';
import type {BoundingBox, Locator, Page} from '@playwright/test';

export {expect, E2E_PORT};

export const E2E_BROWSER = process.env.E2E_BROWSER;
export const IS_MAC = process.platform === 'darwin';
export const IS_WINDOWS = process.platform === 'win32';
export const IS_LINUX = !IS_MAC && !IS_WINDOWS;
// Koenig has no collaborative or plain-text mode, and always uses the
// beforeinput event, so Lexical's tests take their single-editor, rich-text,
// modern-events path.
export const IS_COLLAB = false;
export const LEGACY_EVENTS = false;
// Image and embed tests are out of scope; these keep the names defined.
export const SAMPLE_IMAGE_URL = '/src/images/yellow-flower.jpg';
export const SAMPLE_LANDSCAPE_IMAGE_URL = '/src/images/landscape.jpg';
export const LEXICAL_IMAGE_BASE64 = 'data:image/png;base64,';
export const YOUTUBE_SAMPLE_URL = 'https://www.youtube-nocookie.com/embed/jNQXAC9IVRw';

const EDITOR_SELECTOR = '.koenig-lexical div[contenteditable="true"]';

export class UnsupportedPlaygroundAction extends Error {
    constructor(action: string, reason = 'Koenig has no equivalent') {
        super(`No Koenig equivalent for the playground action "${action}": ${reason}`);
        this.name = 'UnsupportedPlaygroundAction';
    }
}

function unsupported(name: string) {
    return async () => {
        throw new UnsupportedPlaygroundAction(name);
    };
}

export const test = base.extend<{
    isCollab: boolean;
    isPlainText: boolean;
    isRichText: boolean;
    isCharLimit: boolean;
    isCharLimitUtf8: boolean;
    isMaxLength: boolean;
    legacyEvents: boolean;
    expectedDifference: void;
}>({
    isCollab: false,
    isPlainText: false,
    isRichText: true,
    isCharLimit: false,
    isCharLimitUtf8: false,
    isMaxLength: false,
    legacyEvents: false,
    // Lexical runs its tests with a Playwright fork that adds
    // keyboard.imeSetComposition for typing through an input method. It sends
    // Chrome's own IME command, which a DevTools session can send too.
    page: async ({page}, run) => {
        const cdp = await page.context().newCDPSession(page);
        Object.assign(page.keyboard, {
            async imeSetComposition(text: string, selectionStart: number, selectionEnd: number, {replacementStart, replacementEnd}: {replacementStart?: number; replacementEnd?: number} = {}) {
                await cdp.send('Input.imeSetComposition', {text, selectionStart, selectionEnd, replacementStart, replacementEnd});
            }
        });
        await run(page);
    },
    // eslint-disable-next-line no-empty-pattern
    expectedDifference: [async ({}, run, testInfo) => {
        await applyExpectedDifference(testInfo);
        await run();
    }, {auto: true}]
});

// Lexical's tests pass playground options such as character limits here.
// Tests that depend on them are out of scope, so the options are ignored.
// The playground focuses its editor on load, and some tests type straight
// away, so the editor is focused here too.
export async function initialize({page}: {page: Page}) {
    await koenigInitialize({page});
    await focusEditor(page);
}

export async function focusEditor(page: Page) {
    await page.focus(EDITOR_SELECTOR);
}

export const html = koenigHtml;

type PrettifyOptions = {ignoreClasses?: boolean; ignoreInlineStyles?: boolean};

// Upstream compares the editor's HTML including the playground theme's class
// names. Koenig uses its own theme, so classes are always ignored, as are the
// attributes Koenig adds for drag and drop and testing. Everything else,
// including inline styles unless the test opts out, is compared.
export function prettifyHTML(string: string, {ignoreInlineStyles = false}: PrettifyOptions = {}) {
    return koenigPrettifyHTML(string.replace(/\n/gm, ''), {
        ignoreClasses: true,
        ignoreInlineStyles,
        ignoreDragDropAttrs: true,
        ignoreDataTestId: true
    });
}

export async function assertHTML(
    page: Page,
    expectedHtml: string,
    _expectedHtmlFrameRight?: string,
    options: PrettifyOptions = {}
) {
    const actualHtml = await page.innerHTML(EDITOR_SELECTOR);
    expect(prettifyHTML(actualHtml, options)).toEqual(prettifyHTML(expectedHtml, options));
}

export const assertSelection = koenigAssertSelection;

export async function getHTML(page: Page, selector = EDITOR_SELECTOR) {
    return page.locator(toKoenigSelector(selector)).first().innerHTML();
}

export async function getEditorElement(page: Page) {
    return page.locator(EDITOR_SELECTOR).first();
}

export async function isMac(page: Page) {
    return page.evaluate(() => /Mac|iPod|iPhone|iPad/.test(window.navigator.platform));
}

export async function supportsBeforeInput(page: Page) {
    return page.evaluate(() => 'InputEvent' in window && 'getTargetRanges' in new window.InputEvent('input'));
}

async function keyDown(page: Page, macKey: string, otherKey: string) {
    await page.keyboard.down(await isMac(page) ? macKey : otherKey);
}

async function keyUp(page: Page, macKey: string, otherKey: string) {
    await page.keyboard.up(await isMac(page) ? macKey : otherKey);
}

export const keyDownCtrlOrMeta = (page: Page) => keyDown(page, 'Meta', 'Control');
export const keyUpCtrlOrMeta = (page: Page) => keyUp(page, 'Meta', 'Control');
export const keyDownCtrlOrAlt = (page: Page) => keyDown(page, 'Alt', 'Control');
export const keyUpCtrlOrAlt = (page: Page) => keyUp(page, 'Alt', 'Control');

async function pressWithCtrlOrMeta(page: Page, key: string) {
    await keyDownCtrlOrMeta(page);
    await page.keyboard.press(key);
    await keyUpCtrlOrMeta(page);
}

export const pressToggleBold = (page: Page) => pressWithCtrlOrMeta(page, 'b');
export const pressToggleItalic = (page: Page) => pressWithCtrlOrMeta(page, 'i');
export const pressToggleUnderline = (page: Page) => pressWithCtrlOrMeta(page, 'u');

export async function sleep(delay: number) {
    await new Promise((resolve) => {
        setTimeout(resolve, delay);
    });
}

export async function sleepInsertImage(count = 1) {
    await sleep(1000 * count);
}

export async function repeat(times: number, callback: () => Promise<void>) {
    for (let i = 0; i < times; i++) {
        await callback();
    }
}

export async function evaluate<T, A>(page: Page, fn: (args: A) => T, args: A) {
    return page.evaluate(fn, args);
}

export async function clearEditor(page: Page) {
    await selectAll(page);
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
}

// Lexical's copy helper dispatches a synthetic copy event and returns what the
// editor put on the clipboard; its paste helper dispatches a synthetic paste
// event, falling back to beforeinput when the editor doesn't handle it.
export async function copyToClipboard(page: Page) {
    return page.evaluate((selector) => {
        const clipboardData: Record<string, string> = {};
        const editor = document.querySelector(selector)!;
        const copyEvent = new ClipboardEvent('copy');
        Object.defineProperty(copyEvent, 'clipboardData', {
            value: {
                setData(type: string, value: string) {
                    clipboardData[type] = value;
                }
            }
        });
        editor.dispatchEvent(copyEvent);
        return clipboardData;
    }, EDITOR_SELECTOR);
}

export async function pasteFromClipboard(page: Page, clipboardData: Record<string, unknown>) {
    const canUseBeforeInput = await supportsBeforeInput(page);
    await page.evaluate(async ({selector, data, beforeInput}) => {
        const files: File[] = [];
        for (const [key, value] of Object.entries(data)) {
            if (key.startsWith('playwright/base64')) {
                delete data[key];
                const [base64, type] = value as [string, string];
                const blob = await (await fetch(base64)).blob();
                files.push(new File([blob], 'file', {type}));
            }
        }
        const eventClipboardData = {
            files,
            getData(type: string) {
                return data[type];
            },
            types: files.length > 0 ? [...Object.keys(data), 'Files'] : Object.keys(data)
        };

        const editor = document.querySelector(selector)!;
        const pasteEvent = new ClipboardEvent('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(pasteEvent, 'clipboardData', {value: eventClipboardData});
        editor.dispatchEvent(pasteEvent);
        if (!pasteEvent.defaultPrevented && beforeInput) {
            const inputEvent = new InputEvent('beforeinput', {bubbles: true, cancelable: true});
            Object.defineProperty(inputEvent, 'inputType', {value: 'insertFromPaste'});
            Object.defineProperty(inputEvent, 'dataTransfer', {value: eventClipboardData});
            editor.dispatchEvent(inputEvent);
        }
    }, {selector: EDITOR_SELECTOR, data: clipboardData, beforeInput: canUseBeforeInput});
}

export async function enableCompositionKeyEvents(page: Page) {
    await page.evaluate(() => {
        window.addEventListener('compositionstart', () => {
            document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', {
                bubbles: true,
                cancelable: true,
                key: 'Unidentified',
                keyCode: 220
            }));
        }, true);
    });
}

export async function dragMouse(
    page: Page,
    fromBoundingBox: BoundingBox,
    toBoundingBox: BoundingBox,
    positionStart = 'middle',
    positionEnd = 'middle',
    mouseUp = true
) {
    const point = (box: BoundingBox, position: string) => {
        if (position === 'middle') {
            return [box.x + box.width / 2, box.y + box.height / 2];
        }
        if (position === 'end') {
            return [box.x + box.width, box.y + box.height];
        }
        return [box.x, box.y];
    };
    await page.mouse.move(...point(fromBoundingBox, positionStart) as [number, number]);
    await page.mouse.down();
    await page.mouse.move(...point(toBoundingBox, positionEnd) as [number, number]);
    if (mouseUp) {
        await page.mouse.up();
    }
}

// Selectors that name the editor itself, or plain content inside it, mean the
// same thing in Koenig. Anything else names playground UI.
const EDITOR_SELECTORS: Record<string, string> = {
    'div[contenteditable="true"]': EDITOR_SELECTOR,
    '.editor-shell': '.koenig-lexical'
};

function toKoenigSelector(selector: string) {
    if (selector.startsWith('.koenig-lexical')) {
        return selector;
    }
    if (EDITOR_SELECTORS[selector]) {
        return EDITOR_SELECTORS[selector];
    }
    if (selector.startsWith('div[contenteditable="true"] ')) {
        return selector.replace('div[contenteditable="true"]', EDITOR_SELECTOR);
    }
    if (/^[a-z0-9]+(:[a-z-]+(\(\d+\))?)?$/.test(selector)) {
        // A bare element selector such as "hr" or "hr:first-of-type".
        return `${EDITOR_SELECTOR} ${selector}`;
    }
    throw new UnsupportedPlaygroundAction(selector, 'playground UI');
}

export async function waitForSelector(page: Page, selector: string, options?: Parameters<Page['waitForSelector']>[1]) {
    await page.waitForSelector(toKoenigSelector(selector), options);
}

export async function locate(page: Page, selector: string): Promise<Locator> {
    return page.locator(toKoenigSelector(selector));
}

export async function selectorBoundingBox(page: Page, selector: string) {
    return page.locator(toKoenigSelector(selector)).boundingBox();
}

export async function mouseMoveToSelector(page: Page, selector: string) {
    const box = await selectorBoundingBox(page, selector);
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

export async function focus(page: Page, selector: string, options?: Parameters<Page['focus']>[1]) {
    await page.focus(toKoenigSelector(selector), options);
}

export async function fill(page: Page, selector: string, value: string) {
    await page.locator(toKoenigSelector(selector)).fill(value);
}

export async function textContent(page: Page, selector: string, options?: Parameters<Page['textContent']>[1]) {
    return page.textContent(toKoenigSelector(selector), options);
}

export async function selectOption(_page: Page, selector: string) {
    throw new UnsupportedPlaygroundAction(selector, 'playground UI');
}

// Lexical's tests change block types through the playground's toolbar. Koenig
// has no block-type toolbar, so each block type maps to the markdown shortcut
// that makes the same change. Shortcuts only work with the caret in an empty
// block, which is where Lexical's tests mostly use them.
const BLOCK_SHORTCUTS: Record<string, string> = {
    h1: '# ',
    h2: '## ',
    h3: '### ',
    'bullet-list': '- ',
    'numbered-list': '1. ',
    quote: '> '
};

async function caretBlockIsEmpty(page: Page) {
    return page.evaluate(() => {
        const selection = window.getSelection();
        if (!selection?.isCollapsed) {
            return false;
        }
        const node = selection.anchorNode;
        const element = node instanceof Element ? node : node?.parentElement;
        const block = element?.matches('[data-lexical-editor]') ? element.children[selection.anchorOffset] : element?.closest('[data-lexical-editor] > *');
        return !!block && !block.textContent;
    });
}

async function setBlockType(page: Page, action: string, blockType: string) {
    const shortcut = BLOCK_SHORTCUTS[blockType];
    if (!shortcut) {
        throw new UnsupportedPlaygroundAction(action, `Koenig has no shortcut for a ${blockType} block`);
    }
    if (!await caretBlockIsEmpty(page)) {
        throw new UnsupportedPlaygroundAction(action, 'markdown shortcuts only change an empty block');
    }
    await page.keyboard.type(shortcut);
}

// Records the selection as character offsets into the editor's text, which
// survive the DOM changes that linking makes.
async function getTextSelection(page: Page) {
    return page.evaluate((selector) => {
        const root = document.querySelector(selector)!;
        const selection = window.getSelection()!;
        const offsetOf = (node: Node, offset: number) => {
            const range = document.createRange();
            range.setStart(root, 0);
            range.setEnd(node, offset);
            return range.toString().length;
        };
        return {
            anchor: offsetOf(selection.anchorNode!, selection.anchorOffset),
            focus: offsetOf(selection.focusNode!, selection.focusOffset)
        };
    }, EDITOR_SELECTOR);
}

async function setTextSelection(page: Page, textSelection: {anchor: number; focus: number}) {
    await page.evaluate(({selector, anchor, focus}) => {
        const root = document.querySelector(selector)!;
        const pointAt = (target: number): [Node, number] => {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let seen = 0;
            let node = walker.nextNode();
            while (node) {
                const length = node.textContent!.length;
                if (seen + length >= target) {
                    return [node, target - seen];
                }
                seen += length;
                node = walker.nextNode();
            }
            return [root, root.childNodes.length];
        };
        (root as HTMLElement).focus();
        window.getSelection()!.setBaseAndExtent(...pointAt(anchor), ...pointAt(focus));
    }, {selector: EDITOR_SELECTOR, ...textSelection});
}

// The playground's link button links the selected text to "https://", or
// unlinks it if it is already a link, and keeps the text selected. Koenig's
// floating toolbar makes the same change through its link input, but leaves
// the caret at the end of the link, so the selection is put back afterwards.
async function toggleLink(page: Page) {
    const {collapsed, inLink} = await page.evaluate(() => {
        const selection = window.getSelection()!;
        const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
        return {collapsed: selection.isCollapsed, inLink: !!anchor?.closest('a')};
    });
    if (collapsed) {
        throw new UnsupportedPlaygroundAction('.link', 'Koenig only links selected text');
    }
    const textSelection = await getTextSelection(page);
    await page.click('[data-kg-floating-toolbar] [data-kg-toolbar-button="link"] button');
    await page.getByTestId('link-input').fill(inLink ? '' : 'https://');
    await page.keyboard.press('Enter');
    await setTextSelection(page, textSelection);
}

export async function click(page: Page, selector: string, options?: Parameters<Page['click']>[1]) {
    if (selector === '.block-controls') {
        // Opens the block-type menu; the next click picks the block type.
        return;
    }
    const blockType = selector.match(/^\.dropdown (?:\.item:has\()?\.icon\.([a-z0-9-]+)\)?$/)?.[1];
    if (blockType) {
        await setBlockType(page, selector, blockType);
        return;
    }
    if (selector === '.link') {
        await toggleLink(page);
        return;
    }
    if (selector === '.link-confirm') {
        // Koenig's link input is confirmed with Enter in toggleLink.
        return;
    }
    if (selector === 'header img') {
        // The playground's logo, clicked to move focus out of the editor.
        await page.mouse.click(1, 1);
        return;
    }
    await page.click(toKoenigSelector(selector), options);
}

export async function clickSelectors(page: Page, selectors: string[]) {
    for (const selector of selectors) {
        await click(page, selector);
    }
}

export async function doubleClick(page: Page, selector: string, options?: Parameters<Page['dblclick']>[1]) {
    await page.dblclick(toKoenigSelector(selector), options);
}

export async function selectFromFormatDropdown(page: Page, selector: string) {
    await setBlockType(page, `format dropdown ${selector}`, selector.replace(/^\./, ''));
}

export async function insertHorizontalRule(page: Page) {
    if (!await caretBlockIsEmpty(page)) {
        throw new UnsupportedPlaygroundAction('insertHorizontalRule', 'Koenig\'s "---" shortcut only works in an empty block');
    }
    await page.keyboard.type('---');
}

export const selectFromAdditionalStylesDropdown = unsupported('selectFromAdditionalStylesDropdown');
export const selectFromAlignDropdown = unsupported('selectFromAlignDropdown');
export const selectFromBackgroundColorPicker = unsupported('selectFromBackgroundColorPicker');
export const selectFromColorPicker = unsupported('selectFromColorPicker');
export const selectFromInsertDropdown = unsupported('selectFromInsertDropdown');
export const selectFromTableDropdown = unsupported('selectFromTableDropdown');
export const setBackgroundColor = unsupported('setBackgroundColor');
export const insertSampleImage = unsupported('insertSampleImage');
export const insertUrlImage = unsupported('insertUrlImage');
export const insertUploadImage = unsupported('insertUploadImage');
export const insertImageCaption = unsupported('insertImageCaption');
export const dragImage = unsupported('dragImage');
export const insertYouTubeEmbed = unsupported('insertYouTubeEmbed');
export const insertCollapsible = unsupported('insertCollapsible');
export const insertTable = unsupported('insertTable');
export const assertTableSelectionCoordinates = unsupported('assertTableSelectionCoordinates');
export const selectCellsFromTableCords = unsupported('selectCellsFromTableCords');
export const insertTableRowAbove = unsupported('insertTableRowAbove');
export const insertTableRowBelow = unsupported('insertTableRowBelow');
export const insertTableColumnBefore = unsupported('insertTableColumnBefore');
export const insertTableColumnAfter = unsupported('insertTableColumnAfter');
export const mergeTableCells = unsupported('mergeTableCells');
export const unmergeTableCell = unsupported('unmergeTableCell');
export const toggleColumnHeader = unsupported('toggleColumnHeader');
export const deleteTableRows = unsupported('deleteTableRows');
export const deleteTableColumns = unsupported('deleteTableColumns');
export const deleteTable = unsupported('deleteTable');
export const dragDraggableMenuTo = unsupported('dragDraggableMenuTo');
