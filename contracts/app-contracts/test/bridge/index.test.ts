import { describe, expect, expectTypeOf, it } from 'vitest';

import * as bridge from '../../src/bridge/index.ts';
import type { AppExports, HostExports } from '../../src/bridge/index.ts';

describe('the bridge entry point', () => {
  it('exposes the contract and nothing else', () => {
    expect(Object.keys(bridge).sort()).toEqual([
      'APP_ERROR_CODES',
      'APP_PATH_MAX_LENGTH',
      'APP_ROUTES',
      'ARGUMENT_MESSAGES',
      'AppPathSchema',
      'BRIDGE_ERROR_CODES',
      'CONNECT_MESSAGE_TYPE',
      'DEFAULT_INCLUDES',
      'FETCH_BODY_MAX_BYTES',
      'FETCH_METHODS',
      'FETCH_PATH_MAX_LENGTH',
      'FETCH_RESPONSE_STATUS_MAX',
      'FETCH_RESPONSE_STATUS_MIN',
      'FetchRequestSchema',
      'HELLO_MESSAGE_TYPE',
      'HOST_ERROR_CODES',
      'HelloMessageSchema',
      'OVERLAY_FRAME_NAME',
      'OVERLAY_TINTS',
      'OverlayOptionsSchema',
      'POST_FIELD_SCOPES',
      'PathMoveSchema',
      'PlaceSchema',
      'QUERY_PARAMETER_LIMIT',
      'START_TIMEOUT_MS',
      'TITLE_MAX_LENGTH',
      'TitleSchema',
      'checkAdminApiRequest',
      'decodeBridgeError',
      'encodeBridgeError',
      'isConnectMessage',
      'isContainedPath',
      'isFetchResponse',
      'isLayout',
      'isRecord',
      'isReservedRequestHeader',
      'isRoute',
      'isSafeArea',
      'isStartContext',
      'isTheme',
      'methodAllowsBody',
      'normaliseAppPath',
      'readQuery',
      'scopeForField',
      'scopesOpening',
    ]);
  });

  it('only ever exposes calls that return promises', () => {
    type Returns<T> = { [K in keyof T]: T[K] extends (...args: never[]) => infer R ? R : never };
    expectTypeOf<Returns<HostExports>[keyof HostExports]>().toExtend<Promise<unknown>>();
    expectTypeOf<Returns<AppExports>[keyof AppExports]>().toExtend<Promise<unknown>>();
    expectTypeOf<HostExports>().toHaveProperty('fetch');
    expectTypeOf<HostExports>().toHaveProperty('titleChanged');
    expectTypeOf<HostExports>().toHaveProperty('pathChanged');
    expectTypeOf<HostExports>().toHaveProperty('open');
    expectTypeOf<AppExports>().toHaveProperty('start');
    expectTypeOf<AppExports>().toHaveProperty('themeChanged');
    expectTypeOf<AppExports>().toHaveProperty('pathChanged');
    expectTypeOf<AppExports>().toHaveProperty('layoutChanged');
  });
});
