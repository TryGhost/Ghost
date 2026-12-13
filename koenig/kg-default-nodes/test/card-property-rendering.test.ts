import assert from 'node:assert/strict';
import * as kgDefaultNodes from '../src/index.js';
import {callRenderer, dom, visibility} from './test-utils/index.js';

// Classify card fields by how they are rendered. Variants select layouts and optional
// content so that each visible text and URL field appears in at least one render.

type LeafType = 'text' | 'url' | 'html' | 'colour' | 'number' | 'enum' | 'boolean';

type LeafDeclaration = {
    type: LeafType;
    // Other values that select a different layout or set of attributes
    values?: unknown[];
    // Properties covered by a dedicated variant
    skip?: string;
    // Why the example value never appears in the output (e.g. only used in a condition)
    notRendered?: string;
};

type JsonDeclaration = {
    type: 'json';
    // Why the structure isn't recursed into
    skip?: string;
    // Fields of an object, or of the first item of an array of objects. A nested structure is
    // only declared, with why it's skipped.
    fields?: Record<string, LeafType | LeafDeclaration | (JsonDeclaration & {skip: string})>;
    // An array of scalars
    items?: LeafType;
};

type PropertyDeclaration = LeafType | LeafDeclaration | JsonDeclaration;

type NodeDeclaration = {
    // Example card data for each layout
    variants: Record<string, unknown>[];
    // Some card text is only included in one output (e.g. the web signup form).
    textAndUrlTargets?: readonly ('web' | 'email')[];
    // Render options to try besides the defaults
    options?: Record<string, unknown>[];
    properties: Record<string, PropertyDeclaration>;
};

const enumOf = (...values: string[]): LeafDeclaration => ({type: 'enum', values});
const colourOf = (...values: string[]): LeafDeclaration => ({type: 'colour', values});

const ALIGNMENTS = enumOf('left', 'center');
const NAMED_COLOURS = ['grey', 'white', 'blue', 'green', 'yellow', 'red', 'pink', 'purple', 'accent', 'none'];
const CARD_WIDTHS = enumOf('regular', 'wide', 'full');
const LAYOUTS = enumOf('regular', 'wide', 'full', 'split');
const BACKGROUND_SIZES = enumOf('cover', 'contain');

const visibilityDeclaration: JsonDeclaration = {
    type: 'json',
    skip: 'covered by the visibility tests'
};

