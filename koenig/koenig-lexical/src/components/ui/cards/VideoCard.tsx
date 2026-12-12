import ImgFullIcon from '../../../assets/icons/kg-img-full.svg?react';
import ImgRegularIcon from '../../../assets/icons/kg-img-regular.svg?react';
import ImgWideIcon from '../../../assets/icons/kg-img-wide.svg?react';
import PlayIcon from '../../../assets/icons/kg-play.svg?react';
import React from 'react';
import {ButtonGroupSetting, MediaUploadSetting, SettingsPanel, ToggleSetting} from '../SettingsPanel';
import {CardCaptionEditor} from '../CardCaptionEditor';
import {MediaPlaceholder} from '../MediaPlaceholder';
import {MediaPlayer} from '../MediaPlayer';
import {ProgressBar} from '../ProgressBar';
import {ReadOnlyOverlay} from '../ReadOnlyOverlay';
import {openFileSelection} from '../../../utils/openFileSelection';
import type {CardWidth} from '@tryghost/kg-default-nodes';
import type {FileInputChange} from '../../../utils/createFileInputChange';
import type {LexicalEditor} from 'lexical';

interface FileUploader {
    isLoading?: boolean;
    progress?: number;
    errors?: {message: string}[];
}

interface DragHandler {
    isDraggedOver?: boolean;
    setRef?: React.Ref<HTMLDivElement>;
}

interface PopulatedVideoCardProps {
    thumbnail?: string;
    customThumbnail?: string;
    onCustomThumbnailChange?: (e: FileInputChange) => void;
    videoUploader?: FileUploader;
    customThumbnailUploader?: FileUploader;
    onRemoveCustomThumbnail?: () => void;
    totalDuration?: string;
    cardWidth?: CardWidth;
    isLoopChecked?: boolean;
    onLoopChange?: (event: React.ChangeEvent<HTMLInputElement>) => void;
    onCardWidthChange?: (name: string) => void;
    isEditing?: boolean;
    thumbnailMimeTypes?: string[];
    thumbnailDragHandler?: DragHandler;
    onPickCustomThumbnail?: () => void;
    visibilitySettings?: React.ReactNode;
    showVisibilitySettings?: boolean;
}

function PopulatedVideoCard({
    thumbnail,
    customThumbnail,
    onCustomThumbnailChange,
    videoUploader = {},
    customThumbnailUploader = {},
    onRemoveCustomThumbnail,
    totalDuration,
    cardWidth,
    isLoopChecked,
    onLoopChange,
    onCardWidthChange,
    isEditing,
    thumbnailMimeTypes,
    thumbnailDragHandler = {},
    visibilitySettings,
    showVisibilitySettings = false,
    onPickCustomThumbnail
}: PopulatedVideoCardProps) {
    const progressStyle = {
        width: `${(videoUploader.progress ?? 0).toFixed(0)}%`
    };

    const buttonGroupChildren = [
        {
            label: 'Regular',
            name: 'regular',
            Icon: ImgRegularIcon
        },
        {
            label: 'Wide',
            name: 'wide',
            Icon: ImgWideIcon
        },
        {
            label: 'Full',
            name: 'full',
            Icon: ImgFullIcon
        }
    ];

    const designSettings = (
        <>
            <ButtonGroupSetting
                buttons={buttonGroupChildren}
                label="Video width"
                selectedName={cardWidth || ''}
                onClick={onCardWidthChange!}
            />
            <ToggleSetting
                dataTestId="loop-video"
                description='Autoplay your video on a loop without sound.'
                isChecked={isLoopChecked}
                label='Loop'
                onChange={onLoopChange}
            />
            <MediaUploadSetting
                alt='Custom thumbnail'
                borderStyle={'rounded'}
                dataTestId="custom-thumbnail-replace"
                errors={customThumbnailUploader.errors}
                filePicker={onPickCustomThumbnail}
                icon='file'
                isDraggedOver={thumbnailDragHandler.isDraggedOver}
                isLoading={customThumbnailUploader.isLoading}
                label='Custom thumbnail'
                mimeTypes={thumbnailMimeTypes}
                placeholderRef={thumbnailDragHandler.setRef}
                progress={customThumbnailUploader.progress}
                size='xsmall'
                src={customThumbnail}
                onFileChange={onCustomThumbnailChange!}
                onRemoveMedia={onRemoveCustomThumbnail}
            />
        </>
    );

    return (
        <>
            <div className="not-kg-prose relative" data-testid="video-card-populated">
                <div>
                    <img alt="Video thumbnail" className="mx-auto" src={thumbnail} />
                    {customThumbnail && <img alt="Video custom thumbnail" className="absolute inset-0 size-full bg-white object-cover" src={customThumbnail} />}
                </div>
                <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-t from-black/0 via-black/5 to-black/30">
                    {videoUploader.isLoading || (
                        <button className="flex size-20 items-center justify-center rounded-full bg-black/50" type="button">
                            <PlayIcon className="h-auto w-5 fill-white" />
                        </button>
                    )}
                </div>
                <div className={`absolute bottom-0 flex h-20 w-full justify-end bg-gradient-to-b from-black/0 to-black/50 ${cardWidth === 'full' ? 'px-7 py-4' : 'px-4'}`}>
                    <MediaPlayer duration={totalDuration} theme='light' />
                </div>
                {/* This prevents interacting with the buttons that don't do anything, causing focus loss */}
                <ReadOnlyOverlay />
            </div>
            {
                videoUploader.isLoading && (
                    <div className="absolute inset-0 flex min-w-full items-center justify-center overflow-hidden bg-white/50" data-testid="video-progress">
                        <ProgressBar bgStyle='transparent' style={progressStyle} />
                    </div>
                )
            }

            {
                !!thumbnail && !videoUploader.isLoading && isEditing && (
                    <SettingsPanel
                        showVisibilitySettings={showVisibilitySettings}
                        visibilitySettings={visibilitySettings}
                    >
                        {designSettings}
                    </SettingsPanel>
                )
            }
        </>
    );
}

