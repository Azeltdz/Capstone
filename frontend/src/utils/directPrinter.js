import { loadPrintSettings } from "./printSettings";

const USB_KEY = "direct-printer-usb";
const BT_KEY = "direct-printer-bt";

// Common BLE printer services. NOT verified for the XP-58H, so test on the real printer.
const BT_SERVICES = [
  "000018f0-0000-1000-8000-00805f9b34fb",
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
  "0000ff00-0000-1000-8000-00805f9b34fb",
  "0000ffe0-0000-1000-8000-00805f9b34fb",
  "49535343-fe7d-4ae5-8fa9-9fafd205e455",
];
const BT_CHUNK = 100;  // bytes per Bluetooth write. Lower to 20 if writes fail
const BAND_ROWS = 128; // image rows per ESC/POS raster command

let usb = null; // { device, endpoint }
let bt = null;  // { device, characteristic }

export const usbSupported = () => typeof navigator !== "undefined" && !!navigator.usb;
export const btSupported = () => typeof navigator !== "undefined" && !!navigator.bluetooth;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* ignore */ } };
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

if (usbSupported()) navigator.usb.addEventListener("disconnect", () => { usb = null; });

export function errorText(err) {
  if (err?.name === "NotFoundError") return "No printer was selected.";
  if (err?.name === "SecurityError" || err?.name === "NetworkError") {
    return "Couldn't open the printer. Unplug and replug it, and close any other print app.";
  }
  return err?.message || "Printing failed.";
}

// ---------------- USB ----------------
async function openUsb(device) {
  if (!device.opened) await device.open();
  if (device.configuration === null) await device.selectConfiguration(1);
  for (const iface of device.configuration.interfaces) {
    const alt = iface.alternates.find((a) => a.endpoints.some((e) => e.direction === "out" && e.type === "bulk"));
    if (!alt) continue;
    if (!iface.claimed) await device.claimInterface(iface.interfaceNumber);
    if (alt.alternateSetting !== 0) await device.selectAlternateInterface(iface.interfaceNumber, alt.alternateSetting);
    const out = alt.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
    usb = { device, endpoint: out.endpointNumber };
    return;
  }
  throw new Error("No USB output found on this printer.");
}

// Shows Chrome's device picker. Must run from a tap.
export async function connectUsb() {
  if (!usbSupported()) throw new Error("This browser doesn't support WebUSB. Use Chrome.");
  const device = await navigator.usb.requestDevice({ filters: [] });
  await openUsb(device);
  remember(USB_KEY, JSON.stringify({ v: device.vendorId, p: device.productId }));
  return device.productName || "USB printer";
}

async function reconnectUsb() {
  if (usb?.device.opened) return true;
  try {
    const saved = JSON.parse(recall(USB_KEY) || "null");
    if (!saved || !usbSupported()) return false;
    const known = (await navigator.usb.getDevices()).find((d) => d.vendorId === saved.v && d.productId === saved.p);
    if (!known) return false;
    await openUsb(known);
    return true;
  } catch {
    return false;
  }
}

async function sendUsb(bytes) {
  try {
    for (let i = 0; i < bytes.length; i += 4096) {
      const r = await usb.device.transferOut(usb.endpoint, bytes.slice(i, i + 4096));
      if (r.status !== "ok") throw new Error(`USB transfer ${r.status}`);
    }
  } catch (err) {
    usb = null; // reconnect on the next print
    throw err;
  }
}

// ---------------- Bluetooth (BLE only) ----------------
async function openBluetooth(device) {
  const server = device.gatt.connected ? device.gatt : await device.gatt.connect();
  for (const service of await server.getPrimaryServices()) {
    const chars = await service.getCharacteristics();
    const c = chars.find((x) => x.properties.write || x.properties.writeWithoutResponse);
    if (c) { bt = { device, characteristic: c }; return; }
  }
  throw new Error("No writable Bluetooth channel found on this printer.");
}

