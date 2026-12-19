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
import * as lockfile from 'proper-lockfile';
import os from 'node:os';
import path from 'node:path';
import {E2E_PORT} from '../../test-server.ts';
import {applyExpectedDifference} from './expectations.ts';
import {test as base, expect} from '@playwright/test';
import {assertSelection as koenigAssertSelection, html as koenigHtml, initialize as koenigInitialize, prettifyHTML as koenigPrettifyHTML, waitForSelectionRead} from '../../utils/e2e.ts';
import {selectAll} from '../upstream/keyboardShortcuts/index.mjs';
import type {BoundingBox, CDPSession, Locator, Page} from '@playwright/test';

export {expect, E2E_PORT};

export const E2E_BROWSER = process.env.E2E_BROWSER;
export const IS_MAC = process.platform === 'darwin';
export const IS_WINDOWS = process.platform === 'win32';
export const IS_LINUX = !IS_MAC && !IS_WINDOWS;
// Koenig has no collaborative or plain-text mode, and always uses the
// beforeinput event, so Lexical's tests take their single-editor, rich-text,
// modern-events path.
export const IS_COLLAB = false;
export const IS_COLLAB_V1 = false;
export const IS_COLLAB_V2 = false;
export const IS_COLLAB_Y = false;
// Lexical 0.45 dropped its legacy events mode; older specs still import this.
export const LEGACY_EVENTS = false;
// Koenig has no tables; the playground wraps them in a scrolling element by
// default.
export const IS_TABLE_HORIZONTAL_SCROLL = true;
// Image and embed tests are out of scope; these keep the names defined.
export const SAMPLE_IMAGE_URL = '/src/images/yellow-flower.jpg';
export const SAMPLE_SVG_URL = '/logo.svg';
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

