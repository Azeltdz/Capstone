import { CalendarDays, Clock, Globe, Store } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useMinuteClock } from "../hooks/useMinuteClock";
import { formatClock, formatLongDate, initialsOf } from "../utils/format";
import logo from "../assets/logoClear.png";

const ROLE_LABEL = { owner: "Owner", cashier: "Cashier", kitchen: "Kitchen" }
const ICON_PROPS = { size: 16, strokeWidth: 2, "aria-hidden": true };

export default function Topbar({ branchLabel, showClock = false, showDate = false }) {
  const { user } = useAuth();
  const now = useMinuteClock();
  const isOwner = user?.role === "owner";

  return (
    <header className="tb">
      <div className="tb-left">
        <div className="tb-brand">
          <img
            src={logo}
            alt="Filipee's Bistro"
            className="tb-logo"
          />
        </div>

        <span className="tb-pill tb-pill--branch" title={branchLabel}>
          {isOwner ? <Globe {...ICON_PROPS} /> : <Store {...ICON_PROPS} />}
          <span className="tb-pill-text">{branchLabel}</span>
        </span>

        {showClock && (
          <span className="tb-pill tb-pill--time">
            <Clock {...ICON_PROPS} />
            <time dateTime={now.toISOString()}>{formatClock(now)}</time>
          </span>
        )}

        {showDate && (
          <span className="tb-pill tb-pill--date">
            <CalendarDays {...ICON_PROPS} />
            <time dateTime={now.toISOString()}>{formatLongDate(now)}</time>
          </span>
        )}
      </div>

      <div className="tb-right">
        <div className="tb-user">
          <span className="tb-user-name">{user?.full_name}</span>
          <span className="tb-user-role">{ROLE_LABEL[user?.role] ?? ""}</span>
        </div>
        <span className={`tb-avatar${isOwner ? " tb-avatar--owner" : ""}`} aria-hidden="true">
          {initialsOf(user?.full_name)}
        </span>
      </div>
    </header>
  );
}