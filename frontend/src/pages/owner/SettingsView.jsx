// src/pages/owner/SettingsView.jsx
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import toast from "react-hot-toast";
import {
  AlertTriangle, BarChart3, CircleCheck, Package, ReceiptText, RotateCcw, Save, ShieldCheck, Store,
} from "lucide-react";
import { useBranches } from "../../hooks/useBranches";
import {
  useSettings, useUpdateSettings, useSecurityStatus, useReceiptSettings, useUpdateReceiptSettings,
} from "../../hooks/useSettings";
import { ANALYTICS_DEFAULTS, INVENTORY_ALERT_DEFAULTS, RECEIPT_DEFAULTS } from "../../constants/settingsDefaults";

// ---------- Validation (mirrors the backend's express-validator rules) ----------
// Inputs stay strings in the form; converted to numbers only when sending.
const numericString = ({ label, min, max, integer = false }) =>
  z
    .string()
    .trim()
    .min(1, `${label} is required`)
    .refine((v) => Number.isFinite(Number(v)), `${label} must be a number`)
    .refine((v) => !integer || Number.isInteger(Number(v)), `${label} must be a whole number`)
    .refine(
      (v) => Number(v) >= min && (max === undefined || Number(v) <= max),
      max === undefined ? `${label} must be at least ${min}` : `${label} must be between ${min} and ${max}`
    );

const analyticsSchema = z.object({
  moving_average_window: numericString({ label: "Moving average window", min: 1, max: 30, integer: true }),
  trend_threshold: numericString({ label: "Trend threshold", min: 0, max: 100 }),
  anomaly_threshold: numericString({ label: "Anomaly threshold", min: 0, max: 100 }),
  lead_time_days: numericString({ label: "Supplier lead time", min: 0, max: 30, integer: true }),
  safety_stock_days: numericString({ label: "Safety stock", min: 0, max: 30, integer: true }),
});

const inventoryAlertSchema = z.object({
  low_stock_default_kg: numericString({ label: "Low-stock level (kg)", min: 0 }),
  low_stock_default_pcs: numericString({ label: "Low-stock level (pcs)", min: 0 }),
});

const receiptSchema = z.object({
  business_name: z.string().trim().min(1, "Business name is required").max(100, "Keep it under 100 characters"),
  footer_message: z.string().trim().max(200, "Keep it under 200 characters"),
});

// Server value if present, otherwise the default. Guards against a backend that
// hasn't been restarted yet (new keys would be undefined).
function withDefaults(source, defaults) {
  return Object.fromEntries(Object.keys(defaults).map((k) => [k, String(source?.[k] ?? defaults[k])]));
}