const NODES: Record<string, NodeDeclaration> = {
    audio: {
        variants: [{
            src: '/content/media/audio.mp3',
            title: 'Audio title',
            duration: 60,
            mimeType: 'audio/mp3',
            thumbnailSrc: '/content/images/audio.jpg',
            visibility: visibility.buildDefaultVisibility()
        }],
        // without a post URL, the email links to the file itself
        options: [{postUrl: undefined}],
        properties: {
            duration: 'number',
            mimeType: {type: 'text', notRendered: 'only used by the editor'},
            src: 'url',
            title: 'text',
            thumbnailSrc: 'url',
            visibility: visibilityDeclaration
        }
    },
    bookmark: {
        variants: [{
            url: 'https://example.org/bookmark',
            icon: 'https://example.org/favicon.ico',
            title: 'Bookmark title',
            description: 'Bookmark description',
            author: 'Author',
            publisher: 'Publisher',
            thumbnail: 'https://example.org/thumbnail.jpg',
            caption: 'Caption',
            visibility: visibility.buildDefaultVisibility()
        }],
        properties: {
            title: 'text',
            description: 'text',
            url: 'url',
            caption: 'html',
            author: 'text',
            publisher: 'text',
            icon: 'url',
            thumbnail: 'url',
            visibility: visibilityDeclaration
        }
    },
    button: {
        variants: [{buttonText: 'Click me', buttonUrl: 'https://example.org/button', alignment: 'center', visibility: visibility.buildDefaultVisibility()}],
        properties: {
            buttonText: 'text',
            alignment: ALIGNMENTS,
            buttonUrl: 'url',
            visibility: visibilityDeclaration
        }
    },
    'call-to-action': {
        variants: ['minimal', 'immersive'].map(layout => ({
            layout,
            alignment: 'left',
            textValue: '<p>Text</p>',
            showButton: true,
            showDividers: true,
            buttonText: 'Click me',
            buttonUrl: 'https://example.org/cta',
            buttonColor: '#000000',
            buttonTextColor: '#ffffff',
            hasSponsorLabel: true,
            sponsorLabel: '<p>Sponsored</p>',
            backgroundColor: 'grey',
            linkColor: 'text',
            imageUrl: 'https://example.org/cta.jpg',
            imageWidth: 600,
            imageHeight: 400,
            visibility: visibility.buildDefaultVisibility()
        })),
        properties: {
            layout: enumOf('minimal', 'immersive'),
            alignment: ALIGNMENTS,
            textValue: 'html',
            showButton: 'boolean',
            showDividers: 'boolean',
            buttonText: 'text',
            buttonUrl: 'url',
            buttonColor: colourOf('accent', '#ffffff'),
            buttonTextColor: colourOf('#000000'),
            hasSponsorLabel: 'boolean',
            sponsorLabel: 'html',
            backgroundColor: colourOf(...NAMED_COLOURS),
            linkColor: enumOf('text', 'accent'),
            imageUrl: 'url',
            imageWidth: 'number',
            imageHeight: 'number',
            visibility: visibilityDeclaration
        }
    },
    callout: {
        variants: [{calloutText: '<p>Callout</p>', calloutEmoji: '💡', backgroundColor: 'blue', visibility: visibility.buildDefaultVisibility()}],
        properties: {
            calloutText: 'html',
            calloutEmoji: 'text',
            backgroundColor: colourOf(...NAMED_COLOURS),
            visibility: visibilityDeclaration
        }
    },
    codeblock: {
        variants: [{code: 'const a = 1;', language: 'javascript', caption: 'Caption'}],
        properties: {
            code: 'text',
            language: 'text',
            caption: 'html'
        }
    },
    email: {
        variants: [{html: '<p>Email only</p>'}],
        properties: {
            html: 'html'
        }
    },
    'email-cta': {
        textAndUrlTargets: ['email'],
        variants: [{
            alignment: 'left',
            buttonText: 'Click me',
            buttonUrl: 'https://example.org/email-cta',
            html: '<p>Email CTA</p>',
            segment: 'status:free',
            showButton: true,
            showDividers: true
        }],
        properties: {
            alignment: ALIGNMENTS,
            buttonText: 'text',
            buttonUrl: 'url',
            html: 'html',
            segment: enumOf('status:free', 'status:-free'),
            showButton: 'boolean',
            showDividers: 'boolean'
        }
    },
    embed: {
        textAndUrlTargets: ['email'],
        variants: ['video', 'rich'].map(embedType => ({
            url: 'https://example.org/embed',
            embedType,
            html: '<iframe src="https://example.org/embed"></iframe>',
            metadata: {
                thumbnail_url: 'https://example.org/embed.jpg',
                thumbnail_width: 480,
                thumbnail_height: 360
            },
            caption: 'Caption'
        })),
        properties: {
            url: 'url',
            embedType: enumOf('video', 'rich', 'photo', 'link', 'twitter'),
            html: 'html',
            metadata: {
                type: 'json',
                fields: {
                    thumbnail_url: 'url',
                    thumbnail_width: 'number',
                    thumbnail_height: 'number',
                    tweet_data: {
                        type: 'json',
                        skip: 'nested deeper than declarations go; the embed renderer\'s own tests cover it'
                    }
                }
            },
            caption: 'html'
        }
    },
    file: {
        variants: [{
            src: '/content/files/file.pdf',
            fileTitle: 'File title',
            fileCaption: 'File caption',
            fileName: 'file.pdf',
            fileSize: 123456,
            visibility: visibility.buildDefaultVisibility()
        }],
        options: [{postUrl: undefined}],
        properties: {
            src: 'url',
            fileTitle: 'text',
            fileCaption: 'text',
            fileName: 'text',
            fileSize: 'number',
            visibility: visibilityDeclaration
        }
    },
    gallery: {
        variants: [{
            images: [
                {row: 0, fileName: 'one.jpg', src: '/content/images/one.jpg', width: 3200, height: 1600, alt: 'Alt', title: 'Title', caption: 'Caption', href: 'https://example.org/one'},
                {row: 0, fileName: 'two.jpg', src: '/content/images/two.jpg', width: 3200, height: 1600}
            ],
            caption: 'Caption',
            visibility: visibility.buildDefaultVisibility()
        }],
        properties: {
            images: {
                type: 'json',
                fields: {
                    row: 'number',
                    fileName: {type: 'text', notRendered: 'only used by the editor'},
                    src: 'url',
                    width: 'number',
                    height: 'number',
                    alt: 'text',
                    title: 'text',
                    caption: 'html',
                    href: 'url'
                }
            },
            caption: 'html',
            visibility: visibilityDeclaration
        }
    },
    header: {
        variants: [
            {
                version: 1,
                size: 'small',
                style: 'image',
                buttonEnabled: true,
                buttonUrl: 'https://example.org/header',
                buttonText: 'Click me',
                header: 'Header',
                subheader: 'Subheader',
                backgroundImageSrc: 'https://example.org/header.jpg',
                visibility: visibility.buildDefaultVisibility()
            },
            ...['full', 'split'].map(layout => ({
                version: 2,
                size: 'small',
                style: 'image',
                buttonEnabled: true,
                buttonUrl: 'https://example.org/header',
                buttonText: 'Click me',
                header: 'Header',
                subheader: 'Subheader',
                backgroundImageSrc: 'https://example.org/header.jpg',
                accentColor: '#FF1A75',
                alignment: 'center',
                backgroundColor: '#000000',
                backgroundImageWidth: 1200,
                backgroundImageHeight: 800,
                backgroundSize: 'cover',
                textColor: '#FFFFFF',
                buttonColor: '#ffffff',
                buttonTextColor: '#000000',
                layout,
                swapped: false,
                visibility: visibility.buildDefaultVisibility()
            }))
        ],
        properties: {
            size: enumOf('small', 'medium', 'large'),
            style: enumOf('dark', 'light', 'accent', 'image'),
            buttonEnabled: 'boolean',
            buttonUrl: 'url',
            buttonText: 'text',
            header: 'html',
            subheader: 'html',
            backgroundImageSrc: 'url',
            version: {type: 'enum', skip: 'selects the renderer; each version is rendered as its own variant'},
            accentColor: 'colour',
            alignment: ALIGNMENTS,
            backgroundColor: colourOf('accent', '#ffffff'),
            backgroundImageWidth: 'number',
            backgroundImageHeight: 'number',
            backgroundSize: BACKGROUND_SIZES,
            textColor: 'colour',
            buttonColor: colourOf('accent'),
            buttonTextColor: 'colour',
            layout: LAYOUTS,
            swapped: 'boolean',
            visibility: visibilityDeclaration
        }
    },
    horizontalrule: {
        variants: [{}],
        properties: {}
    },
    html: {
        variants: [{html: '<p>HTML</p>', visibility: visibility.buildDefaultVisibility()}],
        properties: {
            html: 'html',
            visibility: visibilityDeclaration
        }
    },
    image: {
        variants: ['', 'https://example.org/link'].map(href => ({
            src: 'https://example.org/image.jpg',
            caption: 'Caption',
            title: 'Title',
            alt: 'Alt',
            cardWidth: 'wide',
            width: 3840,
            height: 2160,
            href,
            visibility: visibility.buildDefaultVisibility()
        })),
        properties: {
            src: 'url',
            caption: 'html',
            title: 'text',
            alt: 'text',
            cardWidth: CARD_WIDTHS,
            width: 'number',
            height: 'number',
            href: 'url',
            visibility: visibilityDeclaration
        }
    },
    markdown: {
        variants: [{markdown: '# Markdown'}],
        properties: {
            markdown: 'html'
        }
    },
    paywall: {
        variants: [{}],
        properties: {}
    },
    product: {
        variants: [{
            productImageSrc: 'https://example.org/product.jpg',
            productImageWidth: 200,
            productImageHeight: 100,
            productImageAlt: 'Alt',
            productTitle: 'Title',
            productDescription: 'Description',
            productRatingEnabled: true,
            productStarRating: 3,
            productButtonEnabled: true,
            productButton: 'Click me',
            productUrl: 'https://example.org/product',
            visibility: visibility.buildDefaultVisibility()
        }],
        properties: {
            productImageSrc: 'url',
            productImageWidth: 'number',
            productImageHeight: 'number',
            productImageAlt: 'text',
            productTitle: 'html',
            productDescription: 'html',
            productRatingEnabled: 'boolean',
            productStarRating: 'number',
            productButtonEnabled: 'boolean',
            productButton: 'text',
            productUrl: 'url',
            visibility: visibilityDeclaration
        }
    },
    signup: {
        textAndUrlTargets: ['web'],
        variants: ['regular', 'split'].map(layout => ({
            alignment: 'center',
            backgroundColor: '#F0F0F0',
            backgroundImageSrc: 'https://example.org/signup.jpg',
            backgroundSize: 'cover',
            textColor: '#000000',
            buttonColor: '#000000',
            buttonTextColor: '#ffffff',
            buttonText: 'Subscribe',
            disclaimer: 'Disclaimer',
            header: 'Header',
            labels: ['label'],
            layout,
            subheader: 'Subheader',
            successMessage: 'Success',
            swapped: false
        })),
        properties: {
            alignment: ALIGNMENTS,
            backgroundColor: colourOf('accent', 'transparent'),
            backgroundImageSrc: 'url',
            backgroundSize: BACKGROUND_SIZES,
            textColor: colourOf(''),
            buttonColor: colourOf('accent'),
            buttonTextColor: 'colour',
            buttonText: 'text',
            disclaimer: 'html',
            header: 'html',
            labels: {type: 'json', items: 'text'},
            layout: LAYOUTS,
            subheader: 'html',
            successMessage: 'text',
            swapped: 'boolean'
        }
    },
    toggle: {
        variants: [{heading: 'Heading', content: 'Content', visibility: visibility.buildDefaultVisibility()}],
        properties: {
            heading: 'html',
            content: 'html',
            visibility: visibilityDeclaration
        }
    },
    transistor: {
        variants: [{accentColor: '#15171A', backgroundColor: '#ffffff', visibility: visibility.buildDefaultVisibility()}],
        properties: {
            accentColor: 'colour',
            backgroundColor: 'colour',
            visibility: visibilityDeclaration
        }
    },
    video: {
        variants: ['/content/images/custom.jpg', ''].map(customThumbnailSrc => ({
            src: '/content/media/video.mp4',
            caption: 'Caption',
            fileName: 'video.mp4',
            mimeType: 'video/mp4',
            width: 200,
            height: 100,
            duration: 60,
            thumbnailSrc: '/content/images/thumbnail.jpg',
            customThumbnailSrc,
            thumbnailWidth: 100,
            thumbnailHeight: 50,
            cardWidth: 'regular',
            loop: false,
            visibility: visibility.buildDefaultVisibility()
        })),
        // without a post URL, the email links to the file itself
        options: [{postUrl: undefined}],
        properties: {
            src: 'url',
            caption: 'html',
            fileName: {type: 'text', notRendered: 'only used by the editor'},
            mimeType: {type: 'text', notRendered: 'only used by the editor'},
            width: 'number',
            height: 'number',
            duration: 'number',
            thumbnailSrc: 'url',
            customThumbnailSrc: 'url',
            thumbnailWidth: 'number',
            thumbnailHeight: 'number',
            cardWidth: CARD_WIDTHS,
            loop: 'boolean',
            visibility: visibilityDeclaration
        }
    }
};

