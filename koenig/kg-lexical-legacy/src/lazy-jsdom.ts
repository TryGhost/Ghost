// Only htmlToLexical uses jsdom, and loading it takes a few hundred milliseconds,
// so the bundle loads it on the first conversion instead of on require
declare const require: (id: 'jsdom') => typeof import('jsdom');

export class JSDOM {
  constructor(...args: ConstructorParameters<typeof import('jsdom').JSDOM>) {
    const { JSDOM: LoadedJSDOM } = require('jsdom');
    return new LoadedJSDOM(...args);
  }
}
