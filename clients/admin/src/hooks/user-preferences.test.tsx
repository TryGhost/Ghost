import { test as baseTest, describe, expect } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { QueryClient } from '@tanstack/react-query';
import {
  useUserPreferences,
  useEditUserPreferences,
  DEFAULT_NAVIGATION_PREFERENCES,
  DEFAULT_ONBOARDING_PREFERENCES,
} from './user-preferences';
import { HttpResponse, http } from 'msw';
import { staffUser } from '@tryghost/test-data';
import { waitForQuerySettled } from '@test-utils/test-helpers';
import { serverFixture } from '@test-utils/fixtures/msw';
import { queryClientFixtures, type TestWrapperComponent } from '@test-utils/fixtures/query-client';
import type {
  UpdateUserRequestBody,
  UsersResponseType,
  User,
} from '@tryghost/admin-x-framework/api/users';
import type { SetupServer } from 'msw/node';

// Constants
const USERS_API_URL = '/ghost/api/admin/users/me/';
const USER_UPDATE_API_URL = '/ghost/api/admin/users/:id/';

const mockUser = staffUser();

// Test fixtures
const fixtures = {
  emptyPreferences: {},
  existingPreferences: {
    existing: 'value',
    shared: 'old',
  },
  newPreferences: {
    shared: 'new',
    additional: 'data',
  },
  singlePreference: {
    setting: 'value',
  },
  defaults: {
    navigation: DEFAULT_NAVIGATION_PREFERENCES,
    onboarding: DEFAULT_ONBOARDING_PREFERENCES,
  },
};

// Setup functions
/**
 * Setup function for testing `useUserPreferences`.
 *
 * This fixture handles the boilerplate of:
 * 1. Mocking the user API response with customizable user data
 * 2. Rendering the hook with the necessary React Query wrapper
 * 3. Waiting for the query to settle (success or error state)
 *
 * This allows tests to focus on asserting behavior rather than setup logic,
 * making test code more ergonomic and readable.
 *
 * @param userOverrides - Partial user data to override the default mock user
 * @returns The renderHook result with the query in a settled state
 */
async function setupQuery(
  server: SetupServer,
  wrapper: TestWrapperComponent,
  userOverrides: Partial<User> = {},
) {
  // Mock the user API endpoint with customizable user data
  server.use(
    http.get(USERS_API_URL, () => {
      return HttpResponse.json({
        users: [
          {
            ...mockUser,
            ...userOverrides,
          },
        ],
      });
    }),
  );

  // Render the hook and wait for it to finish loading
  const { result } = renderHook(() => useUserPreferences(), {
    wrapper,
  });
  await waitForQuerySettled(result);
  return result;
}

/**
 * Setup function for testing `useEditUserPreferences`.
 *
 * This fixture handles the boilerplate of:
 * 1. Mocking both the user GET endpoint (for initial state) and PUT endpoint (for edits)
 * 2. Rendering both the query hook (to read preferences) and mutation hook (to edit them)
 * 3. Waiting for the initial query to settle before tests run
 *
 * This allows edit tests to immediately call `mutation.mutateAsync()` without worrying
 * about setup, making test code more ergonomic and focused on the edit behavior.
 *
 * @param initialUser - Partial user data for the initial state (before mutation)
 * @returns Both query and mutation hook results, ready for testing edits
 */
async function setupEdit(
  server: SetupServer,
  wrapper: TestWrapperComponent,
  queryClient: QueryClient,
  initialUser: Partial<User> = {},
) {
  // Mock both the GET endpoint (for reading preferences) and PUT endpoint (for edits)
  server.use(
    http.get(USERS_API_URL, () => {
      return HttpResponse.json({
        users: [
          {
            ...mockUser,
            ...initialUser,
          },
        ],
      });
    }),
    http.put<{ id: string }, UpdateUserRequestBody, UsersResponseType>(
      USER_UPDATE_API_URL,
      async ({ request }) => {
        const body = await request.json();
        const accessibility = body.users[0]?.accessibility ?? '';
        return HttpResponse.json({
          users: [
            {
              ...mockUser,
              accessibility,
            },
          ],
        });
      },
    ),
  );

  // Render the query hook and wait for initial data to load
  const queryResult = renderHook(() => useUserPreferences(), {
    wrapper,
  });
  await waitForQuerySettled(queryResult.result);

  // Render the mutation hook (ready to call mutateAsync in tests)
  const mutationResult = renderHook(() => useEditUserPreferences(), { wrapper });
  // Mounting it refetches the current user because this fixture has staleTime: 0.
  // Finish that initial read before a save can replace the cached preferences.
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));

  return {
    query: queryResult.result,
    mutation: mutationResult.result,
  };
}

