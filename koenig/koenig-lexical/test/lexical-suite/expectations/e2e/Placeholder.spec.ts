import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Placeholder › Displays a placeholder when no content is present': {
        difference: 'Uses the playground action ".Placeholder__root", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'harness'
    }
} satisfies Expectations;
