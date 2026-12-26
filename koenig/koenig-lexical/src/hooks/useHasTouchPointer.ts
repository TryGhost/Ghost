import {useSyncExternalStore} from 'react';

// true when any pointer on the device is a touch screen or pen, such as on a
// phone, a tablet or a laptop with a touch screen
const QUERY = '(any-pointer: coarse)';

function subscribe(onChange: () => void) {
    const media = window.matchMedia(QUERY);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
}

function getSnapshot() {
    return window.matchMedia(QUERY).matches;
}

export default function useHasTouchPointer() {
    return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
