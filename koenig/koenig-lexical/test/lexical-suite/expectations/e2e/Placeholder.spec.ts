import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Placeholder › Displays a placeholder when no content is present': {
        difference: 'Koenig\'s placeholder reads "Begin writing your post..." instead of the playground\'s "Enter some rich text...".',
        initialCheck: 'likely-intentional',
        evidence: 'Koenig\'s EditorPlaceholder sets its own default text. Koenig passes 0 of 5 runs.'
    }
} satisfies Expectations;
