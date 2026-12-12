import type {Expectations} from '../../adapter/expectations.ts';

export default {
    'Focus › selection remains internally when clicking outside the editor': {
        difference: 'Uses the playground action ".tree-view-output", which the adapter can\'t reproduce: playground UI.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
