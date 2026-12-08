import {replacementStrings} from '@tryghost/kg-card-fields';
import {useEffect} from 'react';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

// Text typed as `{first_name}` or `{first_name, "there"}` becomes a
// replacement string, shown as code. Card fields that have them declare the
// rule in their definition; an editor whose whole content has them uses the
// plugin below.
export {replacementStrings};

const $everyNode = () => true;

export default function ReplacementStringsPlugin() {
    const [editor] = useLexicalComposerContext();
    useEffect(() => replacementStrings(editor, $everyNode), [editor]);
    return null;
}
