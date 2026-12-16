import { createContext } from 'react';

/** ListPage switches to its large-title layout only while a title is mounted. */
type RegisterTitle = () => () => void;

export const PageHeaderLargeTitleContext = createContext<RegisterTitle | null>(null);