const EXAMPLE = {
    text: 'Autumn edition',
    url: 'https://example.org/edition'
};

// A local image, which renderers that optimise images give a srcset
const LOCAL_IMAGE = '/content/images/2026/11/edition.jpg';

// Render options that let images be optimised, so local images take that path too
const IMAGE_OPTIONS = {
    siteUrl: 'https://example.org/',
    canTransformImage: () => true,
    imageOptimization: {
        contentImageSizes: {w600: {width: 600}, w1000: {width: 1000}, w1600: {width: 1600}, w2400: {width: 2400}}
    }
};

const TARGETS = ['web', 'email'] as const;

type Path = [string] | [string, string];

function normaliseDeclaration(declaration: PropertyDeclaration): LeafDeclaration | JsonDeclaration {
    return typeof declaration === 'string' ? {type: declaration} : declaration;
}

// Every typed leaf, with json properties expanded into their fields
function leaves(nodeDeclaration: NodeDeclaration) {
    const result: {path: Path; declaration: LeafDeclaration}[] = [];

    for (const [name, raw] of Object.entries(nodeDeclaration.properties)) {
        const declaration = normaliseDeclaration(raw);

        if (declaration.type !== 'json') {
            result.push({path: [name], declaration});
        } else if (declaration.fields) {
            for (const [field, fieldDeclaration] of Object.entries(declaration.fields)) {
                const child = normaliseDeclaration(fieldDeclaration);
                if (child.type !== 'json') {
                    result.push({path: [name, field], declaration: child});
                }
            }
        } else if (declaration.items) {
            result.push({path: [name, '0'], declaration: {type: declaration.items}});
        }
    }

    return result;
}