// ---------- Small shared pieces (module level, so they aren't recreated every render) ----------
function Section({ id, icon: Icon, tone, title, description, children }) {
  return (
    <section className="set-section" aria-labelledby={id}>
      <div className="set-section__intro">
        <div className="set-section__head">
          <span className={`panel-icon${tone ? ` panel-icon--${tone}` : ""}`} aria-hidden="true"><Icon size={16} /></span>
          <h3 className="set-section__title" id={id}>{title}</h3>
        </div>
        <p className="set-section__text">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Field({ id, label, hint, error, registration, suffix, ...inputProps }) {
  const messageId = `${id}-msg`;
  const describedBy = error || hint ? messageId : undefined;
  return (
    <div className="ui-field">
      <label className="ui-field__label" htmlFor={id}>{label}</label>
      {suffix ? (
        <div className={`ui-affix${error ? " has-error" : ""}`}>
          <input id={id} className="ui-affix__input" aria-invalid={!!error} aria-describedby={describedBy} {...registration} {...inputProps} />
          <span className="ui-affix__suffix">{suffix}</span>
        </div>
      ) : (
        <input id={id} className="ui-input" aria-invalid={!!error} aria-describedby={describedBy} {...registration} {...inputProps} />
      )}
      {error ? (
        <p className="ui-field__error" id={messageId} role="alert">{error}</p>
      ) : hint ? (
        <p className="ui-field__hint" id={messageId}>{hint}</p>
      ) : null}
    </div>
  );
}

function SectionActions({ isDirty, isSaving, saveLabel, onRestore }) {
  return (
    <div className="set-actions">
      <span className={`set-dirty${isDirty ? " is-on" : ""}`} role="status">{isDirty ? "Unsaved changes" : ""}</span>
      <button type="button" className="ui-btn ui-btn--ghost" onClick={onRestore} disabled={isSaving}>
        <RotateCcw size={16} aria-hidden="true" /> Restore defaults
      </button>
      <button type="submit" className="ui-btn ui-btn--primary" disabled={!isDirty || isSaving}>
        <Save size={16} aria-hidden="true" /> {isSaving ? "Saving…" : saveLabel}
      </button>
    </div>
  );
}

function ReceiptPreview({ name, footer, branch }) {
  return (
    <div className="set-preview">
      <p className="set-preview__label">Preview</p>
      <div className="set-receipt" aria-hidden="true">
        <strong className="set-receipt__name">{name.trim() || "Business name"}</strong>
        {branch && <div>{branch}</div>}
        <hr />
        <div className="set-receipt__row"><span>1 × Chicken Adobo</span><span>₱280.00</span></div>
        <div className="set-receipt__row"><span>1 × Iced Tea</span><span>₱60.00</span></div>
        <hr />
        <div className="set-receipt__row set-receipt__row--total"><span>TOTAL</span><span>₱340.00</span></div>
        <hr />
        <div className="set-receipt__footer">{footer.trim() || "Footer message"}</div>
      </div>
    </div>
  );
}

// ---------- Sections ----------
function AnalyticsPanel({ settings }) {
  const update = useUpdateSettings();
  const {
    register, handleSubmit, reset, watch,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(analyticsSchema),
    defaultValues: withDefaults(settings, ANALYTICS_DEFAULTS),
  });

  const trend = watch("trend_threshold");
  const anomaly = watch("anomaly_threshold");

  async function onSubmit(values) {
    try {
      await update.mutateAsync({
        moving_average_window: Number(values.moving_average_window),
        trend_threshold: Number(values.trend_threshold),
        anomaly_threshold: Number(values.anomaly_threshold),
        lead_time_days: Number(values.lead_time_days),
        safety_stock_days: Number(values.safety_stock_days),
      });
      reset(values); // saved values become the new baseline, so the form is clean again
      toast.success("Analytics settings saved");
    } catch (err) {
      toast.error(err.message);
    }
  }

  function handleRestore() {
    // keepDefaultValues: the form shows the defaults but still compares against what's
    // saved, so Save enables and nothing is written until the owner confirms.
    reset(ANALYTICS_DEFAULTS, { keepDefaultValues: true });
    toast("Defaults loaded. Click Save to apply them.");
  }

  return (
    <Section
      id="set-analytics"
      icon={BarChart3}
      title="Analytics"
      description="How sales trends, branch pace flags and purchasing advice are calculated."
    >
      <form className="panel set-card" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="set-group" role="group" aria-labelledby="set-trends-title">
          <h4 className="set-group__title" id="set-trends-title">Demand trends</h4>
          <div className="set-fields">
            <Field
              id="ma-window" label="Moving average window" type="number" inputMode="numeric" step="1" suffix="days"
              hint="How many completed days the analytics use"
              registration={register("moving_average_window")} error={errors.moving_average_window?.message}
            />
            <Field
              id="trend-threshold" label="Trend threshold" type="number" inputMode="decimal" step="any" suffix="%"
              hint={`Change of ±${trend}% = Increasing or Decreasing`}
              registration={register("trend_threshold")} error={errors.trend_threshold?.message}
            />
            <Field
              id="anomaly-threshold" label="Branch anomaly flag" type="number" inputMode="decimal" step="any" suffix="%"
              hint={`Flag a branch if orders drop more than ${anomaly}% vs its usual pace`}
              registration={register("anomaly_threshold")} error={errors.anomaly_threshold?.message}
            />
          </div>
        </div>

        <div className="set-group" role="group" aria-labelledby="set-purchasing-title">
          <h4 className="set-group__title" id="set-purchasing-title">Purchasing</h4>
          <div className="set-fields">
            <Field
              id="lead-time" label="Supplier lead time" type="number" inputMode="numeric" step="1" suffix="days"
              hint="Days between placing an order and receiving it"
              registration={register("lead_time_days")} error={errors.lead_time_days?.message}
            />
            <Field
              id="safety-stock" label="Safety stock" type="number" inputMode="numeric" step="1" suffix="days"
              hint="Extra days of stock kept as a buffer"
              registration={register("safety_stock_days")} error={errors.safety_stock_days?.message}
            />
          </div>
        </div>

        <SectionActions isDirty={isDirty} isSaving={update.isPending} saveLabel="Save changes" onRestore={handleRestore} />
      </form>
    </Section>
  );
}

function InventoryAlertsPanel({ settings }) {
  const update = useUpdateSettings();
  const {
    register, handleSubmit, reset,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(inventoryAlertSchema),
    defaultValues: withDefaults(settings, INVENTORY_ALERT_DEFAULTS),
  });

  async function onSubmit(values) {
    try {
      await update.mutateAsync({
        low_stock_default_kg: Number(values.low_stock_default_kg),
        low_stock_default_pcs: Number(values.low_stock_default_pcs),
      });
      reset(values);
      toast.success("Inventory alert settings saved");
    } catch (err) {
      toast.error(err.message);
    }
  }

  function handleRestore() {
    reset(INVENTORY_ALERT_DEFAULTS, { keepDefaultValues: true });
    toast("Defaults loaded. Click Save to apply them.");
  }

  return (
    <Section
      id="set-inventory"
      icon={Package}
      tone="orange"
      title="Inventory alerts"
      description="The suggested reorder level when adding a new ingredient. Existing items keep their own levels."
    >
      <form className="panel set-card" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div className="set-fields">
          <Field
            id="low-stock-kg" label="Low-stock level, kg ingredients" type="number" inputMode="decimal" step="any" suffix="kg"
            registration={register("low_stock_default_kg")} error={errors.low_stock_default_kg?.message}
          />
          <Field
            id="low-stock-pcs" label="Low-stock level, piece ingredients" type="number" inputMode="decimal" step="any" suffix="pcs"
            registration={register("low_stock_default_pcs")} error={errors.low_stock_default_pcs?.message}
          />
        </div>
        <SectionActions isDirty={isDirty} isSaving={update.isPending} saveLabel="Save changes" onRestore={handleRestore} />
      </form>
    </Section>
  );
}

