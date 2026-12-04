// Ghost's configured adapter manager is composed in bootstrap. This re-export
// keeps the Core code that looks adapters up here on the same manager and
// cached adapters until each receives its adapters from bootstrap instead. It
// is the one Core file allowed to import bootstrap (see core-not-bootstrap in
// .dependency-cruiser.cjs). Do not add new imports of this module.
import { provideAdapterManager } from '../../../../bootstrap/adapters';

export default provideAdapterManager();
