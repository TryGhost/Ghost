import type {Expectations} from '../../../../adapter/expectations.ts';

export default {
    'HTML CopyAndPaste › Copy + paste html with BIU formatting': {
        difference: 'Pasted text keeps no font size.',
        initialCheck: 'not-applicable',
        evidence: 'The playground imports font sizes from pasted HTML with its own import config (parseAllowedFontSize, facebook/lexical#7719), and the test now expects them. Koenig doesn\'t keep font sizes. Koenig passes 0 of 3 runs; Lexical\'s own 0.38.2 playground in Chrome 158 passes 3 of 3.'
    }
} satisfies Expectations;
