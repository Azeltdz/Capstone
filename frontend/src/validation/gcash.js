export const GCASH_REF_LENGTH = 13;

// Keep digits only (so pasting "1234 567 890123" or "1234-567-890123" works) and stop at 13.
export const cleanGcashRef = (text) => String(text ?? "").replace(/\D/g, "").slice(0, GCASH_REF_LENGTH);
// 1234567890123 -> "1234 567 890123" (also works on a partly typed number)
export const formatGcashRef = (digits) =>
  [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7, 13)].filter(Boolean).join(" ");

export const isValidGcashRef = (digits) => /^[0-9]{13}$/.test(digits);

export function gcashRefError(digits) {
  if (!digits) return "Enter the 13-digit GCash Reference number.";
  if (digits.length < GCASH_REF_LENGTH) return `The Reference number needs 13 digits (${GCASH_REF_LENGTH - digits.length} left).`;
  return "";
}

// GCash can be recorded by reference number or by a receipt photo.
export function isGcashProofReady(proofMode, refInput, proofFile) {
  return proofMode === "photo" ? Boolean(proofFile) : isValidGcashRef(refInput);
}

export function buildGcashBody(proofMode, refInput) {
  return proofMode === "photo"
    ? { payment_method: "gcash", proof_method: "photo" }
    : { payment_method: "gcash", proof_method: "reference", payment_reference: refInput };
}