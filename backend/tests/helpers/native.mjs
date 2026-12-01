import { createRequire } from 'node:module';

// The backend is CommonJS. Loading it through Node's own require (not Vitest's module graph)
// guarantees the app, the helpers and the tests all share ONE copy of every module, such as
// the database pool and the auth cache.
const nativeRequire = createRequire(import.meta.url);

export const requireSrc = (relativePath) => nativeRequire(`../../src/${relativePath}`);

// A fake Supabase storage. imageStorage.js keeps its real checks (file type, resize to WEBP);
// only the final "send to Supabase" step is replaced, and every call is recorded here.
export const fakeStorage = { uploads: [], removed: [], failUpload: false };
const fakeSupabase = {
  storage: {
    from: (bucket) => ({
      upload: async (objectPath, data, options) => {
        if (fakeStorage.failUpload) return { error: { message: 'simulated storage failure' } };
        fakeStorage.uploads.push({ path: objectPath, data, options });
        return { error: null };
      },
      getPublicUrl: (objectPath) => ({
        data: { publicUrl: `http://127.0.0.1:54321/storage/v1/object/public/${bucket}/${objectPath}` },
      }),
      remove: async (paths) => {
        fakeStorage.removed.push(...paths);
        return { error: null };
      },
    }),
  },
};

export const requireApp = () => {
  // Replace the Supabase library BEFORE any storage code loads, so nothing can reach the internet.
  const supabasePath = nativeRequire.resolve('@supabase/supabase-js');
  nativeRequire.cache[supabasePath] = {
    id: supabasePath, filename: supabasePath, loaded: true,
    exports: { createClient: () => fakeSupabase },
  };

  const proof = nativeRequire('../../src/services/proofStorage');
  proof.saveProof = async ({ branch_id, order_id }) => `${branch_id}/${order_id}-test.jpg`;
  proof.removeProof = async () => {};
  proof.signedProofUrl = async (p) => `https://example.test/signed/${p}`;
  return nativeRequire('../../app');
};
