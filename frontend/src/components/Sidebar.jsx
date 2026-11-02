import { NavLink } from "react-router-dom";
import { ClipboardList, LogOut, ReceiptText, UtensilsCrossed } from "lucide-react";
import { useAuth } from "../context/AuthContext";

// Layouts pass a key such as "pos". Anything not listed here (e.g. the owner's
// emoji for now) is rendered as-is, so the Owner side keeps working until it is redesigned.
const ICONS = {
  pos: <ReceiptText strokeWidth={1.9} aria-hidden="true" />,
  tables: <UtensilsCrossed strokeWidth={1.9} aria-hidden="true" />,
  orders: <ClipboardList strokeWidth={1.9} aria-hidden="true" />,
};

export default function Sidebar({ sections }) {
  const { logout } = useAuth();

  return (
    <nav className="sb" aria-label="Main navigation">
      <div className="sb-list">
        {sections.map((section, i) => (
          <div className="sb-section" key={section.label || i}>
            {section.label && <p className="sb-heading">{section.label}</p>}
            {section.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={item.label}
                className={({ isActive }) => `sb-item${isActive ? " is-active" : ""}`}
              >
                <span className="sb-icon" aria-hidden="true">
                  {ICONS[item.icon] ?? item.icon}
                </span>
                <span className="sb-label">{item.label}</span>
                {item.badge > 0 && (
                  <span
                    className="sb-badge"
                    title={`${item.badge} ${item.badgeLabel ?? "alerts"}`}
                  >
                    {item.badge > 9 ? "9+" : item.badge}
                  </span>
                )}
              </NavLink>
            ))}
          </div>
        ))}
      </div>

      <div className="sb-footer">
        <button type="button" className="sb-item sb-logout" onClick={() => logout()}>
          <span className="sb-icon" aria-hidden="true">
            <LogOut strokeWidth={1.9} aria-hidden="true" />
          </span>
          <span className="sb-label">Log out</span>
        </button>
      </div>
    </nav>
  );
}