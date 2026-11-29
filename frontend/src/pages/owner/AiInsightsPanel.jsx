import { useState } from "react";
import { Activity, AlertTriangle, ArrowRightLeft, ChevronDown, ChevronUp, Package, RefreshCw, Sparkles, TrendingUp } from "lucide-react";
import { format } from "date-fns";
import toast from "react-hot-toast";
import { useInsights, useRegenerateInsights } from "../../hooks/useAnalytics";

const PREVIEW = 5;   // same as the other lists on this page
const MORE_STEP = 5;

const TYPE_META = {
  purchase: { label: "Purchase", Icon: Package },
  transfer: { label: "Transfer", Icon: ArrowRightLeft },
  pace: { label: "Sales pace", Icon: Activity },
  trend: { label: "Trend", Icon: TrendingUp },
};
const PRIORITY = { high: { label: "High", variant: "bad" }, medium: { label: "Medium", variant: "warn" }, low: { label: "Low", variant: "info" } };
const pretty = (k) => k.replace(/_/g, " ");
const show = (v) => (typeof v === "boolean" ? (v ? "yes" : "no") : String(v));

function ShowMore({ total, shown, onChange }) {
  if (total <= PREVIEW) return null;
  return (
    <div className="ana-more">
      {shown < total && (
        <button type="button" className="ui-btn" onClick={() => onChange(Math.min(total, shown + MORE_STEP))}>
          <ChevronDown size={16} aria-hidden="true" /> Show more ({total - shown})
        </button>
      )}
      {shown > PREVIEW && (
        <button type="button" className="ui-btn ui-btn--ghost" onClick={() => onChange(PREVIEW)}>
          <ChevronUp size={16} aria-hidden="true" /> Show less
        </button>
      )}
    </div>
  );
}

export default function AiInsightsPanel({ scope, scopeName, enabled = true }) {
  const [shown, setShown] = useState(PREVIEW);
  const insights = useInsights(scope, { enabled });
  const regenerate = useRegenerateInsights(scope);
  const data = insights.data;
  const ok = data?.status === "ok";
  const unavailable = data?.status === "unavailable" || (insights.error && !data);
  const analyzing = insights.isPending || regenerate.isPending;
  const recs = ok && !analyzing ? data.recommendations : [];

  async function handleRegenerate() {
    try {
      const d = await regenerate.mutateAsync();
      if (d.status !== "ok") toast.error(d.message ?? "AI is unavailable");
      else if (d.note) toast(d.note);
      else { setShown(PREVIEW); toast.success("Insights updated"); }
    } catch (err) {
      toast.error(err.message);
    }
  }

  return (
    <section className="panel ana-panel ai-panel" aria-labelledby="ai-title" aria-busy={insights.isPending}>
      <div className="panel-header-row">
        <h3 className="panel-title panel-title-icon" id="ai-title">
          <span className="panel-icon panel-icon--secondary" aria-hidden="true"><Sparkles size={16} /></span>
          AI insights
          {recs.length > 0 && <span className="panel-count">{recs.length}</span>}
          <span className="panel-chip">{scopeName}</span>
        </h3>
        <button type="button" className="ui-btn ui-btn--sm" onClick={handleRegenerate}
          disabled={regenerate.isPending || insights.isPending}>
          <RefreshCw size={14} className={regenerate.isPending ? "ai-spin" : ""} aria-hidden="true" />
          {regenerate.isPending ? "Thinking…" : "Regenerate"}
        </button>
      </div>

      {analyzing && (
        <div className="ui-state ui-state--compact ai-analyzing" role="status" aria-live="polite">
          <span className="ui-state__icon" aria-hidden="true"><span className="ai-loader" /></span>
          <p className="ui-state__title">Analyzing your data…</p>
          <p className="ui-state__text">
            The AI is reading your sales and stock figures. On the free plan this can take a minute or two. Everything else on this page is ready to use.
          </p>
        </div>
      )}

      {!analyzing && unavailable && (
        <div className="ui-state ui-state--compact" role="status">
          <span className="ui-state__icon" aria-hidden="true"><AlertTriangle size={22} /></span>
          <p className="ui-state__title">AI advice isn't available right now</p>
          <p className="ui-state__text">
            {data?.message ?? insights.error?.message} The rule-based advice below is still up to date.
          </p>
        </div>
      )}

      {!analyzing && ok && (
        <>
          {data.summary && <p className="ai-summary">{data.summary}</p>}
          {recs.length === 0 && <p className="panel-sub">Nothing needs action right now.</p>}

          <ul className="ana-list">
            {recs.slice(0, shown).map((r) => {
              const { label, Icon } = TYPE_META[r.type] ?? TYPE_META.trend;
              const pr = PRIORITY[r.priority] ?? PRIORITY.medium;
              return (
                <li className="ana-item" key={r.ref}>
                  <div className="ana-item__main">
                    <span className="ana-item__title">
                      <Icon size={14} aria-hidden="true" /> {r.title}
                      <span className={`ui-chip ui-chip--${pr.variant}`}>{pr.label}</span>
                      <span className="ui-chip ui-chip--neutral">{label}</span>
                    </span>
                    <span className="ai-action">{r.action}</span>
                    <span className="ana-item__sub">{r.reason}</span>
                    <ul className="ai-facts" aria-label="Figures from your data">
                      {Object.entries(r.facts).map(([k, v]) => (
                        <li className="ai-fact" key={k}><span>{pretty(k)}</span> <strong>{show(v)}</strong></li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ul>
          <ShowMore total={recs.length} shown={shown} onChange={setShown} />

          <div className="ai-foot">
            <p className="ai-foot__note">
              AI-generated from your sales and stock figures. The figures beside each tip come from your system, not the AI.
            </p>
            <p className="ai-foot__meta">
              {data.days_of_data < 7 && <span className="ui-chip ui-chip--warn">Low confidence: under 7 days of data</span>}
              <span>{data.model} · {format(new Date(data.generated_at), "MMM d, h:mm a")}</span>
            </p>
          </div>
        </>
      )}
    </section>
  );
}