// Test extensions
const queryTest = baseTest.extend<{
  server: SetupServer;
  queryClient: QueryClient;
  wrapper: TestWrapperComponent;
  setup: (userOverrides?: Partial<User>) => ReturnType<typeof setupQuery>;
}>({
  ...serverFixture,
  ...queryClientFixtures,
  setup: async ({ server, wrapper }, provide) => {
    await provide((userOverrides) => setupQuery(server, wrapper, userOverrides));
  },
});

const editTest = baseTest.extend<{
  server: SetupServer;
  queryClient: QueryClient;
  wrapper: TestWrapperComponent;
  setup: (initialUser?: Partial<User>) => ReturnType<typeof setupEdit>;
}>({
  ...serverFixture,
  ...queryClientFixtures,
  setup: async ({ server, wrapper, queryClient }, provide) => {
    await provide((initialUser) => setupEdit(server, wrapper, queryClient, initialUser));
  },
});

describe('useUserPreferences', () => {
  describe('initialization', () => {
    [
      {
        scenario: 'null',
        accessibility: null,
      },
      {
        scenario: 'undefined',
        accessibility: undefined,
      },
      {
        scenario: 'empty string',
        accessibility: '',
      },
    ].forEach(({ scenario, accessibility }) => {
      queryTest(
        `returns object with defaults when accessibility is ${scenario}`,
        async ({ setup }) => {
          const result = await setup({ accessibility });

          expect(result.current.data).toEqual(fixtures.defaults);
        },
      );
    });

    queryTest('parses JSON from accessibility field', async ({ setup }) => {
      const result = await setup({
        accessibility: JSON.stringify(fixtures.existingPreferences),
      });

      expect(result.current.data).toEqual({
        ...fixtures.defaults,
        ...fixtures.existingPreferences,
      });
    });

    queryTest('uses defaults when accessibility contains invalid JSON', async ({ setup }) => {
      const result = await setup({ accessibility: '{invalid json' });

      expect(result.current.isError).toBe(false);
      expect(result.current.data).toEqual(fixtures.defaults);
    });

    queryTest('gracefully handles invalid schema values', async ({ setup }) => {
      const result = await setup({
        accessibility: JSON.stringify({
          onboarding: {
            checklistState: 'unknown',
            completedSteps: 'customize-design',
            startedAt: 'not-a-valid-datetime',
          },
          whatsNew: {
            lastSeenDate: 'not-a-valid-datetime',
          },
        }),
      });

      // Should not error - catches and returns undefined for invalid fields
      expect(result.current.isError).toBe(false);
      expect(result.current.data).toEqual({
        ...fixtures.defaults,
        whatsNew: {
          lastSeenDate: undefined,
        },
      });
    });

    queryTest('parses onboarding startedAt into a date', async ({ setup }) => {
      const result = await setup({
        accessibility: JSON.stringify({
          onboarding: {
            completedSteps: ['customize-design'],
            checklistState: 'started',
            startedAt: '2026-04-30T10:00:00.000Z',
          },
        }),
      });

      expect(result.current.data?.onboarding).toEqual({
        completedSteps: ['customize-design'],
        checklistState: 'started',
        startedAt: new Date('2026-04-30T10:00:00.000Z'),
      });
    });

    describe('nightShift migration', () => {
      [
        { scenario: 'legacy boolean true', value: true, expected: 'dark' },
        { scenario: 'legacy boolean false', value: false, expected: 'light' },
        { scenario: 'dark string', value: 'dark', expected: 'dark' },
        { scenario: 'light string', value: 'light', expected: 'light' },
        { scenario: 'system string', value: 'system', expected: 'system' },
        { scenario: 'invalid value', value: 'invalid', expected: 'light' },
      ].forEach(({ scenario, value, expected }) => {
        queryTest(`parses ${scenario}`, async ({ setup }) => {
          const result = await setup({
            accessibility: JSON.stringify({ nightShift: value }),
          });

          expect(result.current.data?.nightShift).toBe(expected);
        });
      });

      queryTest('omits nightShift when the preference is absent', async ({ setup }) => {
        const result = await setup({
          accessibility: JSON.stringify({}),
        });

        // Absent stays absent so it isn't written back on unrelated saves;
        // the display fallback to "light" lives in useTheme.
        expect(result.current.data?.nightShift).toBeUndefined();
      });

      queryTest('preserves explicit system preference', async ({ setup }) => {
        const result = await setup({
          accessibility: JSON.stringify({ nightShift: 'system' }),
        });

        expect(result.current.data?.nightShift).toBe('system');
      });
    });

    describe('editor body font', () => {
      (['serif', 'sans', 'mono'] as const).forEach((font) => {
        queryTest(`parses ${font}`, async ({ setup }) => {
          const result = await setup({
            accessibility: JSON.stringify({ editor: { bodyFont: font } }),
          });

          expect(result.current.data?.editor?.bodyFont).toBe(font);
        });
      });

      queryTest('drops an unknown font', async ({ setup }) => {
        const result = await setup({
          accessibility: JSON.stringify({ editor: { bodyFont: 'comic-sans' } }),
        });

        // The editor falls back to serif where it reads the preference.
        expect(result.current.data?.editor?.bodyFont).toBeUndefined();
      });
    });

    queryTest('returns undefined when user is not loaded', async ({ server, wrapper }) => {
      server.use(
        http.get(USERS_API_URL, () => {
          return HttpResponse.json({ users: [] });
        }),
      );

      const { result } = renderHook(() => useUserPreferences(), {
        wrapper,
      });

      await waitFor(() => {
        expect(result.current.isFetching).toBe(false);
      });

      expect(result.current.data).toBeUndefined();
    });
  });

  describe('query options', () => {
    queryTest('supports select option to transform data', async ({ server, wrapper }) => {
      server.use(
        http.get(USERS_API_URL, () => {
          return HttpResponse.json({
            users: [
              {
                ...mockUser,
                accessibility: JSON.stringify({
                  navigation: {
                    expanded: { posts: false },
                    menu: { visible: true },
                  },
                  nightShift: 'dark',
                }),
              },
            ],
          });
        }),
      );

      const { result } = renderHook(
        () =>
          useUserPreferences({
            select: (data) => data.navigation,
          }),
        { wrapper },
      );

      await waitForQuerySettled(result);

      expect(result.current.data).toEqual({
        expanded: { posts: false, members: true },
        menu: { visible: true },
      });
    });

    queryTest(
      'keeps previous data during unrelated accessibility updates',
      async ({ server, wrapper }) => {
        server.use(
          http.get(USERS_API_URL, () => {
            return HttpResponse.json({
              users: [
                {
                  ...mockUser,
                  accessibility: JSON.stringify({
                    navigation: DEFAULT_NAVIGATION_PREFERENCES,
                    whatsNew: {
                      lastSeenDate: '2025-01-01T00:00:00.000Z',
                    },
                  }),
                },
              ],
            });
          }),
          http.put<{ id: string }, UpdateUserRequestBody, UsersResponseType>(
            USER_UPDATE_API_URL,
            async ({ request }) => {
              const body = await request.json();

              await new Promise((resolve) => {
                setTimeout(resolve, 25);
              });

              return HttpResponse.json({
                users: [
                  {
                    ...mockUser,
                    accessibility: body.users[0]?.accessibility ?? '',
                  },
                ],
              });
            },
          ),
        );

        const snapshots: Array<ReturnType<typeof useUserPreferences>['data']> = [];

        const { result } = renderHook(
          () => {
            const query = useUserPreferences();
            const mutation = useEditUserPreferences();

            snapshots.push(query.data);

            return { query, mutation };
          },
          { wrapper },
        );

        await waitFor(() => {
          expect(result.current.query.data).toEqual({
            navigation: DEFAULT_NAVIGATION_PREFERENCES,
            onboarding: DEFAULT_ONBOARDING_PREFERENCES,
            whatsNew: {
              lastSeenDate: new Date('2025-01-01T00:00:00.000Z'),
            },
          });
        });

        snapshots.length = 0;

        await act(async () => {
          await result.current.mutation.mutateAsync({
            navigation: {
              expanded: {
                posts: false,
              },
            },
          });
        });

        await waitFor(() => {
          expect(result.current.query.data).toEqual({
            navigation: {
              ...DEFAULT_NAVIGATION_PREFERENCES,
              expanded: {
                ...DEFAULT_NAVIGATION_PREFERENCES.expanded,
                posts: false,
              },
            },
            onboarding: DEFAULT_ONBOARDING_PREFERENCES,
            whatsNew: {
              lastSeenDate: new Date('2025-01-01T00:00:00.000Z'),
            },
          });
        });

        expect(snapshots).not.toContain(undefined);
      },
    );
  });
});

