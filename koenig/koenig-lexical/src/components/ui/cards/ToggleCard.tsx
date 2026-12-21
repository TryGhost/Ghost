import ArrowDownIcon from '../../../assets/icons/kg-toggle-arrow.svg?react';
import KoenigCardField from '../../KoenigCardField';
import PropTypes from 'prop-types';
import {ReadOnlyOverlay} from '../ReadOnlyOverlay';

export function ToggleCard({
    contentPlaceholder = 'Collapsible content',
    headingPlaceholder = 'Toggle header',
    isEditing = false
}) {
    return (
        <>
            <div className='rounded-md border border-grey/40 px-6 py-4 dark:border-grey/30'>
                <div className='flex cursor-text items-start justify-between'>
                    <div className="mr-2 w-full">
                        <KoenigCardField
                            autoFocus={true}
                            name="heading"
                            placeholderClassName={'!font-heading !text-2xl !leading-[1.1] !font-bold !tracking-tight text-black dark:text-grey-50 opacity-40'}
                            placeholderText={headingPlaceholder}
                            textClassName={'koenig-lexical-heading heading-xsmall whitespace-normal text-black dark:text-grey-50 opacity-100'}
                        />
                    </div>
                    <div className='z-20 !mt-[-1px] ml-auto flex size-8 shrink-0 items-center justify-center'>
                        <ArrowDownIcon className={'size-4 stroke-2 text-grey-400 dark:text-grey/30'} />
                    </div>
                </div>
                <div className={'!mt-2 w-full'}>
                    <KoenigCardField
                        name="content"
                        placeholderClassName={'font-body text-body font-normal !leading-[var(--kg-font-body-line-height,1.6em)] text-grey-900 dark:text-grey-100 opacity-40'}
                        placeholderText={contentPlaceholder}
                        textClassName={'whitespace-normal font-body text-body font-normal text-grey-900 dark:text-grey-100 opacity-100'}
                    />
                </div>
            </div>
            {!isEditing && <ReadOnlyOverlay />}
        </>
    );
}

ToggleCard.propTypes = {
    contentPlaceholder: PropTypes.string,
    headingPlaceholder: PropTypes.string,
    isEditing: PropTypes.bool
};
