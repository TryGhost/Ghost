import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'HTML Lists CopyAndPaste › Copy + paste a list element': {
        difference: 'Uses the playground action "selectFromAlignDropdown", which the adapter can\'t reproduce: Koenig has no equivalent.',
        initialCheck: 'not-applicable'
    }
} satisfies Expectations;
