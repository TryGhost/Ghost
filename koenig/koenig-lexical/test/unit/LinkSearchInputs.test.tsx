import KoenigComposerContext, {defaultKoenigComposerContext} from '../../src/context/KoenigComposerContext';
import {LinkInputWithSearch} from '../../src/components/ui/LinkInputWithSearch';
import {UrlSearchInput} from '../../src/components/ui/UrlSearchInput';
import {fireEvent, render, screen} from '@testing-library/react';
import {vi} from 'vitest';

const searchLinks = async () => [];

describe.each([
    {
        name: 'LinkInputWithSearch',
        renderInput: (onSubmit: (value: string) => void) => (
            <KoenigComposerContext.Provider value={{...defaultKoenigComposerContext, cardConfig: {searchLinks}}}>
                <LinkInputWithSearch cancel={() => {}} href="にほん" update={onSubmit} />
            </KoenigComposerContext.Provider>
        )
    },
    {
        name: 'UrlSearchInput',
        renderInput: (onSubmit: (value: string) => void) => (
            <UrlSearchInput
                dataTestId="bookmark-url"
                handleClose={() => {}}
                handlePasteAsLink={() => {}}
                handleRetry={() => {}}
                handleUrlChange={() => {}}
                handleUrlSubmit={onSubmit}
                hasError={false}
                isLoading={false}
                placeholder=""
                searchLinks={searchLinks}
                value="にほん"
            />
        )
    }
])('$name', ({renderInput}) => {
    it.each([
        {name: 'during composition', init: {isComposing: true}},
        {name: 'confirming composition in Safari', init: {isComposing: false, keyCode: 229}}
    ])('only submits on Enter outside of an IME composition ($name)', ({init}) => {
        const onSubmit = vi.fn<(value: string) => void>();
        render(renderInput(onSubmit));
        const input = screen.getByRole('textbox');

        fireEvent.keyDown(input, {key: 'Enter', ...init});
        expect(onSubmit).not.toHaveBeenCalled();

        fireEvent.keyDown(input, {key: 'Enter', keyCode: 13});
        expect(onSubmit).toHaveBeenCalledOnce();
        expect(onSubmit).toHaveBeenCalledWith('にほん');
    });
});
