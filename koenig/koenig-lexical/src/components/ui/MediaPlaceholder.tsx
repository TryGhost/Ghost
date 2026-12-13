import AudioPlaceholderIcon from '../../assets/icons/kg-audio-placeholder.svg?react';
import FilePlaceholderIcon from '../../assets/icons/kg-file-placeholder.svg?react';
import GalleryPlaceholderIcon from '../../assets/icons/kg-gallery-placeholder.svg?react';
import ImgPlaceholderIcon from '../../assets/icons/kg-img-placeholder.svg?react';
import ProductPlaceholderIcon from '../../assets/icons/kg-product-placeholder.svg?react';
import React from 'react';
import VideoPlaceholderIcon from '../../assets/icons/kg-video-placeholder.svg?react';
import clsx from 'clsx';
import type {SvgIcon} from '../../types/SvgIcon';
import type {UploadError} from '../../context/KoenigComposerContext';

export const PLACEHOLDER_ICONS = {
    image: ImgPlaceholderIcon,
    gallery: GalleryPlaceholderIcon,
    video: VideoPlaceholderIcon,
    audio: AudioPlaceholderIcon,
    file: FilePlaceholderIcon,
    product: ProductPlaceholderIcon
} satisfies Record<string, SvgIcon>;

export type MediaPlaceholderIcon = keyof typeof PLACEHOLDER_ICONS;
export type MediaPlaceholderSize = 'xsmall' | 'small' | 'medium' | 'large';

export const CardText = ({text, type}: {text: string; type?: 'image' | 'button'}) => (
    <span
        className={clsx(
            'text-center font-sans text-sm font-semibold text-grey-800 transition-all group-hover:text-grey-800',
            type === 'button' && 'px-3 py-1'
        )}
        data-kg-card-drag-text
    >
        {text}
    </span>
);

const ButtonContents = ({desc, hasErrors}: {desc?: string; hasErrors: boolean}) => {
    if (hasErrors) {
        return null;
    }
    return <p className="!font-sans !text-[1.3rem] !font-medium text-grey-900">{desc}</p>;
};

const StandardContents = ({desc, hasErrors, icon, size}: {desc?: string; hasErrors: boolean; icon?: MediaPlaceholderIcon; size?: MediaPlaceholderSize}) => {
    if (size === 'xsmall' && hasErrors) {
        return null;
    }

    const Icon = icon ? PLACEHOLDER_ICONS[icon] : null;

    const iconClasses = clsx(
        'shrink-0 opacity-80 transition-all ease-linear hover:scale-105 group-hover:opacity-100',
        size === 'large' && 'size-20 text-grey',
        size === 'small' && 'size-14 text-grey',
        size === 'xsmall' && 'size-5 text-grey-700',
        !['large', 'small', 'xsmall'].includes(size || '') && 'size-16 text-grey',
        (size === 'xsmall' && desc) && 'mr-3'
    );

    const descriptionClasses = clsx(
        'flex min-w-[auto] !font-sans !text-sm !font-normal text-grey-700 opacity-80 transition-all group-hover:opacity-100',
        size === 'xsmall' && '!mt-0',
        size !== 'xsmall' && '!mt-4'
    );

    return <>
        {Icon && <Icon className={iconClasses} />}
        <p className={descriptionClasses}>{desc}</p>
    </>;
};

export interface MediaPlaceholderProps {
    desc?: string;
    icon?: MediaPlaceholderIcon;
    filePicker?: () => void;
    size?: MediaPlaceholderSize;
    type?: 'image' | 'button';
    borderStyle?: 'squared' | 'rounded';
    isDraggedOver?: boolean;
    errors?: UploadError[];
    placeholderRef?: React.Ref<HTMLDivElement>;
    dataTestId?: string;
    errorDataTestId?: string;
    multiple?: boolean;
}

export function MediaPlaceholder({
    desc,
    icon,
    filePicker,
    size,
    type,
    borderStyle = 'squared',
    isDraggedOver,
    errors = [],
    placeholderRef,
    dataTestId = 'media-placeholder',
    errorDataTestId = 'media-placeholder-errors',
    multiple = false,
    ...props
}: MediaPlaceholderProps) {
    const containerClasses = clsx(
        'relative flex h-full items-center justify-center',
        type === 'button' ? 'rounded-lg bg-grey-100' : 'border bg-grey-50',
        size === 'xsmall' && type !== 'button' && 'before:pb-[12.5%] dark:bg-grey-900',
        size !== 'xsmall' && type !== 'button' && 'before:pb-[62.5%] dark:bg-grey-950',
        borderStyle === 'rounded' && type !== 'button' && 'rounded-lg border-grey/20 dark:border-transparent',
        borderStyle !== 'rounded' && type !== 'button' && 'border-grey/20 dark:border-grey/10'
    );

    const buttonClasses = clsx(
        'group flex cursor-pointer select-none items-center justify-center',
        type === 'button' && 'px-3 py-1',
        type !== 'button' && (size === 'xsmall' ? 'size-full p-4' : 'flex-col p-20')
    );

    const errorClasses = clsx(
        'font-sans text-sm font-semibold text-red',
        size !== 'xsmall' && 'mt-3 max-w-[65%]'
    );

    const errorMessages = errors.map(error => (
        <span
            key={error.message}
            className={errorClasses}
            data-testid={errorDataTestId}
        >
            {error.message}
        </span>
    ));

    return (
        <div
            ref={placeholderRef}
            className="not-kg-prose size-full"
            {...props}
            data-testid={dataTestId}
        >
            <div className={containerClasses}>
                {isDraggedOver ? (
                    <CardText text={`Drop ${multiple ? '\'em' : 'it'} like it's hot 🔥`} type={type} />
                ) : (
                    <button
                        className={buttonClasses}
                        name="placeholder-button"
                        type="button"
                        onClick={filePicker}
                    >
                        {type === 'button'
                            ? <ButtonContents desc={desc} hasErrors={errors.length > 0} />
                            : <StandardContents desc={desc} hasErrors={errors.length > 0} icon={icon} size={size} />
                        }

                        {errorMessages}
                    </button>
                )}
            </div>
        </div>
    );
}
