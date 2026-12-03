// React 18 doesn't support the inert prop. In React 19, replace these spreads with inert={value}.
export const inertProps = (inert: boolean) => ({ inert: inert ? '' : undefined }) as object;
