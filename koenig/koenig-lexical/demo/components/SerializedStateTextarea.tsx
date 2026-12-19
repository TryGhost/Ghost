import 'highlight.js/styles/atom-one-dark.css';
import React from 'react';
import hljs from 'highlight.js/lib/core';
import json from 'highlight.js/lib/languages/json';
import {OnChangePlugin} from '@lexical/react/LexicalOnChangePlugin';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';

hljs.registerLanguage('json', json);

const SerializedStateTextarea = ({isOpen}: {isOpen: boolean}) => {
    const [editor] = useLexicalComposerContext();

    const renderEditorState = () => JSON.stringify(editor.getEditorState().toJSON(), null, 2);

    const [serializedJson, setSerializedJson] = React.useState(renderEditorState());

    const onChange = () => {
        setSerializedJson(renderEditorState());
    };

    return (
        <>
            <div className="size-full resize-none !overflow-auto bg-black !p-4 font-mono text-sm text-grey-300 selection:bg-grey-800">
                {isOpen && (
                    <pre>
                        {/* highlight.js escapes the JSON before adding its markup */}
                        <code
                            dangerouslySetInnerHTML={{__html: hljs.highlight(serializedJson, {language: 'json'}).value}}
                            className="hljs language-json"
                        />
                    </pre>
                )}
            </div>
            <OnChangePlugin onChange={onChange} />
        </>
    );
};

export default SerializedStateTextarea;