function withValue(data: Record<string, unknown>, path: Path, value: unknown) {
    const copy = structuredClone(data);

    if (path.length === 1) {
        copy[path[0]] = value;
        return copy;
    }

    const [name, field] = path;
    const container = copy[name];

    if (Array.isArray(container)) {
        if (field === '0') {
            container[0] = value;
        } else {
            container[0] = {...container[0], [field]: value};
        }
    } else {
        copy[name] = {...(container as Record<string, unknown>), [field]: value};
    }

    return copy;
}

function render(nodeType: string, data: Record<string, unknown>, target: typeof TARGETS[number], options: Record<string, unknown> = {}) {
    return callRenderer(nodeType, data, {...options, ...(target === 'email' ? {target: 'email'} : {})}).html as string;
}

// Every combination of variant, target and render options for a node
function renders(nodeDeclaration: NodeDeclaration) {
    return nodeDeclaration.variants.flatMap((variant, index) => TARGETS.flatMap(target => [{}, IMAGE_OPTIONS, ...(nodeDeclaration.options ?? [])].map((options, optionsIndex) => ({
        variant,
        target,
        options,
        where: `variant ${index}${optionsIndex ? `, options ${optionsIndex}` : ''}, ${target}`
    }))));
}

function referenceValues(declaration: LeafDeclaration, base: unknown) {
    const values = declaration.type === 'text'
        ? [EXAMPLE.text]
        : declaration.type === 'url'
            ? [EXAMPLE.url, LOCAL_IMAGE]
            : [base];
    return [...values, declaration.type === 'number' ? null : '', ...(declaration.values ?? [])];
}

