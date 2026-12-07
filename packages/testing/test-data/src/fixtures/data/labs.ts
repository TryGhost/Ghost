/**
 * Labs flags default OFF, except GA flags, which Ghost Core always reports as
 * ON, and flags Ghost's test config pins ON. Both default ON here so tests
 * mirror Core. `settingsResponse` and `configResponse` both merge per-test
 * overrides over this map, so a flag flipped via `{labs}` flips in both places
 * at once (the admin client reads labs from settings AND config).
 */
export const labsDefaults: Record<string, boolean> = {
  selfServeArchives: true,
  // Pinned on in Ghost's test config, so tests run the editor the Lexical upgrade ships
  lexicalUpgrade: true,
  superEditors: false,
  editorExcerpt: false,
  additionalPaymentMethods: false,
};
