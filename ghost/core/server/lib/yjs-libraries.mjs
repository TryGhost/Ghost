// Everything in Ghost that works with Yjs documents, loaded as ES modules.
//
// Yjs breaks when a process loads two copies of it, and it ships as both an ES
// module and a CommonJS one, which count as two. Lexical's Yjs binding exists
// only as an ES module, so that is the copy everything has to use. Ghost's
// TypeScript is compiled to CommonJS, where `import 'yjs'` would load the
// other copy; this file is an ES module so that its imports can't.
export * as Y from 'yjs';
export { Hocuspocus } from '@hocuspocus/server';
export { default as crossws } from 'crossws/adapters/node';
