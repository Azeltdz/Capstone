export const PROOF_MAX_BYTES = 8 * 1024 * 1024;
export const PROOF_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function proofError(file) {
  if (!file) return "";
  if (!PROOF_TYPES.includes(file.type)) return "Use a JPG, PNG or WebP photo.";
  if (file.size > PROOF_MAX_BYTES) return "The photo is too large (max 8 MB).";
  return "";
}