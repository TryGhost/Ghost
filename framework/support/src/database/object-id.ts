import bsonObjectId from 'bson-objectid';
import { z } from 'zod';

// bson-objectid is CommonJS, and its types declare a default export. As native ESM
// the default import is its `module.exports`, which carries the class as `default`.
const ObjectId = bsonObjectId.default;

export const ObjectIdSchema = z.string().refine((value) => ObjectId.isValid(value));
