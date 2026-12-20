import type {LexicalNode} from 'lexical';
import {readCaptionFromElement} from '../../utils/read-caption-from-element.js';
import {readImageAttributesFromElement} from '../../utils/read-image-attributes-from-element.js';

export function parseImageNode(ImageNode: new (data: Record<string, unknown>) => LexicalNode) {
    return {
        img: () => ({
            conversion(domNode: HTMLElement) {
                if (domNode.tagName === 'IMG') {
                    const {src, width, height, alt, title, href} = readImageAttributesFromElement(domNode as HTMLImageElement);

                    const node = new ImageNode({alt, src, title, width, height, href});
                    return {node};
                }

                return null;
            },
            priority: 1 as const
        }),
        a: (nodeElem: HTMLElement) => {
            if (nodeElem.children.length !== 1 || nodeElem.children[0].tagName !== 'IMG' || nodeElem.textContent?.trim()) {
                return null;
            }

            // Skip the inline link so the image can be lifted out of its paragraph.
            // The img converter already reads href from the parent anchor.
            return {
                conversion: () => null,
                priority: 2 as const
            };
        },
        figure: (nodeElem: HTMLElement) => {
            const img = nodeElem.querySelector('img');
            if (img) {
                return {
                    conversion(domNode: HTMLElement) {
                        const kgClass = domNode.className.match(/kg-width-(wide|full)/);
                        const grafClass = domNode.className.match(/graf--layout(FillWidth|OutsetCenter)/);

                        if (!img) {
                            return null;
                        }

                        const payload = readImageAttributesFromElement(img);

                        if (kgClass) {
                            payload.cardWidth = kgClass[1];
                        } else if (grafClass) {
                            payload.cardWidth = grafClass[1] === 'FillWidth' ? 'full' : 'wide';
                        }

                        payload.caption = readCaptionFromElement(domNode) ?? '';

                        const {src, width, height, alt, title, caption, cardWidth, href} = payload;
                        const node = new ImageNode({alt, src, title, width, height, caption, cardWidth, href});
                        return {node};
                    },
                    priority: 0 as const // since we are generically parsing figure elements, we want this to run after others (like the gallery)
                };
            }
            return null;
        }
    };
}