describe('useEditUserPreferences', () => {
  describe('editing preferences', () => {
    editTest('merges new preferences with existing ones', async ({ setup }) => {
      const { query, mutation } = await setup({
        accessibility: JSON.stringify(fixtures.existingPreferences),
      });

      await act(async () => {
        await mutation.current.mutateAsync(fixtures.newPreferences);
      });

      await waitFor(() => {
        expect(query.current.data).toEqual({
          ...fixtures.defaults,
          existing: 'value',
          shared: 'new',
          additional: 'data',
        });
      });
    });

    editTest('creates new accessibility object when none exists', async ({ setup }) => {
      const { query, mutation } = await setup();

      await act(async () => {
        await mutation.current.mutateAsync(fixtures.singlePreference);
      });

      await waitFor(() => {
        expect(query.current.data).toEqual({
          ...fixtures.defaults,
          ...fixtures.singlePreference,
        });
      });
    });

    editTest(
      'leaves the editor font out of a save that does not set it',
      async ({ server, setup }) => {
        const { mutation } = await setup();
        let saved: Record<string, unknown> | undefined;
        server.use(
          http.put<{ id: string }, UpdateUserRequestBody, UsersResponseType>(
            USER_UPDATE_API_URL,
            async ({ request }) => {
              const body = await request.json();
              const accessibility = body.users[0]?.accessibility ?? '{}';
              saved = JSON.parse(accessibility) as Record<string, unknown>;
              return HttpResponse.json({ users: [{ ...mockUser, accessibility }] });
            },
          ),
        );

        await act(async () => {
          await mutation.current.mutateAsync(fixtures.singlePreference);
        });

        expect(saved).toBeDefined();
        expect(saved).not.toHaveProperty('editor');
      },
    );

    editTest(
      'works out an update from the preferences as they are when it runs',
      async ({ setup }) => {
        const { query, mutation } = await setup();
        let seen: unknown;

        await act(async () => {
          // Not awaited in between: the second edit is queued behind the first
          await Promise.all([
            mutation.current.mutateAsync({ navigation: { expanded: { posts: false } } }),
            mutation.current.mutateAsync((current) => {
              seen = current.navigation.expanded.posts;
              return { navigation: { expanded: { members: false } } };
            }),
          ]);
        });

        expect(seen).toBe(false);
        await waitFor(() => {
          expect(query.current.data?.navigation.expanded).toEqual({
            posts: false,
            members: false,
          });
        });
      },
    );

    editTest(
      'sends nothing when the save would store what is already stored',
      async ({ server, setup }) => {
        const { mutation } = await setup();
        const saves: string[] = [];
        server.events.on('request:start', ({ request }) => {
          if (request.method === 'PUT') {
            saves.push(request.url);
          }
        });

        await act(async () => {
          // The second runs after the first, and by then has nothing left to change
          await Promise.all([
            mutation.current.mutateAsync(fixtures.singlePreference),
            mutation.current.mutateAsync((current) =>
              'setting' in current ? {} : fixtures.singlePreference,
            ),
          ]);
        });

        expect(saves).toHaveLength(1);
      },
    );

    editTest('throws error when user is not loaded', async ({ server, wrapper }) => {
      server.use(
        http.get(USERS_API_URL, () => {
          return HttpResponse.json({ users: [] });
        }),
      );

      const { result } = renderHook(() => useEditUserPreferences(), {
        wrapper,
      });

      await expect(
        act(async () => {
          await result.current.mutateAsync(fixtures.singlePreference);
        }),
      ).rejects.toThrow('User is not loaded');
    });
  });

  describe('deep merge behavior', () => {
    editTest(
      'deep merges nested objects while preserving sibling properties',
      async ({ setup }) => {
        const { query, mutation } = await setup({
          accessibility: JSON.stringify({
            navigation: {
              expanded: { posts: false, members: false },
              menu: { visible: true },
            },
            onboarding: {
              completedSteps: ['customize-design'],
              checklistState: 'started',
            },
            nightShift: 'dark',
          }),
        });

        await act(async () => {
          await mutation.current.mutateAsync({
            navigation: { expanded: { posts: true } },
            onboarding: { completedSteps: ['customize-design', 'first-post'] },
          });
        });

        await waitFor(() => {
          expect(query.current.data).toEqual({
            navigation: {
              expanded: { posts: true, members: false },
              menu: { visible: true }, // Preserved
            },
            onboarding: {
              completedSteps: ['customize-design', 'first-post'],
              checklistState: 'started',
            },
            nightShift: 'dark', // Preserved
          });
        });
      },
    );
  });
});
