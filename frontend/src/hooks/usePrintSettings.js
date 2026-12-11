import { useCallback, useState } from "react";
import { loadPrintSettings, savePrintSettings, PRINT_DEFAULTS } from "../utils/printSettings";

export function usePrintSettings() {
  const [settings, setSettings] = useState(loadPrintSettings);

  const update = useCallback((patch) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      savePrintSettings(next);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    savePrintSettings(PRINT_DEFAULTS);
    setSettings({ ...PRINT_DEFAULTS });
  }, []);

  return { settings, update, reset };
}