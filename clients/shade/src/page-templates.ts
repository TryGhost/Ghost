// Full page layout templates — assemble patterns into complete route-level structures
export * from './components/page-templates/detail-page';
export * from './components/page-templates/list-page';
export * from './components/page-templates/modal-page';
export {
  PageChromeProvider,
  usePageChrome,
  useResponsivePageChrome,
} from './components/page-templates/large-page-title';
export type { PageChrome } from './components/page-templates/large-page-title';
export { getListPageContentStart } from './lib/list-page-content-start';