// As upstream, the editor mode is a worker fixture, so a test.skip callback can
// read it before any hook creates a page.
export const test = base.extend<{
    isCharLimit: boolean;
    isCharLimitUtf8: boolean;
    isMaxLength: boolean;
    legacyEvents: boolean;
    hasLinkAttributes: boolean;
    selectionAlwaysOnDisplay: boolean;
    shouldAllowHighlightingWithBrackets: boolean;
    shouldUseLexicalContextMenu: boolean;
    hasNestedTables: boolean;
    hasFitNestedTables: boolean;
    shouldDisableFocusOnClickChecklist: boolean;
    expectedDifference: void;
}, {
    isCollab: 1 | 2 | 'y' | false;
    isPlainText: boolean;
    isRichText: boolean;
}>({
    isCollab: [false, {scope: 'worker'}],
    isPlainText: [false, {scope: 'worker'}],
    isRichText: [true, {scope: 'worker'}],
    isCharLimit: false,
    isCharLimitUtf8: false,
    isMaxLength: false,
    legacyEvents: false,
    hasLinkAttributes: false,
    selectionAlwaysOnDisplay: false,
    shouldAllowHighlightingWithBrackets: false,
    shouldUseLexicalContextMenu: false,
    hasNestedTables: false,
    hasFitNestedTables: false,
    shouldDisableFocusOnClickChecklist: false,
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
// away, so the editor is focused here too. Koenig's link input searches the
// site by default; the playground's is a plain URL input, so search is off.
export async function initialize({page}: {page: Page}) {
    await koenigInitialize({page, uri: '/#/?content=false&searchLinks=false'});
    await focusEditor(page);
}

export async function focusEditor(page: Page) {
    await page.focus(EDITOR_SELECTOR);
}

export const html = koenigHtml;

// Upstream wraps tables in the playground's scrolling elements. Koenig has no
// tables, so this only keeps the expected HTML of table tests well-formed.
export function wrapTableHtml(expected: string, {ignoreClasses = false}: PrettifyOptions = {}) {
    return html`
        ${expected
        .replace(/<table(\s[^>]*)?>/g, (_match, rawAttrs = '') => {
            const attrs = [...rawAttrs.matchAll(/(\w+)=["']([^"']*)["']/g)].map(m => [m[1], m[2]]);
            const dirAttr = attrs.find(([key]) => key === 'dir');
            const outerDivAttrs = [dirAttr]
                .filter(Boolean)
                .map(([key, value]) => `${key}="${value}"`);
            const innerDivAttrs = [!ignoreClasses && ['class', 'PlaygroundEditorTheme__tableScrollableWrapper']]
                .filter(Boolean)
                .map(([key, value]) => `${key}="${value}"`);
            const tableAttrs = attrs.filter(([key]) => key !== 'dir').map(([key, value]) => `${key}="${value}"`);
            return `<div ${outerDivAttrs.join(' ')}><div ${innerDivAttrs.join(' ')}><table ${tableAttrs.join(' ')}>`;
        })
        .replace(/<\/table>/g, '</table></div></div>')}
    `;
}

type DescribedValue<T> = {desc: string; value: T};

// Lexical's tests describe each part of an expected selection in words.
export function createHumanReadableSelection(_overview: string, dto: {
    anchorOffset: DescribedValue<number>;
    anchorPath: DescribedValue<number>[];
    focusOffset: DescribedValue<number>;
    focusPath: DescribedValue<number>[];
}) {
    return {
        anchorOffset: dto.anchorOffset.value,
        anchorPath: dto.anchorPath.map(point => point.value),
        focusOffset: dto.focusOffset.value,
        focusPath: dto.focusPath.map(point => point.value)
    };
}

// Tests that copy or paste through the system clipboard hold this lock, so
// that parallel workers, and other test runs on the machine, don't overwrite
// each other's clipboard. The lock lives in the system temp folder because
// the clipboard is shared by the whole machine. Upstream releases its lock
// before an async callback finishes; this one waits for it.
const CLIPBOARD_LOCK = path.join(os.tmpdir(), 'koenig-lexical-suite-clipboard.lock');

export async function withExclusiveClipboardAccess<T>(f: () => T | Promise<T>): Promise<T> {
    const release = await lockfile.lock(os.tmpdir(), {
        lockfilePath: CLIPBOARD_LOCK,
        retries: {retries: 100, minTimeout: 50, maxTimeout: 500}
    });
    try {
        return await f();
    } finally {
        await release();
    }
}

type PrettifyOptions = {ignoreClasses?: boolean; ignoreInlineStyles?: boolean; ignoreDir?: boolean};

// Upstream compares the editor's HTML including the playground theme's class
// names. Koenig uses its own theme, so classes are always ignored, as are the
// attributes Koenig adds for drag and drop and testing, and, as upstream,
// Lexical's decorator boundary anchors. Everything else, including inline
// styles and `dir` unless the test opts out, is compared.
export function prettifyHTML(string: string, {ignoreInlineStyles = false, ignoreDir = false}: PrettifyOptions = {}) {
    const withoutNewlines = string.replace(/\n/gm, '');
    return koenigPrettifyHTML(ignoreDir ? withoutNewlines.replace(/\sdir="([^"]*)"/g, '') : withoutNewlines, {
        ignoreClasses: true,
        ignoreInlineStyles,
        ignoreDragDropAttrs: true,
        ignoreDataTestId: true,
        ignoreDecoratorBoundaryAnchors: true
    });
}

// Like upstream, retries for up to five seconds while the editor catches up.
export async function assertHTML(
    page: Page,
    expectedHtml: string,
    _expectedHtmlFrameRight?: string,
    options: PrettifyOptions = {},
    actualHtmlModificationsCallback: (actualHtml: string) => string | Promise<string> = actualHtml => actualHtml
) {
    const expected = prettifyHTML(expectedHtml, options);
    await expect(async () => {
        const actualHtml = await page.locator(EDITOR_SELECTOR).first().innerHTML();
        expect(await actualHtmlModificationsCallback(prettifyHTML(actualHtml, options))).toEqual(expected);
    }).toPass({intervals: [100, 250, 500], timeout: 5000});
}

// As upstream: table tests expect the playground's scrolling wrapper. Koenig
// has no tables, so these tests stop at the action that inserts one.
export async function assertTableHTML(
    page: Page,
    expectedHtml: string,
    expectedHtmlFrameRight?: string,
    options: PrettifyOptions = {},
    ...args: [((actualHtml: string) => string | Promise<string>)?]
) {
    await assertHTML(
        page,
        IS_TABLE_HORIZONTAL_SCROLL ? wrapTableHtml(expectedHtml, options) : expectedHtml,
        IS_TABLE_HORIZONTAL_SCROLL && expectedHtmlFrameRight !== undefined ? wrapTableHtml(expectedHtmlFrameRight, options) : expectedHtmlFrameRight,
        options,
        ...args
    );
}

// As upstream, retries the check for up to five seconds.
export async function assertSelection(page: Page, expected: Parameters<typeof koenigAssertSelection>[1]) {
    await expect(async () => {
        await koenigAssertSelection(page, expected);
    }).toPass({intervals: [20, 50, 100], timeout: 5000});
}

