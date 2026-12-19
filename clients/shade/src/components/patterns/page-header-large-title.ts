import { createContext } from 'react';

/** ListPage switches to its large-title layout only while a title is mounted. */
type RegisterTitle = () => () => void;

export const PageHeaderLargeTitleContext = createContext<RegisterTitle | null>(null);

/** A template can collapse the heading only while both slots are mounted. */
export const ExpandedTitleContext = createContext<{
  breadcrumb: React.RefCallback<HTMLElement>;
  title: React.RefCallback<HTMLDivElement>;
} | null>(null);
