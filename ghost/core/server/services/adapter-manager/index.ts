// Ghost's configured adapter manager is built by bootstrap and registered by
// boot. This module keeps the Core code that looks adapters up here on that
// manager and its cached adapters. Do not add new imports of this module.
// Transitional: exists until its importers receive adapters from boot (PLA-666).
// Delete when no caller imports this re-export.
import { getAdapterManager } from '../../../legacy-registry/adapter-manager';

export default getAdapterManager();
