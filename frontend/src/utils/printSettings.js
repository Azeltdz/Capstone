const KEY = "printer-settings-v2";

export const PRINT_DEFAULTS = {
  method: "dialog",  // "dialog" | "usb" | "bluetooth"
  dots: 384,         // 384 for 58 mm paper, 576 for 80 mm paper
  threshold: 170,    // 0-255. Higher = darker print
  feedLines: 4,      // blank lines after the receipt so it clears the tear bar
};

export function loadPrintSettings() {
  try {
    return { ...PRINT_DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...PRINT_DEFAULTS };
  }
}

export function savePrintSettings(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* storage blocked: settings just won't persist */
  }
}