// As upstream: waits until both the browser's caret and Lexical's selection are
// collapsed at the offset in the element the selector finds inside the editor.
export async function assertCaret(page: Page, selector: string, offset: number) {
    await expect.poll(() => page.evaluate((target) => {
        const editor = window.lexicalEditor;
        const element = editor.getRootElement().querySelector(target.selector);
        const domSelection = window.getSelection();
        const selection = editor.getEditorState()._selection;
        return {
            domCollapsed: domSelection?.isCollapsed,
            domOffset: domSelection?.anchorOffset,
            domTarget: element !== null && (domSelection?.anchorNode === element || domSelection?.anchorNode === element.firstChild),
            modelCollapsed: selection?.isCollapsed(),
            modelOffset: selection?.anchor?.offset,
            modelTarget: element !== null && selection?.anchor !== undefined && editor.getElementByKey(selection.anchor.key) === element
        };
    }, {selector})).toEqual({
        domCollapsed: true,
        domOffset: offset,
        domTarget: true,
        modelCollapsed: true,
        modelOffset: offset,
        modelTarget: true
    });
}

// The playground runs collaboration tests in a frame. Koenig's demo has no
// collaboration mode, so tests always use the page. Tests also locate
// playground elements through it, so selectors with a Koenig counterpart are
// mapped, as in the other helpers; any other selector is left as it is.
export function getPageOrFrame(page: Page): Page {
    return new Proxy(page, {
        get(target, property) {
            if (property === 'locator') {
                return (selector: string, options?: Parameters<Page['locator']>[1]) => {
                    return target.locator(EDITOR_SELECTORS[selector] ?? UI_SELECTORS[selector] ?? selector, options);
                };
            }
            const value = Reflect.get(target, property, target);
            return typeof value === 'function' ? value.bind(target) : value;
        }
    });
}

export async function getHTML(page: Page, selector = EDITOR_SELECTOR) {
    return page.locator(toKoenigSelector(selector)).first().innerHTML();
}

export function getEditorElement(page: Page) {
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
    await waitForTimerTick(page);
}

// As upstream: on Chrome for macOS Lexical ignores text inserted before a
// zero-delay timer that follows a handled Backspace or select all, so helpers
// that type straight after one wait for a timer task in the page.
export async function waitForTimerTick(page: Page) {
    await page.evaluate(() => new Promise((resolve) => {
        setTimeout(resolve, 0);
    }));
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

// Without clipboard data, the helper pastes the system clipboard with the
// keyboard shortcut. As upstream, the paste goes to the focused editor, or to
// the editor the selector finds if none is focused.
export async function pasteFromClipboard(page: Page, clipboardData?: Record<string, unknown>, editorSelector = EDITOR_SELECTOR) {
    if (clipboardData === undefined) {
        await pressWithCtrlOrMeta(page, 'v');
        return;
    }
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

        const editor = document.activeElement instanceof HTMLElement && document.activeElement.isContentEditable
            ? document.activeElement
            : document.querySelector(selector)!;
        const pasteEvent = new ClipboardEvent('paste', {bubbles: true, cancelable: true});
        Object.defineProperty(pasteEvent, 'clipboardData', {value: eventClipboardData});
        editor.dispatchEvent(pasteEvent);
        if (!pasteEvent.defaultPrevented && beforeInput) {
            const inputEvent = new InputEvent('beforeinput', {bubbles: true, cancelable: true});
            Object.defineProperty(inputEvent, 'inputType', {value: 'insertFromPaste'});
            Object.defineProperty(inputEvent, 'dataTransfer', {value: eventClipboardData});
            editor.dispatchEvent(inputEvent);
        }
    }, {selector: editorSelector, data: clipboardData, beforeInput: canUseBeforeInput});
}

// Upstream drives the history extension's clock to start a new undo group.
// Koenig's HistoryPlugin keeps its clock to itself, so this waits out its
// merge window (1000 ms), as upstream's tests did before 0.49.
export async function advanceHistoryClock(_page: Page, overheadMs = 50) {
    await sleep(1000 + overheadMs);
}

// Koenig's demo has no collaboration mode.
export async function freezeCollabUndoGrouping() {}
export const waitForCollabFrame = unsupported('waitForCollabFrame');
export const reloadCollabFrame = unsupported('reloadCollabFrame');

