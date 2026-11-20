import { createRequire } from 'node:module';

// The backend is CommonJS. Loading it through Node's own require (not Vitest's module graph)
// guarantees the app, the helpers and the tests all share ONE copy of every module, such as
// the database pool and the auth cache.
const nativeRequire = createRequire(import.meta.url);

export const requireSrc = (relativePath) => nativeRequire(`../../src/${relativePath}`);

export const requireApp = () => {
  // Replace the real Supabase photo storage BEFORE the app loads (the controller copies these
  // functions when it is loaded). Tests then never talk to the internet.
  const proof = nativeRequire('../../src/services/proofStorage');
  proof.saveProof = async ({ branch_id, order_id }) => `${branch_id}/${order_id}-test.jpg`;
  proof.removeProof = async () => {};
  proof.signedProofUrl = async (p) => `https://example.test/signed/${p}`;
  return nativeRequire('../../app');
};
