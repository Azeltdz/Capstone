const { createClient } = require('@supabase/supabase-js');
const sharp = require('sharp');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const BUCKET = process.env.SUPABASE_PROOF_BUCKET || 'payment-proofs';
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

async function saveProof({ branch_id, order_id, buffer }) {
  let jpg;
  try {
    jpg = await sharp(buffer).rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 70, mozjpeg: true }).toBuffer(); // also strips EXIF/GPS data
  } catch {
    throw httpError(400, 'That file is not a valid image');
  }
  const path = `${branch_id}/${order_id}-${Date.now()}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, jpg, { contentType: 'image/jpeg', upsert: false });
  if (error) throw httpError(502, "Couldn't store the photo. Please try again.");
  return path;
}

async function removeProof(path) {
  if (!path) return;
  try { await supabase.storage.from(BUCKET).remove([path]); } catch { /* best effort */ }
}

async function signedProofUrl(path, seconds = 120) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error) throw httpError(502, "Couldn't open the photo");
  return data.signedUrl;
}

module.exports = { saveProof, removeProof, signedProofUrl };