function baseValue(data: Record<string, unknown>, path: Path) {
    if (path.length === 1) {
        return data[path[0]];
    }
    const container = data[path[0]] as Record<string, unknown> | unknown[] | undefined;
    if (Array.isArray(container)) {
        return path[1] === '0' ? container[0] : (container[0] as Record<string, unknown> | undefined)?.[path[1]];
    }
    return container?.[path[1]];
}

function parseFragment(html: string) {
    const template = dom.window.document.createElement('template');
    template.innerHTML = html;
    return template.content;
}

// Count the parts of the markup that give a card its structure. Text and attribute
// values vary with the input, while the surrounding elements and attributes come
// from the renderer. CSS declaration names are part of the structure too.
function markupParts(html: string) {
    const counts = new Map<string, number>();
    function count(part: string) {
        counts.set(part, (counts.get(part) ?? 0) + 1);
    }
    function visit(parent: ParentNode, path: string) {
        for (const child of parent.childNodes) {
            if (child.nodeType === 8) {
                count(path + '/#comment');
            } else if (child.nodeType === 1) {
                const element = child as HTMLElement;
                const tag = path + '/' + element.localName;
                count(tag);
                element.getAttributeNames().forEach(name => count(tag + '@' + name));
                for (const name of Array.from(element.style ?? [])) {
                    count(tag + '@style.' + name);
                }
                visit(element, tag);
            }
        }
    }
    visit(parseFragment(html), '');
    return counts;
}