function ReceiptForm({ branchId, branchName, receipt }) {
  const update = useUpdateReceiptSettings(branchId);
  const {
    register, handleSubmit, reset, watch,
    formState: { errors, isDirty },
  } = useForm({
    resolver: zodResolver(receiptSchema),
    defaultValues: {
      business_name: receipt.business_name ?? RECEIPT_DEFAULTS.business_name,
      footer_message: receipt.footer_message ?? RECEIPT_DEFAULTS.footer_message,
    },
  });

  const name = watch("business_name") ?? "";
  const footer = watch("footer_message") ?? "";

  async function onSubmit(values) {
    try {
      await update.mutateAsync(values);
      reset(values);
      toast.success("Receipt settings saved");
    } catch (err) {
      toast.error(err.message);
    }
  }

  function handleRestore() {
    reset(RECEIPT_DEFAULTS, { keepDefaultValues: true });
    toast("Defaults loaded. Click Save to apply them.");
  }

  return (
    <form className="set-form" onSubmit={handleSubmit(onSubmit)} noValidate>
      <div className="set-split">
        <div className="set-group">
          <Field
            id="receipt-name" label="Business name" hint="Shown at the top of every receipt"
            registration={register("business_name")} error={errors.business_name?.message}
          />
          <Field
            id="receipt-footer" label="Footer message" hint="Shown at the bottom, for example a thank-you note"
            registration={register("footer_message")} error={errors.footer_message?.message}
          />
        </div>
        <ReceiptPreview name={name} footer={footer} branch={branchName} />
      </div>
      <SectionActions isDirty={isDirty} isSaving={update.isPending} saveLabel="Save changes" onRestore={handleRestore} />
    </form>
  );
}

