import { addTable } from '../../utils';
import schema from '../../../schema/schema';

// Throwaway spike: posts as a second metafields resource. Reads the schema rather than freezing a
// copy, as this migration is never meant to ship.
export default addTable('posts_metafield_values', schema.posts_metafield_values);
