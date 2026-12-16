import { reactAppConfig } from '@internal/cfg-eslint-react';

export default reactAppConfig({
  reactRefresh: false, // portal is bundled as UMD for theme distribution
  i18next: true,
  ignores: ['umd/**/*', 'dist/**/*'],
});
