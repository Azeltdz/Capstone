import { useState } from "react";
import { useReactToPrint } from "react-to-print";
import toast from "react-hot-toast";
import { loadPrintSettings } from "../utils/printSettings";
import { printNodeDirect, errorText } from "../utils/directPrinter";

export function useReceiptPrinter(contentRef, documentTitle) {
  const [printing, setPrinting] = useState(false);

  const printDialog = useReactToPrint({
    contentRef,
    documentTitle,
    pageStyle: () => {
      const px = contentRef.current?.scrollHeight ?? 0;
      const mm = Math.ceil((px * 25.4) / 96) + 4; // +4mm so the footer clears the cutter
      return `@page { size: 58mm ${mm}mm; margin: 0 5mm; } body { margin: 0; }`;
    },
  });

  async function print() {
    if (printing) return;
    const { method } = loadPrintSettings();
    if (method === "dialog" || !contentRef.current) return printDialog();

    setPrinting(true);
    try {
      await printNodeDirect(contentRef.current);
    } catch (err) {
      toast.error(`${errorText(err)} Opening the print window instead.`);
      printDialog();
    } finally {
      setPrinting(false);
    }
  }

  return { print, printing };
}