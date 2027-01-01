import type React from 'react';

// Returns true when a keydown belongs to an IME composition, e.g. pressing Enter
// to confirm a Japanese conversion, so it shouldn't trigger keyboard shortcuts.
//
// Safari fires `compositionend` before the keydown that confirms the composition,
// so `isComposing` is already false there but `keyCode` is still 229.
export const isImeKeydown = (event: KeyboardEvent | React.KeyboardEvent): boolean => {
    // React's synthetic event doesn't expose `isComposing`
    const nativeEvent = 'nativeEvent' in event ? event.nativeEvent : event;

    return nativeEvent.isComposing || nativeEvent.keyCode === 229;
};
