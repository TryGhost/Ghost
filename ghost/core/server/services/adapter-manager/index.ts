// Ghost's configured adapter manager is built by bootstrap and registered by
// boot. This module keeps the Core code that looks adapters up here on that
// manager and its cached adapters until each receives its adapters from boot
// instead (PLA-666). Do not add new imports of this module.
import { getAdapterManager } from '../../../composition/adapter-manager';

export default getAdapterManager();