// Koenig has no mentions menu.
export const waitForTypeaheadMenuOption = unsupported('waitForTypeaheadMenuOption');

// As upstream: plays an input method composition through Chrome's DevTools
// protocol, ending with the committed text.
export async function imeCompose(client: CDPSession, steps: string[], commitText?: string) {
    const finalText = commitText ?? steps[steps.length - 1];
    for (const text of steps) {
        await client.send('Input.imeSetComposition', {
            selectionEnd: text.length,
            selectionStart: text.length,
            text
        });
    }
    await client.send('Input.insertText', {text: finalText});
}

export const HIRAGANA_SUSHI = {
    commitText: 'すし',
    steps: ['ｓ', 'す', 'すｓ', 'すｓｈ', 'すし']
};

export const HIRAGANA_MOJIA = {
    commitText: 'もじあ',
    steps: ['m', 'も', 'もj', 'もじ', 'もじあ']
};

export async function typeSushiMojia(client: CDPSession) {
    await imeCompose(client, HIRAGANA_SUSHI.steps, HIRAGANA_SUSHI.commitText);
    await client.send('Input.insertText', {text: ' '});
    await imeCompose(client, HIRAGANA_MOJIA.steps, HIRAGANA_MOJIA.commitText);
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
    {positionStart = 'middle', positionEnd = 'middle', offsetEnd = {x: 0, y: 0}, mouseDown = true, mouseUp = true} = {}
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
    const [fromX, fromY] = point(fromBoundingBox, positionStart);
    const [endX, endY] = point(toBoundingBox, positionEnd);
    const [toX, toY] = [endX + (offsetEnd.x ?? 0), endY + (offsetEnd.y ?? 0)];
    await page.mouse.move(fromX, fromY);
    if (mouseDown) {
        await page.mouse.down();
    }
    await page.mouse.move(toX, toY);
    if (mouseUp) {
        await page.mouse.up();
    }
}

// Selectors that name the editor itself, or plain content inside it, mean the
// same thing in Koenig. Anything else names playground UI.
const EDITOR_SELECTORS: Record<string, string> = {
    'div[contenteditable="true"]': EDITOR_SELECTOR,
    '.ContentEditable__root': EDITOR_SELECTOR,
    '.editor-shell': '.koenig-lexical'
};

// Playground UI with a Koenig counterpart. Lexical renders an editor's
// placeholder straight after the element that holds the content-editable.
const UI_SELECTORS: Record<string, string> = {
    '.ContentEditable__placeholder': '.koenig-lexical > [data-kg="editor"] + div',
    '.link-input': '[data-testid="link-input"]'
};

