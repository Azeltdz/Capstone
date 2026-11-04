import { AlertTriangle, CircleCheck, Minus, TrendingDown, TrendingUp } from "lucide-react";

const TREND_ICON = { up: TrendingUp, down: TrendingDown, flat: Minus, alert: AlertTriangle, ok: CircleCheck };

export default function StatCard({ label, value, change, changeType, trend, icon: Icon, tone = "navy", valueClassName }) {
  const tooltip = typeof value === "string" || typeof value === "number" ? String(value) : undefined;
  const TrendIcon = trend ? TREND_ICON[trend] : null;

  return (
    <div className="stat-card">
      <div className="stat-card__top">
        <span className="stat-label">{label}</span>
        {Icon && (
          <span className={`stat-card__icon stat-card__icon--${tone}`} aria-hidden="true">
            <Icon size={18} />
          </span>
        )}
      </div>
      <span className={`stat-value ${valueClassName || ""}`} title={tooltip}>{value}</span>
      {change && (
        <span className={`stat-change ${changeType || ""}`}>
          {TrendIcon && <TrendIcon size={14} aria-hidden="true" />}
          <span>{change}</span>
        </span>
      )}
    </div>
  );
}