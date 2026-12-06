import CardContext from '../../../context/CardContext';
import KoenigComposerContext from '../../../context/KoenigComposerContext';
import useFileDragAndDrop from '../../../hooks/useFileDragAndDrop';
import usePinturaEditor from '../../../hooks/usePinturaEditor';
import {$getNodeByKey} from 'lexical';
import {ActionToolbar} from '../../../components/ui/ActionToolbar';
import {EDIT_CARD_COMMAND} from '../../../plugins/KoenigBehaviourPlugin';
import {useCardVisibilitySettings} from '../../../hooks/useCardVisibilitySettings';
// import {SignupCard} from '../components/ui/cards/SignupCard.jsx';
import {HeaderCard} from '../../../components/ui/cards/HeaderCard/v2/HeaderCard';
import {SnippetActionToolbar} from '../../../components/ui/SnippetActionToolbar.jsx';
import {ToolbarMenu, ToolbarMenuItem, ToolbarMenuSeparator} from '../../../components/ui/ToolbarMenu';
import {backgroundImageUploadHandler} from '../../../utils/imageUploadHandler';
import {getAccentColor} from '../../../utils/getAccentColor';
import {matchingTextColor, matchingTextColorForImage} from '../../../utils/matchingTextColor';
import {openFileSelection} from '../../../utils/openFileSelection';
import {useContext, useEffect, useRef, useState} from 'react';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
// {name: 'size', default: 'small'}, // v1
// {name: 'style', default: 'dark'}, // v1
// do we need these?