function toKoenigSelector(selector: string) {
    if (selector.startsWith('.koenig-lexical')) {
        return selector;
    }
    if (EDITOR_SELECTORS[selector]) {
        return EDITOR_SELECTORS[selector];
    }
    if (UI_SELECTORS[selector]) {
        return UI_SELECTORS[selector];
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

export function locate(page: Page, selector: string): Locator {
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

// Lexical's tests change block types through the playground's block-type
// menu. Koenig has no such menu, but its keyboard shortcuts run the same
// Lexical commands on the selected blocks: Ctrl+Alt+1 to 6 set a heading,
// Ctrl+L and Ctrl+Alt+L insert a bulleted or numbered list, and Ctrl+Q turns a
// paragraph into a quote. In a list, both list shortcuts turn the list back
// into paragraphs, so a Koenig user switches a list's type with two presses.
const HEADING = /^h([1-6])$/;
const LIST_TAGS: Record<string, string> = {'bullet-list': 'ul', 'numbered-list': 'ol'};
const LIST_SHORTCUTS: Record<string, string> = {'bullet-list': 'Control+KeyL', 'numbered-list': 'Control+Alt+KeyL'};

// The tag of the top-level block that holds the selection's anchor, which is
// the block Koenig's shortcuts look at.
async function anchorBlockTag(page: Page) {
    return page.evaluate(() => {
        const selection = window.getSelection();
        const node = selection?.anchorNode;
        const element = node instanceof Element ? node : node?.parentElement;
        const block = element?.matches('[data-lexical-editor]') ? element.children[selection!.anchorOffset] : element?.closest('[data-lexical-editor] > *');
        return block?.tagName.toLowerCase() ?? null;
    });
}

// Stands in for a click on a playground menu. Lexical reads a caret move on
// the browser's selectionchange event, which a click comes well after, so the
// adapter lets that event run first. A click also ignores held keys, and
// moveToParagraphEnd on macOS presses Alt but releases Meta, leaving Alt held,
// so the adapter releases modifiers too.
async function pressShortcut(page: Page, shortcut: string) {
    await waitForSelectionRead(page);
    for (const modifier of ['Alt', 'Control', 'Meta', 'Shift']) {
        await page.keyboard.up(modifier);
    }
    await page.keyboard.press(shortcut);
}

async function setBlockType(page: Page, action: string, blockType: string) {
    const current = await anchorBlockTag(page);
    const inList = current === 'ul' || current === 'ol';
    const heading = blockType.match(HEADING);
    if (heading) {
        await pressShortcut(page, `Control+Alt+Digit${heading[1]}`);
    } else if (LIST_TAGS[blockType]) {
        if (inList) {
            await pressShortcut(page, 'Control+KeyL');
        }
        // The playground's menu removes a list when it already has the chosen type.
        if (current !== LIST_TAGS[blockType]) {
            await pressShortcut(page, LIST_SHORTCUTS[blockType]);
        }
    } else if (blockType === 'paragraph' && inList) {
        await pressShortcut(page, 'Control+KeyL');
    } else if (blockType === 'paragraph' && current === 'p') {
        return;
    } else if (blockType === 'quote' && current === 'p') {
        await pressShortcut(page, 'Control+KeyQ');
    } else {
        throw new UnsupportedPlaygroundAction(action, `Koenig has no shortcut that turns a ${current} block into a ${blockType} block`);
    }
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

// Waits for Lexical to read the new selection, which it does on the browser's
// selectionchange event, before the test's next step.
async function setTextSelection(page: Page, textSelection: {anchor: number; focus: number}) {
    await page.evaluate(async ({selector, anchor, focus}) => {
        const root = document.querySelector(selector)!;
        // A point between two text nodes goes into the text the selection
        // covers: the start of a selection into the next node, its end into
        // the one before, so a selection of a whole link stays in the link.
        const pointAt = (target: number, isStart: boolean): [Node, number] => {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            const texts: Node[] = [];
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                texts.push(node);
            }
            let seen = 0;
            for (const [index, node] of texts.entries()) {
                const end = seen + node.textContent!.length;
                const isLast = index === texts.length - 1;
                if (target < end || (target === end && (!isStart || isLast))) {
                    return [node, target - seen];
                }
                seen = end;
            }
            return [root, root.childNodes.length];
        };
        const selectionRead = new Promise((resolve) => {
            document.addEventListener('selectionchange', () => requestAnimationFrame(resolve), {once: true});
            setTimeout(resolve, 100);
        });
        (root as HTMLElement).focus();
        window.getSelection()!.setBaseAndExtent(...pointAt(anchor, anchor <= focus), ...pointAt(focus, focus < anchor));
        await selectionRead;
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

// The playground's edit button opens its link input holding the selected
// link's URL; the test then types into the input and presses Enter. A Koenig
// user opens the link input for selected text with Ctrl or Cmd+K, or, with
// only a caret in the link, with the Edit button that shows when hovering the
// link. The adapter fills the input with the link's URL, as the playground
// does, so the test's typing adds to it.
async function editLink(page: Page) {
    const link = await page.evaluate((selector) => {
        const selection = window.getSelection()!;
        const range = selection.getRangeAt(0);
        const a = [...document.querySelectorAll(`${selector} a`)].find(element => range.intersectsNode(element));
        if (!a) {
            return null;
        }
        const {x, y, width, height} = a.getBoundingClientRect();
        return {collapsed: selection.isCollapsed, href: a.getAttribute('href') ?? '', x: x + width / 2, y: y + height / 2};
    }, EDITOR_SELECTOR);
    if (!link) {
        throw new UnsupportedPlaygroundAction('.link-edit', 'the selection is not in a link');
    }
    if (link.collapsed) {
        // Koenig's hover toolbar reacts to the pointer moving over the link.
        await page.mouse.move(link.x - 10, link.y - 20);
        await page.mouse.move(link.x, link.y, {steps: 5});
        await page.getByTestId('edit-url').click();
    } else {
        await pressShortcut(page, 'ControlOrMeta+KeyK');
        await page.getByTestId('link-input').fill(link.href);
    }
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
    if (selector === '.link-edit') {
        await editLink(page);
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

// The playground toolbar's link button does what its block-format menu's
// link item does.
export async function pressInsertLinkButton(page: Page) {
    await toggleLink(page);
}

export async function selectFromFormatDropdown(page: Page, selector: string) {
    await setBlockType(page, `format dropdown ${selector}`, selector.replace(/^\./, ''));
}

// The playground's insert menu puts a divider after the caret's block. Koenig
// makes a divider when "---" is typed into an empty paragraph, so with the
// caret at the end of a block the adapter presses Enter first, as a Koenig
// user would.
export async function insertHorizontalRule(page: Page) {
    const caret = await page.evaluate(() => {
        const selection = window.getSelection();
        if (!selection?.isCollapsed || !selection.anchorNode) {
            return 'other';
        }
        const node = selection.anchorNode;
        const element = node instanceof Element ? node : node.parentElement;
        const block = element?.matches('[data-lexical-editor]') ? element.children[selection.anchorOffset] : element?.closest('[data-lexical-editor] > p');
        if (!block) {
            return 'other';
        }
        if (!block.textContent) {
            return 'empty';
        }
        const rest = document.createRange();
        rest.setStart(node, selection.anchorOffset);
        rest.setEnd(block, block.childNodes.length);
        return rest.toString() ? 'other' : 'end';
    });
    if (caret === 'other') {
        throw new UnsupportedPlaygroundAction('insertHorizontalRule', 'Koenig\'s "---" shortcut needs the caret in an empty paragraph or at the end of one');
    }
    if (caret === 'end') {
        await page.keyboard.press('Enter');
    }
    await page.keyboard.type('---');
}

// Lexical's own insertHorizontalRule picks the divider from the insert menu.
// Koenig has no insert menu for any of the playground's other items.
export async function selectFromInsertDropdown(page: Page, selector: string) {
    if (selector === '.horizontal-rule') {
        await insertHorizontalRule(page);
        return;
    }
    throw new UnsupportedPlaygroundAction(`selectFromInsertDropdown ${selector}`);
}

export const selectFromAdditionalStylesDropdown = unsupported('selectFromAdditionalStylesDropdown');
export const selectFromAlignDropdown = unsupported('selectFromAlignDropdown');
export const selectFromBackgroundColorPicker = unsupported('selectFromBackgroundColorPicker');
export const selectFromColorPicker = unsupported('selectFromColorPicker');
export const selectFromTableDropdown = unsupported('selectFromTableDropdown');
export const setBackgroundColor = unsupported('setBackgroundColor');
export const insertSampleImage = unsupported('insertSampleImage');
export const insertUrlImage = unsupported('insertUrlImage');
export const insertUploadImage = unsupported('insertUploadImage');
export const insertImageCaption = unsupported('insertImageCaption');
export const dragImage = unsupported('dragImage');
export const insertYouTubeEmbed = unsupported('insertYouTubeEmbed');

// As upstream, though Koenig's demo never loads the playground's YouTube embed.
export async function stubYouTubePlayer(page: Page) {
    await page.route('https://www.youtube-nocookie.com/embed/**', route => route.fulfill({
        body: '<!doctype html><title>YouTube embed fixture</title>',
        contentType: 'text/html'
    }));
}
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
export const clickTableCellActiveButton = unsupported('clickTableCellActiveButton');
export const toggleRowHeader = unsupported('toggleRowHeader');
export const selectCellFromTableCoord = unsupported('selectCellFromTableCoord');
export const insertDateTime = unsupported('insertDateTime');
export const resizeTableCell = unsupported('resizeTableCell');

// As upstream's utils/dateTime.mjs: the value an all-day date pill stores for
// the local calendar date of `date`.
export function getLocalDateValue(date: Date) {
    return [
        String(date.getFullYear()).padStart(4, '0'),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
}

// As upstream. Koenig has no date pill, so the tests that expect one stop at
// insertDateTime.
export function getExpectedDateTimeHtml({selected = false, formats = [] as string[]} = {}) {
    const now = new Date();
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const formatToClassname: Record<string, string> = {
        bold: 'bold',
        highlight: 'highlight',
        italic: 'italic',
        strikethrough: 'strikethrough',
        underline: 'underline'
    };
    return html`
        <span
            contenteditable="false"
            style="display: inline-block;"
            data-lexical-datetime="${getLocalDateValue(date)}"
            data-lexical-decorator="true">
            <div
                class="dateTimePill ${selected ? 'selected' : ''} ${formats.map(format => formatToClassname[format] || '').join(' ')}">
                ${date.toDateString()}
            </div>
        </span>
    `;
}