export async function connectBluetooth() {
  if (!btSupported()) throw new Error("This browser doesn't support Web Bluetooth. Use Chrome.");
  const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BT_SERVICES });
  await openBluetooth(device);
  remember(BT_KEY, device.id);
  return device.name || "Bluetooth printer";
}

async function ensureBluetooth() {
  if (bt?.device.gatt.connected) return;
  if (bt) { try { await openBluetooth(bt.device); return; } catch { bt = null; } }
  if (navigator.bluetooth?.getDevices) {
    try {
      const id = recall(BT_KEY);
      const known = (await navigator.bluetooth.getDevices()).find((d) => d.id === id);
      if (known) { await openBluetooth(known); return; }
    } catch { /* fall through to the picker */ }
  }
  await connectBluetooth();
}

async function sendBluetooth(bytes) {
  const c = bt.characteristic;
  const noResponse = c.properties.writeWithoutResponse;
  try {
    for (let i = 0; i < bytes.length; i += BT_CHUNK) {
      const part = bytes.slice(i, i + BT_CHUNK);
      if (noResponse) { await c.writeValueWithoutResponse(part); await sleep(15); }
      else await c.writeValueWithResponse(part);
    }
  } catch (err) {
    bt = null;
    throw err;
  }
}

// ---------------- Receipt picture -> ESC/POS ----------------
async function renderNode(node, dots) {
  const { default: html2canvas } = await import("html2canvas");
  node.setAttribute("data-capture", "1");
  let shot;
  try {
    shot = await html2canvas(node, {
      scale: dots / node.offsetWidth,
      backgroundColor: "#ffffff",
      logging: false,
      // The receipt is kept hidden off-screen on the page; show it only inside the copy being drawn.
      onclone: (doc) => {
        const el = doc.querySelector('[data-capture="1"]');
        doc.body.replaceChildren(el);
        doc.body.style.margin = "0";
        el.style.visibility = "visible";
      },
    });
  } finally {
    node.removeAttribute("data-capture");
  }
  const canvas = document.createElement("canvas");
  canvas.width = dots;
  canvas.height = Math.max(1, Math.round((shot.height * dots) / shot.width));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(shot, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function toEscPos(canvas, threshold, feedLines) {
  const { width, height } = canvas;
  const px = canvas.getContext("2d").getImageData(0, 0, width, height).data;
  const wBytes = width >> 3;
  const parts = [Uint8Array.of(0x1b, 0x40)]; // ESC @ : reset the printer
  for (let y0 = 0; y0 < height; y0 += BAND_ROWS) {
    const h = Math.min(BAND_ROWS, height - y0);
    const band = new Uint8Array(8 + wBytes * h);
    band.set([0x1d, 0x76, 0x30, 0x00, wBytes & 255, wBytes >> 8, h & 255, h >> 8]); // GS v 0
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < width; x++) {
        const i = ((y0 + y) * width + x) * 4;
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (lum < threshold) band[8 + y * wBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    parts.push(band);
  }
  parts.push(Uint8Array.of(0x1b, 0x64, feedLines)); // ESC d n : feed n lines
  const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) { bytes.set(p, offset); offset += p.length; }
  return bytes;
}

// Prints a rendered receipt node straight to the printer chosen in Printer setup.
async function runDirect(node) {
  const { method, dots, threshold, feedLines } = loadPrintSettings();
  // Connect first, so the device picker (if needed) still has the tap that started this print.
  if (method === "usb") {
    if (!(await reconnectUsb())) await connectUsb();
  } else {
    await ensureBluetooth();
  }
  const bytes = toEscPos(await renderNode(node, dots), threshold, feedLines);
  if (method === "usb") await sendUsb(bytes);
  else await sendBluetooth(bytes);
}

// One print at a time, so a kitchen ticket and a receipt never mix on the same connection.
let queue = Promise.resolve();
export function printNodeDirect(node) {
  const job = queue.then(() => runDirect(node));
  queue = job.catch(() => {}); // a failed print must not block the next one
  return job;
}