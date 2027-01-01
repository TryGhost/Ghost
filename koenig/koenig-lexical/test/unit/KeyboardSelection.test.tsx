import {KeyboardSelection} from '../../src/components/ui/KeyboardSelection';
import {KeyboardSelectionWithGroups} from '../../src/components/ui/KeyboardSelectionWithGroups';
import {fireEvent, render, screen} from '@testing-library/react';
import {vi} from 'vitest';

describe.each([
    {
        name: 'ungrouped',
        renderSelection: (onSelect: (item: unknown) => void) => (
            <KeyboardSelection
                getItem={() => null}
                items={[]}
                onSelect={onSelect}
            />
        )
    },
    {
        name: 'grouped',
        renderSelection: (onSelect: (item: unknown) => void) => (
            <KeyboardSelectionWithGroups
                getGroup={() => null}
                getItem={() => null}
                groups={[{label: 'Results', items: []}]}
                onSelect={onSelect}
            />
        )
    }
])('KeyboardSelection ($name)', ({renderSelection}) => {
    it('lets Enter fall through when there is no selectable item', () => {
        const onKeyDown = vi.fn();
        const onSelect = vi.fn<(item: unknown) => void>();

        render(
            <div onKeyDown={onKeyDown}>
                <input aria-label="URL" />
                {renderSelection(onSelect)}
            </div>
        );

        fireEvent.keyDown(screen.getByRole('textbox', {name: 'URL'}), {key: 'Enter'});

        expect(onSelect).not.toHaveBeenCalled();
        expect(onKeyDown).toHaveBeenCalledOnce();
        expect(onKeyDown.mock.calls[0][0].defaultPrevented).toBe(false);
    });
});

describe('KeyboardSelectionWithGroups', () => {
    it('consumes Enter when the selected item has no value', () => {
        const onKeyDown = vi.fn();
        const onSelect = vi.fn();
        const placeholderItem = {label: 'Enter URL to create link', value: null};

        render(
            <div onKeyDown={onKeyDown}>
                <input aria-label="URL" />
                <KeyboardSelectionWithGroups
                    getGroup={() => null}
                    getItem={() => null}
                    groups={[{
                        label: 'Results',
                        items: [placeholderItem]
                    }]}
                    onSelect={onSelect}
                />
            </div>
        );

        fireEvent.keyDown(screen.getByRole('textbox', {name: 'URL'}), {key: 'Enter'});

        expect(onSelect).toHaveBeenCalledOnce();
        expect(onSelect).toHaveBeenCalledWith(placeholderItem);
        expect(onKeyDown).not.toHaveBeenCalled();
    });

    it('handles Enter without a selectable item when requested', () => {
        const onEnterWithoutSelection = vi.fn();
        const onKeyDown = vi.fn();
        const onSelect = vi.fn();

        render(
            <div onKeyDown={onKeyDown}>
                <input aria-label="At-link" />
                <KeyboardSelectionWithGroups
                    getGroup={() => null}
                    getItem={() => null}
                    groups={[{label: 'No results found'}]}
                    onEnterWithoutSelection={onEnterWithoutSelection}
                    onSelect={onSelect}
                />
            </div>
        );

        fireEvent.keyDown(screen.getByRole('textbox', {name: 'At-link'}), {key: 'Enter'});

        expect(onEnterWithoutSelection).toHaveBeenCalledOnce();
        expect(onSelect).not.toHaveBeenCalled();
        expect(onKeyDown).not.toHaveBeenCalled();
    });
});

describe.each([
    {
        name: 'ungrouped',
        renderSelection: (onSelect: (item: unknown) => void) => (
            <KeyboardSelection
                getItem={(item, selected) => <div key={item.value} aria-selected={selected} role="option">{item.value}</div>}
                items={[{value: 'first'}, {value: 'second'}]}
                onSelect={onSelect}
            />
        )
    },
    {
        name: 'grouped',
        renderSelection: (onSelect: (item: unknown) => void) => (
            <KeyboardSelectionWithGroups
                getGroup={() => null}
                getItem={(item, selected) => <div key={item.value} aria-selected={selected} role="option">{item.value}</div>}
                groups={[{label: 'Results', items: [{value: 'first'}, {value: 'second'}]}]}
                onSelect={onSelect}
            />
        )
    }
])('KeyboardSelection IME composition ($name)', ({renderSelection}) => {
    it.each([
        {name: 'during composition', init: {isComposing: true}},
        {name: 'confirming composition in Safari', init: {isComposing: false, keyCode: 229}}
    ])('leaves keys to the IME $name', ({init}) => {
        const onSelect = vi.fn<(item: unknown) => void>();

        render(
            <>
                <input aria-label="URL" />
                {renderSelection(onSelect)}
            </>
        );

        const input = screen.getByRole('textbox', {name: 'URL'});

        // fireEvent returns false when the event's default was prevented
        expect(fireEvent.keyDown(input, {key: 'ArrowDown', ...init})).toBe(true);
        expect(screen.getByRole('option', {name: 'first'}).getAttribute('aria-selected')).toBe('true');

        expect(fireEvent.keyDown(input, {key: 'Enter', ...init})).toBe(true);
        expect(onSelect).not.toHaveBeenCalled();

        // keys work as normal once the composition is confirmed
        fireEvent.keyDown(input, {key: 'ArrowDown', keyCode: 40});
        fireEvent.keyDown(input, {key: 'Enter', keyCode: 13});
        expect(onSelect).toHaveBeenCalledOnce();
        expect(onSelect).toHaveBeenCalledWith({value: 'second'});
    });
});
