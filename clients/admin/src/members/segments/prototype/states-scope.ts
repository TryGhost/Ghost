import { createContext, useContext } from 'react';

/**
 * Prototype only: true inside the UI states page, which shows each state on its own terms, so the
 * prototype menu's switches leave it alone.
 */
export const StatesScopeContext = createContext(false);

export const useInStatesScope = () => useContext(StatesScopeContext);
