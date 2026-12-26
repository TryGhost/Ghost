import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useSavedViewOrder } from './use-saved-view-order';

const view = (name: string) => ({ key: name, name, to: name, isActive: false });

describe('useSavedViewOrder', () => {
  it('lists a view added while an order is being saved after the others', () => {
    const { result, rerender } = renderHook(
      ({ saved }) => useSavedViewOrder(saved, () => new Promise(() => {})),
      { initialProps: { saved: ['A', 'B', 'C'].map(view) } },
    );
    const listed = () => result.current.views.map(({ name }) => name);

    act(() => result.current.move('C', 'A'));
    expect(listed()).toEqual(['C', 'A', 'B']);

    rerender({ saved: ['A', 'B', 'C', 'D'].map(view) });
    expect(listed()).toEqual(['C', 'A', 'B', 'D']);
  });
});