function ReceiptPanel() {
  const { data: branches = [] } = useBranches();
  const activeBranches = branches.filter((b) => b.is_active);
  const [pickedBranch, setPickedBranch] = useState("");
  const branchId = pickedBranch || String(activeBranches[0]?.branch_id ?? "");
  const branchName = activeBranches.find((b) => String(b.branch_id) === branchId)?.branch_name ?? "";

  const { data: receipt, error, refetch } = useReceiptSettings(branchId);

  let body;
  if (activeBranches.length === 0) {
    body = (
      <div className="ui-state ui-state--compact">
        <span className="ui-state__icon" aria-hidden="true"><Store size={22} /></span>
        <p className="ui-state__title">No active branches</p>
        <p className="ui-state__text">Add a branch first, then set its receipt wording here.</p>
      </div>
    );
  } else {
    body = (
      <>
        <div className="ui-field set-branch">
          <label className="ui-field__label" htmlFor="receipt-branch">Branch</label>
          <select id="receipt-branch" className="ui-input" value={branchId} onChange={(e) => setPickedBranch(e.target.value)}>
            {activeBranches.map((b) => (
              <option key={b.branch_id} value={String(b.branch_id)}>{b.branch_name}</option>
            ))}
          </select>
        </div>

        {/* key remounts the form with fresh values whenever the branch changes */}
        {receipt ? (
          <ReceiptForm key={branchId} branchId={branchId} branchName={branchName} receipt={receipt} />
        ) : error ? (
          <div className="ui-state ui-state--error ui-state--compact" role="alert">
            <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
            <p className="ui-state__title">Couldn't load receipt settings</p>
            <p className="ui-state__text">{error.message}</p>
            <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
          </div>
        ) : (
          <div className="ui-skeleton" aria-busy="true" aria-label="Loading receipt settings">
            {Array.from({ length: 2 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
          </div>
        )}
      </>
    );
  }

  return (
    <Section
      id="set-receipt"
      icon={ReceiptText}
      tone="green"
      title="Receipt"
      description="The business name and footer printed on receipts. Set separately for each branch."
    >
      <div className="panel set-card">{body}</div>
    </Section>
  );
}

function SecurityPanel() {
  const { data: items = [], isLoading, error, refetch } = useSecurityStatus();

  let body;
  if (isLoading) {
    body = (
      <div className="ui-skeleton" aria-busy="true" aria-label="Checking security">
        {Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton ui-skeleton__row" />)}
      </div>
    );
  } else if (error) {
    body = (
      <div className="ui-state ui-state--error ui-state--compact" role="alert">
        <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
        <p className="ui-state__title">Couldn't load security status</p>
        <p className="ui-state__text">{error.message}</p>
        <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
      </div>
    );
  } else if (items.length === 0) {
    body = (
      <div className="ui-state ui-state--compact">
        <span className="ui-state__icon" aria-hidden="true"><ShieldCheck size={22} /></span>
        <p className="ui-state__title">No checks reported</p>
        <p className="ui-state__text">The server didn't return any security checks.</p>
      </div>
    );
  } else {
    body = (
      <ul className="set-list">
        {items.map((item) => (
          <li className="set-list__row" key={item.key}>
            <span>{item.label}</span>
            <span className={`ui-chip ${item.ok ? "ui-chip--ok" : "ui-chip--warn"}`}>
              {item.ok ? <CircleCheck size={14} aria-hidden="true" /> : <AlertTriangle size={14} aria-hidden="true" />}
              {item.value}
            </span>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <Section
      id="set-security"
      icon={ShieldCheck}
      tone="purple"
      title="Security"
      description="A read-only check of how accounts and data are protected."
    >
      <div className="panel set-card">{body}</div>
    </Section>
  );
}

// ---------- Page ----------
export default function SettingsView() {
  const { data: settings, isLoading, error, refetch } = useSettings();

  if (isLoading) {
    return (
      <div className="set-page" aria-busy="true" aria-label="Loading settings">
        {Array.from({ length: 3 }, (_, i) => <div key={i} className="skeleton set-skeleton" />)}
      </div>
    );
  }

  if (error && !settings) {
    return (
      <div className="set-page">
        <div className="ui-state ui-state--error" role="alert">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">Couldn't load settings</p>
          <p className="ui-state__text">{error.message}</p>
          <button type="button" className="ui-btn" onClick={() => refetch()}>Try again</button>
        </div>
      </div>
    );
  }

  return (
    <div className="set-page">
      <AnalyticsPanel settings={settings} />
      <InventoryAlertsPanel settings={settings} />
      <ReceiptPanel />
      <SecurityPanel />
    </div>
  );
}