const formattedValues = {
    text: 'A "field guide" to <print> & paper',
    url: 'https://example.org/editions?title="Autumn"&format=print',
    colour: 'Warm grey (print)',
    number: '12" wide',
    enum: 'Reader\'s "compact" edition'
};

const comment = '<!--edition-note-->';

// Compare the places a displayed value reaches after parsing the HTML: text
// nodes, attributes, and inline styles on both the web and email versions.
function displayedIn(html: string, value: string, type: 'text' | 'url') {
    const slots: string[] = [];
    function visit(parent: ParentNode, path: string) {
        for (const [index, node] of Array.from(parent.childNodes).entries()) {
            const location = `${path}/${node.nodeName}[${index}]`;
            if (node.nodeType === 3 && node.textContent?.includes(value)) {
                slots.push(location);
            } else if (node.nodeType === 1) {
                const element = node as Element;
                for (const attribute of element.attributes) {
                    if (attribute.value.includes(value) || (type === 'url' && attribute.value.includes(encodeURI(value)))) {
                        slots.push(`${location}@${attribute.name}`);
                    }
                }
                visit(element, location);
            }
        }
    }
    visit(parseFragment(html), '');
    return slots;
}

describe('Card property rendering', function () {
    it('has a fixture for each exported card and its properties', function () {
        const exported = new Map<string, string[]>();
        for (const node of Object.values(kgDefaultNodes)) {
            if (typeof node === 'function' && 'getPropertyDefaults' in node && 'getType' in node && node !== kgDefaultNodes.KoenigDecoratorNode) {
                exported.set(node.getType(), Object.keys(node.getPropertyDefaults()).sort());
            }
        }
        const declared = new Map(Object.entries(NODES).map(([name, card]) => [name, Object.keys(card.properties).sort()]));
        assert.deepEqual(declared, exported);
    });

    for (const [nodeType, card] of Object.entries(NODES)) {
        const fields = leaves(card).filter((field): field is {
            path: Path;
            declaration: LeafDeclaration & {type: keyof typeof formattedValues};
        } => !field.declaration.skip && !field.declaration.notRendered && field.declaration.type in formattedValues);
        if (fields.length === 0) {
            continue;
        }
        describe(nodeType, function () {
            for (const {path, declaration} of fields) {
                const name = path.join('.');
                const type = declaration.type;

                it(`renders ${name} without adding markup`, function () {
                    for (const {variant, target, options, where} of renders(card)) {
                        const renderValue = (value: unknown) => render(nodeType, withValue(variant, path, value), target, options);
                        const parts = new Map<string, number>();
                        for (const value of referenceValues(declaration, baseValue(variant, path))) {
                            const html = renderValue(value);
                            for (const [part, count] of markupParts(html)) {
                                parts.set(part, Math.max(parts.get(part) ?? 0, count));
                            }
                        }
                        for (const [part, count] of markupParts(renderValue(formattedValues[type]))) {
                            assert.ok(count <= (parts.get(part) ?? 0), `${where} added ${part} for ${name}`);
                        }
                    }
                });

                if (type === 'text' || type === 'url') {
                    it(`preserves punctuation and comment-like text in ${name}`, function () {
                        const example = EXAMPLE[type];
                        const values = [formattedValues[type], example + comment];
                        const displayedTargets = new Set<typeof TARGETS[number]>();
                        for (const {variant, target, options, where} of renders(card)) {
                            const reference = render(nodeType, withValue(variant, path, example), target, options);
                            const places = displayedIn(reference, example, type);
                            if (places.length > 0) {
                                displayedTargets.add(target);
                            }
                            for (const value of values) {
                                const output = render(nodeType, withValue(variant, path, value), target, options);
                                assert.deepEqual(displayedIn(output, value, type), places, where);
                                assert.deepEqual(markupParts(output), markupParts(reference), where);
                            }
                        }
                        assert.deepEqual(displayedTargets, new Set(card.textAndUrlTargets ?? TARGETS), `targets displaying ${name}`);
                    });
                }
            }
        });
    }
});
