import tables from './schema';
import * as inDevelopment from './in-development';
import { validateSchema as validate } from './validator';
import * as views from './views';
import * as commands from './commands';
import { buildDefaultSettings } from './settings';

// Tests change these before Ghost reads them; see test/utils/test-default-settings.ts
const defaultSettings = buildDefaultSettings();

export { tables, views, commands, inDevelopment, defaultSettings, validate };