interface EmptyVideoCardProps {
    onFileChange?: (e: FileInputChange) => void;
    fileInputRef: React.RefObject<HTMLInputElement | null>;
    errors?: {message: string}[];
    videoMimeTypes?: string[];
    videoDragHandler?: DragHandler;
}

function EmptyVideoCard({onFileChange, fileInputRef, errors, videoMimeTypes = [], videoDragHandler = {}}: EmptyVideoCardProps) {
    return (
        <>
            <MediaPlaceholder
                desc="Click to select a video"
                errors={errors}
                filePicker={() => openFileSelection({fileInputRef})}
                icon='video'
                isDraggedOver={videoDragHandler.isDraggedOver}
                placeholderRef={videoDragHandler.setRef}
            />
            <form onChange={onFileChange as unknown as React.FormEventHandler<HTMLFormElement>}>
                <input
                    ref={fileInputRef as React.RefObject<HTMLInputElement>}
                    accept={videoMimeTypes.join(',')}
                    hidden={true}
                    name="image-input"
                    type='file'
                />
            </form>
        </>
    );
}

interface VideoHolderProps extends PopulatedVideoCardProps {
    fileInputRef: React.RefObject<HTMLInputElement | null>;
    onVideoFileChange?: (e: FileInputChange) => void;
    videoDragHandler?: DragHandler;
    videoUploadErrors?: {message: string}[];
    videoMimeTypes?: string[];
}

const VideoHolder = ({
    fileInputRef,
    onVideoFileChange,
    videoDragHandler,
    videoUploader = {},
    videoUploadErrors,
    videoMimeTypes,
    ...props
}: VideoHolderProps) => {
    const showPopulatedCard = props.customThumbnail || props.thumbnail || videoUploader.isLoading;
    if (showPopulatedCard) {
        return (
            <PopulatedVideoCard {...props} videoUploader={videoUploader}/>
        );
    } else {
        return (
            <EmptyVideoCard
                errors={videoUploadErrors}
                fileInputRef={fileInputRef}
                videoDragHandler={videoDragHandler}
                videoMimeTypes={videoMimeTypes}
                onFileChange={onVideoFileChange}
            />
        );
    }
};

interface VideoCardProps extends VideoHolderProps {
    captionEditor?: LexicalEditor;
    captionEditorInitialState?: string;
    isSelected?: boolean;
}

export function VideoCard({
    captionEditor,
    captionEditorInitialState,
    isSelected,
    isEditing,
    ...props
}: VideoCardProps) {
    return (
        <figure className="not-kg-prose">
            <VideoHolder {...props} isEditing={isEditing} />
            {captionEditor && (
                <CardCaptionEditor
                    captionEditor={captionEditor}
                    captionEditorInitialState={captionEditorInitialState}
                    captionPlaceholder="Type caption for video (optional)"
                    dataTestId="video-card-caption"
                    isSelected={isSelected}
                />
            )}
        </figure>
    );
}
