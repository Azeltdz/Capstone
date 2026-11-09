import { createRequire } from 'node:module';

// The backend is CommonJS. Loading it through Node's own require (not Vitest's module graph)
// guarantees the app, the helpers and the tests all share ONE copy of every module, such as
// the database pool and the auth cache.
const nativeRequire = createRequire(import.meta.url);

export const requireSrc = (relativePath) => nativeRequire(`../../src/${relativePath}`);
export const requireApp = () => nativeRequire('../../app');
