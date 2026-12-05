import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'History - IME › Cancel composition not push undo stack': {
        difference: 'Undo after a cancelled composition leaves the text typed before it; a second undo removes it.',
        initialCheck: 'lexical-bug',
        evidence: 'From Lexical 0.47 the end of a composition replaces the composed text node with a new TextNode when its class is a TextNode subclass ($cleanupComposedSubclass, facebook/lexical#8784). Koenig\'s text is ExtendedTextNode, so every composition ends with a new node, which history records as a change of its own. The playground uses TextNode itself and doesn\'t hit it. Lexical 0.53 keeps the composed node (facebook/lexical#9291). Koenig passed it at 0.45.0 and passes 0 of 3 runs at 0.49.0; the playground at 0.49.0 wasn\'t run. At 0.51.0 Koenig passes 0 of 3 runs and Lexical\'s own 0.51.0 playground in Chrome 158 passes 3 of 3.'
    },
    'History - IME › Merge IME input when less delay': {
        difference: 'Undo after composed text restores the composed text instead of the empty paragraph; a second undo empties it.',
        initialCheck: 'lexical-bug',
        evidence: 'From Lexical 0.47 the end of a composition replaces the composed text node with a new TextNode when its class is a TextNode subclass ($cleanupComposedSubclass, facebook/lexical#8784). Koenig\'s text is ExtendedTextNode, so every composition ends with a new node, which history records as a change of its own. The playground uses TextNode itself and doesn\'t hit it. Lexical 0.53 keeps the composed node (facebook/lexical#9291). Koenig passed it at 0.45.0 and passes 0 of 3 runs at 0.49.0; the playground at 0.49.0 wasn\'t run. At 0.51.0 Koenig passes 0 of 3 runs and Lexical\'s own 0.51.0 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
