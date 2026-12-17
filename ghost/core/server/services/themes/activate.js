const debug = require('@tryghost/debug')('themes');

const errors = require('@tryghost/errors');
const logging = require('@tryghost/logging');
const tpl = require('@tryghost/tpl');

const activator = require('./activation-bridge');
const list = require('./list');
const themeLoader = require('./loader');
const validate = require('./validate');

const messages = {
  activeThemeIsMissing: 'The currently active theme "{theme}" is missing.',
  casperFallback:
    'The active theme "casper" is missing and Ghost no longer bundles it, so "source" is now active. Install Casper from Settings, Design to use it again.',
  themeCannotBeActivated:
    '{themeName} cannot be activated because it was not found in the theme directory.',
};

// Ghost 7 no longer bundles Casper, so a site can lose it when its theme was a link into
// an older install. Writing the same value is safe if two processes boot together.
async function fallBackToSource(setActiveTheme) {
  if (!setActiveTheme) {
    return false;
  }
  try {
    await setActiveTheme('source');
  } catch (err) {
    logging.error(err);
    return false;
  }
  logging.warn(tpl(messages.casperFallback));
  return true;
}

module.exports.loadAndActivate = async (themeName, options = {}) => {
  debug('loadAndActivate', themeName);
  try {
    // Just read the active theme for now
    const loadedTheme = await themeLoader.loadOneTheme(themeName);
    // Validate
    // @NOTE: this is now the only usage of check, rather than checkSafe...
    const checkedTheme = await validate.check(themeName, loadedTheme, {
      skipChecks: options.skipChecks,
    });

    if (!validate.canActivate(checkedTheme)) {
      logging.error(
        validate.getThemeValidationError('activeThemeHasFatalErrors', themeName, checkedTheme),
      );
    } else if (checkedTheme.results.error.length) {
      // CASE: inform that the theme has errors, but not fatal (theme still works)
      logging.warn(
        validate.getThemeValidationError('activeThemeHasErrors', themeName, checkedTheme),
      );
    }

    await activator.activateFromBoot(themeName, loadedTheme, checkedTheme);
  } catch (err) {
    if (
      err instanceof errors.NotFoundError &&
      themeName === 'casper' &&
      (await fallBackToSource(options.setActiveTheme))
    ) {
      return module.exports.loadAndActivate('source', options);
    }

    if (err instanceof errors.NotFoundError) {
      // CASE: active theme is missing, we don't want to exit because the admin panel will still work
      err.message = tpl(messages.activeThemeIsMissing, { theme: themeName });
    }

    // CASE: theme threw an odd error, we don't want to exit because the admin panel will still work
    // This is the absolute catch-all, at this point, we do not know what went wrong!
    logging.error(err);
  }
};

module.exports.activate = async (themeName) => {
  const loadedTheme = list.get(themeName);

  if (!loadedTheme) {
    throw new errors.ValidationError({
      message: tpl(messages.themeCannotBeActivated, { themeName }),
      errorDetails: themeName,
    });
  }

  // Validate
  const checkedTheme = await validate.checkSafe(themeName, loadedTheme);
  // Activate
  await activator.activateFromAPI(themeName, loadedTheme, checkedTheme);
  // Return the theme errors
  return validate.getErrorsFromCheckedTheme(checkedTheme);
};
