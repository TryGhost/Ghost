import type {LexicalNode} from 'lexical';

const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

const ALLOWED_HEADING_TAGS = new Set([
    'A',
    'B',
    'BR',
    'CODE',
    'DEL',
    'EM',
    'I',
    'MARK',
    'S',
    'SPAN',
    'STRONG',
    'SUB',
    'SUP',
    'U'
]);

const ALLOWED_CONTENT_TAGS = new Set([
    ...ALLOWED_HEADING_TAGS,
    'BLOCKQUOTE',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'HR',
    'LI',
    'OL',
    'P',
    'PRE',
    'UL'
]);

const DROP_WITH_CONTENT_TAGS = new Set([
    'APPLET',
    'BASE',
    'BUTTON',
    'EMBED',
    'FORM',
    'FRAME',
    'FRAMESET',
    'HEAD',
    'IFRAME',
    'INPUT',
    'LINK',
    'MATH',
    'META',
    'NOEMBED',
    'NOFRAMES',
    'NOSCRIPT',
    'OBJECT',
    'PARAM',
    'PLAINTEXT',
    'SCRIPT',
    'SELECT',
    'STYLE',
    'SVG',
    'TEMPLATE',
    'TEXTAREA',
    'TITLE',
    'XMP'
]);

const ALLOWED_URL_SCHEMES = new Set(['http', 'https', 'mailto', 'tel']);
const ALLOWED_DIR_VALUES = new Set(['ltr', 'rtl', 'auto']);
const ALLOWED_LINK_TARGETS = new Set(['_blank', '_self']);

function stripControlAndWhitespace(value: string): string {
    let result = '';
    for (let i = 0; i < value.length; i += 1) {
        const code = value.charCodeAt(i);
        if (code > 0x20 && code !== 0x7f) {
            result += value[i];
        }
    }
    return result;
}

function isSafeUrl(rawUrl: string): boolean {
    const normalized = stripControlAndWhitespace(rawUrl);
    if (!normalized) {
        return false;
    }

    if (/^[\\/]{2}/.test(normalized)) {
        return false;
    }

    const colonIndex = normalized.indexOf(':');
    if (colonIndex === -1) {
        return true;
    }

    const firstDelimiterIndex = normalized.search(/[/?#]/);
    if (firstDelimiterIndex !== -1 && firstDelimiterIndex < colonIndex) {
        return true;
    }

    const scheme = normalized.slice(0, colonIndex).toLowerCase();
    return ALLOWED_URL_SCHEMES.has(scheme);
}

function sanitizeAttributes(element: Element, tagName: string): void {
    for (const attr of Array.from(element.attributes)) {
        const attrName = attr.name.toLowerCase();
        const attrValue = attr.value;

        if (attrName === 'dir' && ALLOWED_DIR_VALUES.has(attrValue.trim().toLowerCase())) {
            continue;
        }

        if (tagName === 'A') {
            if (attrName === 'href' && isSafeUrl(attrValue)) {
                continue;
            }
            if (attrName === 'title' || attrName === 'rel') {
                continue;
            }
            if (attrName === 'target' && ALLOWED_LINK_TARGETS.has(attrValue.trim().toLowerCase())) {
                continue;
            }
        }

        if (tagName === 'OL' && attrName === 'start' && /^-?\d+$/.test(attrValue.trim())) {
            continue;
        }

        if (tagName === 'LI' && attrName === 'value' && /^-?\d+$/.test(attrValue.trim())) {
            continue;
        }

        element.removeAttribute(attr.name);
    }
}

function sanitizeChildren(parent: Node, allowedTags: ReadonlySet<string>): void {
    for (const child of Array.from(parent.childNodes)) {
        if (child.nodeType === 3) {
            continue;
        }

        if (child.nodeType !== 1) {
            parent.removeChild(child);
            continue;
        }

        const element = child as Element;
        const tagName = element.tagName.toUpperCase();

        if ((element.namespaceURI && element.namespaceURI !== XHTML_NAMESPACE) || DROP_WITH_CONTENT_TAGS.has(tagName)) {
            parent.removeChild(element);
            continue;
        }

        if (!allowedTags.has(tagName)) {
            sanitizeChildren(element, allowedTags);
            while (element.firstChild) {
                parent.insertBefore(element.firstChild, element);
            }
            parent.removeChild(element);
            continue;
        }

        sanitizeAttributes(element, tagName);
        sanitizeChildren(element, allowedTags);
    }
}

function sanitizeToggleHtml(node: Element | null, allowedTags: ReadonlySet<string>): string {
    if (!node) {
        return '';
    }

    const wrapperTag = node.tagName.toUpperCase();
    if ((node.namespaceURI && node.namespaceURI !== XHTML_NAMESPACE) || DROP_WITH_CONTENT_TAGS.has(wrapperTag)) {
        return '';
    }

    const container = node.ownerDocument.createElement('div');
    for (const child of Array.from(node.childNodes)) {
        container.appendChild(child.cloneNode(true));
    }

    sanitizeChildren(container, allowedTags);
    return container.innerHTML.trim();
}

export function parseToggleNode(ToggleNode: new (data: Record<string, unknown>) => LexicalNode) {
    return {
        div: (nodeElem: HTMLElement) => {
            const isKgToggleCard = nodeElem.classList?.contains('kg-toggle-card');
            if (nodeElem.tagName === 'DIV' && isKgToggleCard) {
                return {
                    conversion(domNode: HTMLElement) {
                        const headingNode = domNode.querySelector('.kg-toggle-heading-text');
                        const heading = sanitizeToggleHtml(headingNode, ALLOWED_HEADING_TAGS);

                        const contentNode = domNode.querySelector('.kg-toggle-content');
                        const content = sanitizeToggleHtml(contentNode, ALLOWED_CONTENT_TAGS);

                        const payload: Record<string, unknown> = {
                            heading,
                            content
                        };

                        const node = new ToggleNode(payload);
                        return {node};
                    },
                    priority: 1 as const
                };
            }
            return null;
        }
    };
}
