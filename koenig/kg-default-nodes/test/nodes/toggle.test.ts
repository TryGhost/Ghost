import {buildDefaultVisibility} from '../../src/utils/visibility.js';
import {createHeadlessEditor} from '@lexical/headless';
import {$getRoot} from 'lexical';
import type {LexicalEditor} from 'lexical';
import {assertPrettifiesTo, createDocument, dom, html} from '../test-utils/index.js';
import {ToggleNode, $createToggleNode, $isToggleNode} from '../../src/index.js';
import {$generateNodesFromDOM} from '@lexical/html';

const editorNodes = [ToggleNode];

describe('ToggleNode', function () {
    let editor: LexicalEditor;
    let dataset: {heading: string; content: string};
    let exportOptions: Record<string, unknown>;

    // NOTE: all tests should use this function, without it you need manual
    // try/catch and done handling to avoid assertion failures not triggering
    // failed tests
    const editorTest = (testFn: () => void | Promise<void>) => () => new Promise<void>((resolve, reject) => {
        editor.update(() => {
            try {
                resolve(testFn());
            } catch (e) {
                reject(e);
            }
        });
    });

    beforeEach(function () {
        editor = createHeadlessEditor({
            nodes: editorNodes
        });

        dataset = {
            heading: 'Toggle Heading',
            content: 'Collapsible content'
        };

        exportOptions = {
            exportFormat: 'html',
            dom
        };
    });

    it('matches node with $isToggleNode', editorTest(function () {
        const toggleNode = $createToggleNode(dataset);
        expect($isToggleNode(toggleNode)).toBe(true);
    }));

    describe('data access', function () {
        it('has getters for all properties', editorTest(function () {
            const toggleNode = $createToggleNode(dataset);

            expect(toggleNode.heading).toBe(dataset.heading);
            expect(toggleNode.content).toBe(dataset.content);
        }));

        it('has setters for all properties', editorTest(function () {
            const toggleNode = $createToggleNode();

            expect(toggleNode.heading).toBe('');
            toggleNode.heading = 'Heading';
            expect(toggleNode.heading).toBe('Heading');

            expect(toggleNode.content).toBe('');
            toggleNode.content = 'Content';
            expect(toggleNode.content).toBe('Content');
        }));

        it('has getDataset() convenience method', editorTest(function () {
            const toggleNode = $createToggleNode(dataset);
            const toggleNodeDataset = toggleNode.getDataset();

            expect(toggleNodeDataset).toEqual({
                ...dataset,
                visibility: buildDefaultVisibility()
            });
        }));
    });

    describe('getType', function () {
        it('returns the correct node type', editorTest(function () {
            expect(ToggleNode.getType()).toBe('toggle');
        }));
    });

    describe('clone', function () {
        it('returns a copy of the current node', editorTest(function () {
            const toggleNode = $createToggleNode(dataset);
            const toggleNodeDataset = toggleNode.getDataset();
            const clone = ToggleNode.clone(toggleNode) as ToggleNode;
            const cloneDataset = clone.getDataset();

            expect(cloneDataset).toEqual({...toggleNodeDataset});
        }));
    });

    describe('urlTransformMap', function () {
        it('contains the expected URL mapping', editorTest(function () {
            expect(ToggleNode.urlTransformMap).toEqual({
                heading: 'html',
                content: 'html'
            });
        }));
    });

    describe('hasEditMode', function () {
        it('returns true', editorTest(function () {
            const toggleNode = $createToggleNode(dataset);
            expect(toggleNode.hasEditMode()).toBe(true);
        }));
    });

    describe('exportJSON', function () {
        it('contains all data', editorTest(function () {
            const toggleNode = $createToggleNode(dataset);
            const json = toggleNode.exportJSON();

            expect(json).toEqual({
                visibility: buildDefaultVisibility(),
                type: 'toggle',
                version: 1,
                heading: dataset.heading,
                content: dataset.content
            });
        }));
    });

    describe('importJSON', function () {
        it('imports all data', function () {
            return new Promise<void>((resolve, reject) => {
                const serializedState = JSON.stringify({
                    root: {
                        children: [{
                            type: 'toggle',
                            ...dataset
                        }],
                        direction: null,
                        format: '',
                        indent: 0,
                        type: 'root',
                        version: 1
                    }
                });

                const editorState = editor.parseEditorState(serializedState);
                editor.setEditorState(editorState);

                editor.getEditorState().read(() => {
                    try {
                        const [toggleNode] = $getRoot().getChildren() as ToggleNode[];

                        expect(toggleNode.heading).toBe(dataset.heading);
                        expect(toggleNode.content).toBe(dataset.content);

                        resolve();
                    } catch (e) {
                        reject(e);
                    }
                });
            });
        });
    });

    describe('exportDOM', function () {
        it('renders', editorTest(async function () {
            const payload = {
                heading: 'Heading',
                content: 'Content'
            };
            const toggleNode = $createToggleNode(payload);
            const result = toggleNode.exportDOM(editor, exportOptions);
            const element = result.element as HTMLElement;

            await assertPrettifiesTo(element.outerHTML, html`
            <div class="kg-card kg-toggle-card" data-kg-toggle-state="close">
                <div class="kg-toggle-heading">
                    <h4 class="kg-toggle-heading-text">Heading</h4>
                    <button class="kg-toggle-card-icon" aria-label="Expand toggle to read content">
                        <svg id="Regular" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">
                            <path class="cls-1" d="M23.25,7.311,12.53,18.03a.749.749,0,0,1-1.06,0L.75,7.311"></path>
                        </svg>
                    </button>
                </div>
                <div class="kg-toggle-content">Content</div>
            </div>
            `);
        }));

        it('renders for email target', editorTest(async function () {
            const payload = {
                heading: 'Heading',
                content: 'Content'
            };

            const options = {
                target: 'email',
                postUrl: 'https://example.com/my-post'
            };
            const toggleNode = $createToggleNode(payload);
            const result = toggleNode.exportDOM(editor, {...exportOptions, ...options});
            const element = result.element as HTMLElement;

            await assertPrettifiesTo(element.outerHTML, html`
                <table cellspacing="0" cellpadding="0" border="0" width="100%" class="kg-toggle-card">
                    <tbody>
                        <tr>
                            <td class="kg-toggle-heading">
                                <h4>Heading</h4>
                            </td>
                        </tr>
                        <tr>
                            <td class="kg-toggle-content">
                                Content
                            </td>
                        </tr>
                    </tbody>
                </table>
            `);
        }));
    });

    describe('importDOM', function () {
        it('parses toggle card', editorTest(function () {
            const document = createDocument(html`
                <div class="kg-card kg-toggle-card" data-kg-toggle-state="close"><div class="kg-toggle-heading"><h4 class="kg-toggle-heading-text">Heading</h4><button class="kg-toggle-card-icon" aria-label="Expand toggle to read content"><svg id="Regular" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path class="cls-1" d="M23.25,7.311,12.53,18.03a.749.749,0,0,1-1.06,0L.75,7.311"></path></svg></button></div><div class="kg-toggle-content">Content</div></div>
            `);
            const nodes = $generateNodesFromDOM(editor, document) as ToggleNode[];
            expect(nodes.length).toBe(1);
            expect(nodes[0].heading).toBe('Heading');
            expect(nodes[0].content).toBe('Content');
        }));

        it('parses toggle card with rich content and links', editorTest(function () {
            const document = createDocument(html`
                <div class="kg-card kg-toggle-card" data-kg-toggle-state="close">
                    <div class="kg-toggle-heading">
                        <h4 class="kg-toggle-heading-text">Rich <strong>Heading</strong></h4>
                        <button class="kg-toggle-card-icon" aria-label="Expand toggle to read content">
                            <svg id="Regular" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path class="cls-1" d="M23.25,7.311,12.53,18.03a.749.749,0,0,1-1.06,0L.75,7.311"></path></svg>
                        </button>
                    </div>
                    <div class="kg-toggle-content"><p>Read <a href="https://example.com/doc">documentation</a></p><p>Second paragraph</p></div>
                </div>
            `);
            const nodes = $generateNodesFromDOM(editor, document) as ToggleNode[];
            expect(nodes.length).toBe(1);
            expect(nodes[0].heading).toBe('Rich <strong>Heading</strong>');
            expect(nodes[0].content).toBe('<p>Read <a href="https://example.com/doc">documentation</a></p><p>Second paragraph</p>');
        }));

        it('sanitizes executable markup, event handlers, and unsafe URLs', editorTest(function () {
            const document = createDocument(html`
                <div class="kg-card kg-toggle-card" data-kg-toggle-state="close">
                    <div class="kg-toggle-heading">
                        <h4 class="kg-toggle-heading-text"><script>alert(1)</script><strong onclick="alert(1)">Safe</strong><a href="javascript:alert(1)" onmouseover="alert(2)">Bad link</a><a href="https://example.com/safe" rel="noopener">Good link</a><img src="x" onerror="alert(1)"></h4>
                    </div>
                    <div class="kg-toggle-content"><p onclick="alert(1)">Text <a href="  java&#x09;script:alert(1)">unsafe</a> and <a href="https://example.com/ok" target="_blank">safe</a></p><script>evil()</script><iframe src="https://evil.example">fallback</iframe><object data="evil.swf"></object><style>body{display:none}</style><svg onload="alert(1)"><script>x()</script></svg><ul><li>Item 1</li></ul></div>
                </div>
            `);
            const nodes = $generateNodesFromDOM(editor, document) as ToggleNode[];
            expect(nodes.length).toBe(1);
            expect(nodes[0].heading).toBe('<strong>Safe</strong><a>Bad link</a><a href="https://example.com/safe" rel="noopener">Good link</a>');
            expect(nodes[0].content).toBe('<p>Text <a>unsafe</a> and <a href="https://example.com/ok" target="_blank">safe</a></p><ul><li>Item 1</li></ul>');
        }));

        it('preserves safe relative and mailto URLs while stripping data and protocol-relative URLs', editorTest(function () {
            const document = createDocument(html`
                <div class="kg-card kg-toggle-card" data-kg-toggle-state="close">
                    <div class="kg-toggle-heading">
                        <h4 class="kg-toggle-heading-text">Links</h4>
                    </div>
                    <div class="kg-toggle-content"><p><a href="/docs">Rel</a> <a href="__GHOST_URL__/post">Ghost</a> <a href="mailto:test@example.com">Mail</a> <a href="data:text/html,evil">Data</a> <a href="//evil.example/x">ProtoRel</a></p></div>
                </div>
            `);
            const nodes = $generateNodesFromDOM(editor, document) as ToggleNode[];
            expect(nodes.length).toBe(1);
            expect(nodes[0].content).toBe('<p><a href="/docs">Rel</a> <a href="__GHOST_URL__/post">Ghost</a> <a href="mailto:test@example.com">Mail</a> <a>Data</a> <a>ProtoRel</a></p>');
        }));

        it('drops raw-text and executable heading and content wrappers', editorTest(function () {
            const scriptDocument = createDocument(html`
                <div class="kg-card kg-toggle-card" data-kg-toggle-state="close">
                    <script class="kg-toggle-heading-text"><img src=x onerror=alert(1)></script>
                    <script class="kg-toggle-content"><img src=x onerror=alert(1)></script>
                </div>
            `);
            const scriptNodes = $generateNodesFromDOM(editor, scriptDocument) as ToggleNode[];
            expect(scriptNodes.length).toBe(1);
            expect(scriptNodes[0].heading).toBe('');
            expect(scriptNodes[0].content).toBe('');

            const rawTextDocument = createDocument(html`
                <div class="kg-card kg-toggle-card" data-kg-toggle-state="close">
                    <style class="kg-toggle-heading-text"><img src=x onerror=alert(1)></style>
                    <textarea class="kg-toggle-content"><img src=x onerror=alert(1)></textarea>
                </div>
            `);
            const rawTextNodes = $generateNodesFromDOM(editor, rawTextDocument) as ToggleNode[];
            expect(rawTextNodes.length).toBe(1);
            expect(rawTextNodes[0].heading).toBe('');
            expect(rawTextNodes[0].content).toBe('');

            const foreignDocument = createDocument(html`
                <div class="kg-card kg-toggle-card" data-kg-toggle-state="close">
                    <svg><text class="kg-toggle-heading-text">Heading</text><text class="kg-toggle-content"><img src=x onerror=alert(1)></text></svg>
                </div>
            `);
            const foreignNodes = $generateNodesFromDOM(editor, foreignDocument) as ToggleNode[];
            expect(foreignNodes.length).toBe(1);
            expect(foreignNodes[0].heading).toBe('');
            expect(foreignNodes[0].content).toBe('');
        }));
    });

    describe('getTextContent', function () {
        it('returns contents', editorTest(function () {
            const node = $createToggleNode();
            expect(node.getTextContent()).toBe('');

            node.heading = 'header';
            expect(node.getTextContent()).toBe('header\n\n');

            node.content = 'content';
            expect(node.getTextContent()).toBe('header\ncontent\n\n');
        }));
    });
});
