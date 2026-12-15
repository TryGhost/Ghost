import { existsSync } from 'node:fs';

// load environment variables from .env file
if (existsSync('.env')) {
  process.loadEnvFile();
}

// Simple config object with just the values
export const appConfig = {
  baseURL: process.env.GHOST_BASE_URL || 'http://localhost:2368',

  auth: {
    storageFile: 'playwright/.auth/user.json',
  },
  debugLogs: process.env.E2E_DEBUG_LOGS === 'true' || process.env.E2E_DEBUG_LOGS === '1',
};
