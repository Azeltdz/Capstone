const TZ = "Asia/Manila";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const cleanPhone = (s) => {
  let d = s.replace(/\D/g, "");
  if (d.startsWith("63") && d.length > 2) d = `0${d.slice(2)}`;
  return d.slice(0, 11);
};
export const formatPhone = (d = "") => [d.slice(0, 4), d.slice(4, 7), d.slice(7, 11)].filter(Boolean).join(" ");
export const cleanText = (s) => s.replace(/[\u0000-\u001F\u007F<>]/g, "");
export function cleanMoney(s) {
  const c = s.replace(/[^\d.]/g, "");
  const [whole, ...rest] = c.split(".");
  const w = whole.replace(/^0+(?=\d)/, "").slice(0, 5); // no leading zeros: 00000 -> 0, 007 -> 7
  return rest.length ? `${w === "" ? "0" : w}.${rest.join("").slice(0, 2)}` : w;
}

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
export function manilaParts(date) {
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
// Now + minutes, rounded up to the next 5 minutes, as Manila date and time strings
export function inMinutes(m) {
  const d = new Date(Date.now() + m * 60000);
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
  return manilaParts(d);
}
export const toRequestedAt = (date, time) => `${date}T${time}:00+08:00`;

const feeOk = (s) => s !== "" && Number.isFinite(Number(s)) && Number(s) >= 0;

// Fields in the order they appear in the form, top to bottom
const FIELD_ORDER = ["name", "phone", "email", "province", "city", "barangay", "street", "zip", "fee", "when"];
export const firstErrorKey = (errors) => FIELD_ORDER.find((k) => errors[k]);

// Form state -> "12 Rizal St, Adya, Lipa City, Batangas 4217"
export function formatAddress({ street, barangay, city, province, zip }) {
  const line = [street, barangay, city, province].filter((x) => x && String(x).trim()).join(", ");
  return zip ? `${line} ${zip}` : line;
}
// Row saved in delivery_details -> same text
export const formatSavedAddress = (d) =>
  formatAddress({ street: d.street, barangay: d.barangay, city: d.city_municipality, province: d.province, zip: d.zip_code });

export const REQUIRED = "This field is required.";

// Names shown in the "fields to complete" list
export const FIELD_LABELS = {
  name: "Name", phone: "Tel", email: "Email", province: "Province", city: "City / Municipality",
  barangay: "Barangay", street: "Street / House / Building", zip: "Zip code", fee: "Delivery fee", when: "Date and time",
};

export function validateDelivery(v) {
  const e = {};
  const isDelivery = v.fulfilment === "delivery";
  // The name is optional. If it is filled in, it must be at least 2 letters.
  if (v.name.trim() && v.name.trim().length < 2) e.name = "Enter at least 2 letters, or leave it empty.";
  if (!v.phone) e.phone = REQUIRED;
  else if (!/^09\d{9}$/.test(v.phone)) e.phone = "Enter valid Contact numebr (0917 123 4567)";
  if (v.email.trim() && !EMAIL.test(v.email.trim())) e.email = "Enter a valid Email (name@example.com)";
  if (isDelivery) {
    if (!v.province) e.province = REQUIRED;
    if (!v.city) e.city = REQUIRED;
    if (!v.barangay) e.barangay = REQUIRED;
    if (!v.street.trim()) e.street = REQUIRED;
    if (!v.zip) e.zip = REQUIRED;
    else if (!/^\d{4}$/.test(v.zip)) e.zip = "Zip code has 4 digits.";
    if (v.fee === "") e.fee = REQUIRED;
    else if (!feeOk(v.fee)) e.fee = "Enter a peso amount, like 60 or 60.50.";
  }
  const when = Date.parse(toRequestedAt(v.date || "x", v.time || "x"));
  if (!v.date || !v.time) e.when = "Choose a date and time.";
  else if (!Number.isFinite(when)) e.when = "Choose a valid date and time.";
  else if (when < Date.now() - 5 * 60000) e.when = "That time has already passed.";
  else if (when > Date.now() + 30 * 86400000) e.when = "Choose a date within the next 30 days.";
  return e;
}

// Shape sent to the server
export function deliveryPayload(v) {
  const isDelivery = v.fulfilment === "delivery";
  return {
    fulfilment: v.fulfilment,
    phone: v.phone,
    ...(v.email.trim() ? { email: v.email.trim() } : {}),
    ...(isDelivery
      ? {
          province: v.province,
          city_municipality: v.city,
          barangay: v.barangay,
          street: v.street.trim(),
          zip_code: v.zip,
          delivery_fee: Math.round(Number(v.fee) * 100) / 100,
        }
      : {}),
    requested_at: toRequestedAt(v.date, v.time),
  };
}

const whenFmt = new Intl.DateTimeFormat("en-PH", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" });
export const formatRequested = (v) => whenFmt.format(new Date(toRequestedAt(v.date, v.time)));