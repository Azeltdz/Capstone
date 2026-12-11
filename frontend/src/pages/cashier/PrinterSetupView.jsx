import { useMemo, useRef, useState } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Bluetooth, Check, Plug, Printer, RotateCcw, Usb } from "lucide-react";
import Receipt from "../../components/receipt/Receipt";
import { usePrintSettings } from "../../hooks/usePrintSettings";
import { useReceiptPrinter } from "../../hooks/useReceiptPrinter";
import { btSupported, connectBluetooth, connectUsb, errorText, usbSupported } from "../../utils/directPrinter";

const METHODS = [
  { value: "dialog", label: "Print window", Icon: Printer },
  { value: "usb", label: "USB", Icon: Usb },
  { value: "bluetooth", label: "Bluetooth", Icon: Bluetooth },
];
const PAPER = [[384, "58 mm"], [576, "80 mm"]];
const DARKNESS = [[140, "Lighter"], [170, "Normal"], [190, "Darker"], [210, "Darkest"]];
const FEED = [2, 4, 6, 8];

const makeTestReceipt = () => ({
  business_name: "Your Business", branch: "Test Branch", order_number: 0,
  transaction_at: new Date().toISOString(), cashier: "Test", order_type: "dine-in",
  table_number: 1, customer_name: null, guest_count: 2,
  items: [
    { item_id: 1, item_name: "Sample Coffee", quantity: 2, unit_price: 90, subtotal: 180, note: null },
    { item_id: 2, item_name: "Sample Pastry with a very long name", quantity: 1, unit_price: 65, subtotal: 65, note: "No sugar" },
  ],
  subtotal_amount: 245, vatable_sales: 218.75, vat_amount: 26.25, vat_exempt_sales: 0,
  total_amount: 245, pwd_discount: 0, pwd_name: null, pwd_id_number: null,
  payment_status: "paid", payment_method: "cash", payment_reference: null,
  amount_tendered: 300, change_amount: 55, footer_message: "Thank you! This is a test print.",
});

export default function PrinterSetupView() {
  const { settings, update, reset } = usePrintSettings();
  const testRef = useRef(null);
  const testReceipt = useMemo(makeTestReceipt, []);
  const { print, printing } = useReceiptPrinter(testRef, "Test receipt");
  const [connected, setConnected] = useState("");

  const isUsb = settings.method === "usb";
  const isBt = settings.method === "bluetooth";
  const direct = isUsb || isBt;
  const supported = isUsb ? usbSupported() : isBt ? btSupported() : true;

  function chooseMethod(value) {
    setConnected("");
    update({ method: value });
  }

  async function connect() {
    try {
      const name = isUsb ? await connectUsb() : await connectBluetooth();
      setConnected(name);
      toast.success(`Connected: ${name}`);
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  const num = (key) => (e) => update({ [key]: Number(e.target.value) });

  return (
    <div className="orders-page printer-page">
      <div className="page-head">
        <div className="page-head__text">
          <h2 className="step-label">Printer setup</h2>
          <p className="step-sub">These settings are saved on this tablet only.</p>
        </div>
      </div>

      <section className="printer-card" aria-labelledby="printer-method">
        <h3 className="dd-section__title" id="printer-method">Print method</h3>
        <div className="orders-tabs printer-tabs" role="radiogroup" aria-label="Print method">
          {METHODS.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={settings.method === value}
              className="orders-tabs__tab"
              onClick={() => chooseMethod(value)}
            >
              <Icon size={16} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>

        {!supported && (
          <p className="notice notice--error" role="alert">
            <AlertTriangle size={18} aria-hidden="true" />
            This browser doesn't support {isUsb ? "WebUSB" : "Web Bluetooth"}. Open the app in Chrome.
          </p>
        )}
        {settings.method === "dialog" && (
          <p className="notice notice--info">Uses the Android print window. Pick the printer there each time.</p>
        )}
        {isUsb && (
          <p className="notice notice--info">Plug the printer into the tablet with an OTG cable, then tap Connect printer.</p>
        )}
        {isBt && (
          <p className="notice notice--warn">
            Works only if the printer uses Bluetooth Low Energy. If the XP-58H doesn't appear in the picker, use the print window.
          </p>
        )}
        {connected && (
          <p className="notice notice--info" role="status">
            <Check size={18} aria-hidden="true" /> Connected: {connected}
          </p>
        )}
      </section>

      {direct && (
        <section className="printer-card" aria-labelledby="printer-quality">
          <h3 className="dd-section__title" id="printer-quality">Paper and print quality</h3>

          <div className="cart-field">
            <label className="cart-field__label" htmlFor="printer-paper">Paper width</label>
            <select id="printer-paper" className="orders-select" value={settings.dots} onChange={num("dots")}>
              {PAPER.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>

          <div className="cart-field">
            <label className="cart-field__label" htmlFor="printer-dark">
              Darkness <span className="cart-field__hint">Raise it if the print is too light</span>
            </label>
            <select id="printer-dark" className="orders-select" value={settings.threshold} onChange={num("threshold")}>
              {DARKNESS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </div>

          <div className="cart-field">
            <label className="cart-field__label" htmlFor="printer-feed">
              Blank lines after the receipt <span className="cart-field__hint">So the paper clears the tear bar</span>
            </label>
            <select id="printer-feed" className="orders-select" value={settings.feedLines} onChange={num("feedLines")}>
              {FEED.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        </section>
      )}

      <div className="printer-actions">
        {direct && (
          <button type="button" className="orders-btn" disabled={!supported} onClick={connect}>
            <Plug size={16} aria-hidden="true" /> Connect printer
          </button>
        )}
        <button type="button" className="orders-btn orders-btn--primary" disabled={printing} onClick={() => print()}>
          <Printer size={16} aria-hidden="true" /> {printing ? "Printing…" : "Print test receipt"}
        </button>
        <button type="button" className="orders-btn" onClick={() => { setConnected(""); reset(); }}>
          <RotateCcw size={16} aria-hidden="true" /> Reset
        </button>
      </div>

      <div style={{ position: "absolute", left: -9999, top: 0, visibility: "hidden" }}>
        <Receipt ref={testRef} receipt={testReceipt} />
      </div>
    </div>
  );
}