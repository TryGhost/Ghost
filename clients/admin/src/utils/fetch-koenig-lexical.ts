/**
 * Which Koenig build edits content: the workspace package on the current Lexical,
 * or the copy published before the Lexical upgrade, on Lexical 0.13.1. The
 * `lexicalUpgrade` Labs flag picks one. Remove `legacy` with the flag.
 */
export type KoenigRelease = 'current' | 'legacy';

/**
 * Dynamically loads the Koenig Lexical editor and its stylesheet, which the
 * package ships separately from the module. Each release is its own chunk, so
 * only the one in use is downloaded.
 */
export async function fetchKoenigLexical(release: KoenigRelease): Promise<unknown> {
  if (release === 'legacy') {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const [legacy] = await Promise.all([
      import('@tryghost/koenig-lexical-legacy'),
      import('@tryghost/koenig-lexical-legacy/style.css'),
    ]);
    return legacy;
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const [koenig] = await Promise.all([
    import('@tryghost/koenig-lexical'),
    import('@tryghost/koenig-lexical/style.css'),
  ]);
  return koenig;
}
