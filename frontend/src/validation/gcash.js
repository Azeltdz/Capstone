export const GCASH_REF_LENGTH = 13;

// Keep digits only (so pasting "1234 567 890123" or "1234-567-890123" works) and stop at 13.
export const cleanGcashRef = (text) => String(text ?? "").replace(/\D/g, "").slice(0, GCASH_REF_LENGTH);
// 1234567890123 -> "1234 567 890123" (also works on a partly typed number)
export const formatGcashRef = (digits) =>
  [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7, 13)].filter(Boolean).join(" ");

export const isValidGcashRef = (digits) => /^[0-9]{13}$/.test(digits);

export function gcashRefError(digits) {
  if (!digits) return "Enter the 13-digit GCash reference number.";
  if (digits.length < GCASH_REF_LENGTH) return `The reference number needs 13 digits (${digits.length} so far).`;
  return "";
}