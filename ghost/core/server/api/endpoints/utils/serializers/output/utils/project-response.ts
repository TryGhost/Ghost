import isPlainObject from 'lodash/isPlainObject';
import {
  readableFields,
  type Reader,
  type ResourceType,
} from '../../../../../../auth/policy/read-rules';
import {
  RELATION_RESOURCE_TYPES,
  RESPONSE_RESOURCE_TYPES,
  type ResourceTypes,
} from '../../../resource-types';

type Json = Record<string, unknown>;

function projectResource(resource: unknown, resourceType: ResourceType, reader: Reader) {
  if (!isPlainObject(resource)) {
    return;
  }

  const json = resource as Json;
  const readable = readableFields(reader, resourceType);

  if (readable) {
    for (const field of Object.keys(json)) {
      if (!readable.has(field)) {
        delete json[field];
      }
    }
  }

  projectRelations(json, RELATION_RESOURCE_TYPES[resourceType] ?? {}, reader);
}

function projectRelations(holder: Json, resourceTypes: ResourceTypes, reader: Reader) {
  for (const [key, resourceType] of Object.entries(resourceTypes)) {
    const held = holder[key];

    for (const resource of Array.isArray(held) ? held : [held]) {
      projectResource(resource, resourceType, reader);
    }
  }
}

/**
 * Removes from a serialised response every field its reader may not read. It finds each resource
 * by following the resource type maps down from the root, so a resource is filtered the same
 * wherever it appears in a response. The response is changed in place.
 */
export function projectResponse(response: unknown, reader: Reader): void {
  if (isPlainObject(response)) {
    projectRelations(response as Json, RESPONSE_RESOURCE_TYPES, reader);
  }
}