// this is v2 of the header card
function HeaderNodeComponent({
    alignment,
    backgroundColor,
    backgroundImageSrc,
    backgroundImageWidth,
    backgroundImageHeight,
    backgroundSize,
    buttonColor,
    buttonText,
    buttonTextColor,
    buttonUrl,
    buttonEnabled,
    nodeKey,
    header,
    headerTextEditor,
    headerTextEditorInitialState,
    layout,
    subheader,
    subheaderTextEditor,
    subheaderTextEditorInitialState,
    textColor,
    isSwapped,
    accentColor
}) {
    const [editor] = useLexicalComposerContext();
    const {visibilitySettings, showVisibilitySettings} = useCardVisibilitySettings(nodeKey);
    const {cardConfig} = useContext(KoenigComposerContext);
    const {fileUploader} = useContext(KoenigComposerContext);
    const {isEditing, isSelected} = useContext(CardContext);
    const [showSnippetToolbar, setShowSnippetToolbar] = useState(false);
    const [showBackgroundImage, setShowBackgroundImage] = useState(Boolean(backgroundImageSrc));
    const [lastBackgroundImage, setLastBackgroundImage] = useState(backgroundImageSrc);

    // this is used to determine if the image was deliberately removed by the user or not, for some UX finesse
    const [imageRemoved, setImageRemoved] = useState(false);

    const {isEnabled: isPinturaEnabled, openEditor: openImageEditor} = usePinturaEditor({config: cardConfig.pinturaConfig});
    const fileInputRef = useRef(null);

    useEffect(() => {
        if (layout !== 'split') {
            setShowBackgroundImage(Boolean(backgroundImageSrc));
        }

        if (layout === 'split' && !backgroundImageSrc && lastBackgroundImage) {
            handleShowBackgroundImage();
        }
        // We just want to reset the show background image state when the layout changes, not when the image changes
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [layout]);

    useEffect(() => {
        let accent = getAccentColor();

        if (accent) {
            editor.update(() => {
                const node = $getNodeByKey(nodeKey);
                node.accentColor = accent;
            });
        }
    }, [editor, nodeKey]);

    const handleAlignment = (a) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.alignment = a;
        });
    };

    const handleBackgroundSize = (a) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.backgroundSize = a;
        });
    };

    const handleToolbarEdit = (event) => {
        event.preventDefault();
        event.stopPropagation();
        editor.dispatchCommand(EDIT_CARD_COMMAND, {cardKey: nodeKey, focusEditor: false});
    };

    const imageUploader = fileUploader.useFileUpload('image');

    // The card picks its text colour when the writer changes what's behind the
    // text, never as it mounts, so opening a post keeps the colour it was saved
    // with. The colour is ready only once the image has loaded, so the card
    // writes it only if that image is still the background.
    const matchTextColorToImage = async (src) => {
        const color = await matchingTextColorForImage(src);
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            if (node && node.backgroundImageSrc === src && node.layout !== 'split') {
                node.textColor = color;
            }
        });
    };

    const handleImageChange = async (files) => {
        // reset original src so it can be replaced with preview and upload progress
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.backgroundImageSrc = '';
        });

        const {imageSrc, width, height} = await backgroundImageUploadHandler(files, imageUploader.upload);

        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.backgroundImageSrc = imageSrc;
            node.backgroundImageWidth = width;
            node.backgroundImageHeight = height;
        });

        matchTextColorToImage(imageSrc);
        setLastBackgroundImage(imageSrc);
        setImageRemoved(false);
    };

    const onFileChange = async (e) => {
        handleImageChange(e.target.files);
    };

    const imageDragHandler = useFileDragAndDrop({handleDrop: handleImageChange});

    const handleLayout = (l) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.layout = l;

            // A split layout puts the image beside the text, on the background colour
            if (l === 'split' && layout !== 'split' && backgroundColor) {
                node.textColor = matchingTextColor(backgroundColor);
            }
        });

        if (l !== 'split' && layout === 'split' && backgroundImageSrc) {
            matchTextColorToImage(backgroundImageSrc);
        }
    };

    const handleButtonText = (event) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.buttonText = event.target.value;
        });
    };

    const handleButtonTextBlur = (event) => {
        if (!event.target.value) {
            editor.update(() => {
                const node = $getNodeByKey(nodeKey);
                node.buttonText = '';
            });
        }
    };

    const handleClearBackgroundImage = () => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.backgroundImageSrc = '';
        });
        setImageRemoved(true);
    };

    const handleShowBackgroundImage = () => {
        setShowBackgroundImage(true);

        if (lastBackgroundImage && !imageRemoved) {
            editor.update(() => {
                const node = $getNodeByKey(nodeKey);
                node.backgroundImageSrc = lastBackgroundImage;
            });
            matchTextColorToImage(lastBackgroundImage);
        } else {
            openFileSelection({fileInputRef});
        }
    };

    const handleHideBackgroundImage = () => {
        setShowBackgroundImage(false);
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.backgroundImageSrc = '';
        });
    };

    const handleBackgroundColor = (color, matchingTextColor) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.backgroundColor = color;
            node.textColor = matchingTextColor;

            if (layout !== 'split') {
                handleHideBackgroundImage();
            }
        });
    };

    const handleTextColor = (color) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.textColor = color;
        });
    };

    const handleButtonColor = (color, matchingTextColor) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.buttonColor = color;
            node.buttonTextColor = matchingTextColor;
        });
    };

    const handleSwapLayout = () => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.swapped = !isSwapped;
        });
    };

    const handleButtonEnabled = () => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.buttonEnabled = !buttonEnabled;
        });
    };

    const handleButtonUrl = (val) => {
        editor.update(() => {
            const node = $getNodeByKey(nodeKey);
            node.buttonUrl = val;
        });
    };

    const handleButtonUrlBlur = (event) => {
        if (!event.target.value) {
            editor.update(() => {
                const node = $getNodeByKey(nodeKey);
                node.buttonUrl = 'https://';
            });
        }
    };


    return (
        <>
            <HeaderCard
                alignment={alignment}
                backgroundColor={backgroundColor}
                backgroundImageSrc={backgroundImageSrc}
                backgroundSize={backgroundSize}
                buttonColor={buttonColor}
                buttonEnabled={buttonEnabled}
                buttonText={buttonText}
                buttonTextColor={buttonTextColor}
                buttonUrl={buttonUrl}
                fileUploader={imageUploader}
                handleAlignment={handleAlignment}
                handleBackgroundColor={handleBackgroundColor}
                handleBackgroundSize={handleBackgroundSize}
                handleButtonColor={handleButtonColor}
                handleButtonEnabled={handleButtonEnabled}
                handleButtonText={handleButtonText}
                handleButtonTextBlur={handleButtonTextBlur}
                handleButtonUrl={handleButtonUrl}
                handleButtonUrlBlur={handleButtonUrlBlur}
                handleClearBackgroundImage={handleClearBackgroundImage}
                handleHideBackgroundImage={handleHideBackgroundImage}
                handleLayout={handleLayout}
                handleShowBackgroundImage={handleShowBackgroundImage}
                handleSwapLayout={handleSwapLayout}
                handleTextColor={handleTextColor}
                header={header}
                headerTextEditor={headerTextEditor}
                headerTextEditorInitialState={headerTextEditorInitialState}
                imageDragHandler={imageDragHandler}
                isEditing={isEditing}
                isPinturaEnabled={isPinturaEnabled}
                isSwapped={isSwapped}
                layout={layout}
                openImageEditor={openImageEditor}
                setFileInputRef={ref => fileInputRef.current = ref}
                showBackgroundImage={showBackgroundImage}
                showVisibilitySettings={showVisibilitySettings}
                subheader={subheader}
                subheaderTextEditor={subheaderTextEditor}
                subheaderTextEditorInitialState={subheaderTextEditorInitialState}
                textColor={textColor}
                visibilitySettings={visibilitySettings}
                onFileChange={onFileChange}
            />
            <ActionToolbar
                data-kg-card-toolbar="signup"
                isVisible={showSnippetToolbar}
            >
                <SnippetActionToolbar onClose={() => setShowSnippetToolbar(false)} />
            </ActionToolbar>

            <ActionToolbar
                data-kg-card-toolbar="signup"
                isVisible={isSelected && !isEditing && !showSnippetToolbar}
            >
                <ToolbarMenu>
                    <ToolbarMenuItem icon="edit" isActive={false} label="Edit" onClick={handleToolbarEdit} />
                    <ToolbarMenuSeparator hide={!cardConfig.createSnippet} />
                    <ToolbarMenuItem
                        dataTestId="create-snippet"
                        hide={!cardConfig.createSnippet}
                        icon="snippet"
                        isActive={false}
                        label="Save as snippet"
                        onClick={() => setShowSnippetToolbar(true)}
                    />
                </ToolbarMenu>
            </ActionToolbar>
        </>
    );
}

export default HeaderNodeComponent;
