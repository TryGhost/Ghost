import { createRoot } from 'react-dom/client';
import { defaultUnsplashConfig } from '@tryghost/admin-x-framework';
import './index.css';
import { AdminAppRoot } from './app-root.tsx';
import { captureDeliveredSecureKey } from './settings/api';
// SHAPING PROTOTYPE ONLY — never merge (see src/shaping/README.md).
import { applyView } from './shaping/view';
import { installAnalyticsFakes } from './shaping/data/install';
import { mountShapingMenu } from './shaping/mount-menu';

const framework = {
  ghostVersion: '',
  unsplashConfig: defaultUnsplashConfig,
};

// Before the router and Sentry see the address: it may carry a Stripe key.
captureDeliveredSecureKey();
// SHAPING PROTOTYPE ONLY: fake analytics data goes in before the first request
installAnalyticsFakes();
// SHAPING PROTOTYPE ONLY: turns Exploration 3 on (stands in for the Admin 7 Analytics flag)
applyView();
createRoot(document.getElementById('root')!).render(<AdminAppRoot framework={framework} />);
// SHAPING PROTOTYPE ONLY: the prototype menu (Data size)
mountShapingMenu();
