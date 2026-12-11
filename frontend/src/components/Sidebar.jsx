import { useCallback, useEffect, useId, useRef, useState } from "react";
import { NavLink, matchPath, useLocation } from "react-router-dom";
import {
  BookOpen, Calculator, ClipboardList, Ellipsis, LayoutDashboard, LogOut, Package, PanelLeftClose, PanelLeftOpen,
  Printer, Receipt, ReceiptText, Settings, Store, TrendingUp, Users, UtensilsCrossed, X, ShoppingBasket,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import ConfirmDialog from "./ConfirmDialog";

const ICON_PROPS = { strokeWidth: 1.9, "aria-hidden": true };
const COLLAPSE_KEY = "sb-collapsed";

// Layouts pass a key such as "pos". Anything not listed here is rendered as-is.
const ICONS = {
  // cashier
  pos: <ReceiptText {...ICON_PROPS} />,
  tables: <UtensilsCrossed {...ICON_PROPS} />,
  orders: <ClipboardList {...ICON_PROPS} />,
  printer: <Printer {...ICON_PROPS} />,
  // owner
  dashboard: <LayoutDashboard {...ICON_PROPS} />,
  transactions: <Receipt {...ICON_PROPS} />,
  inventory: <Package {...ICON_PROPS} />,
  menu: <BookOpen {...ICON_PROPS} />,
  costing: <Calculator {...ICON_PROPS} />,
  analytics: <TrendingUp {...ICON_PROPS} />,
  staff: <Users {...ICON_PROPS} />,
  branches: <Store {...ICON_PROPS} />,
  settings: <Settings {...ICON_PROPS} />,

  shopping: <ShoppingBasket {...ICON_PROPS} />
};

// Most links a phone tab bar can hold, counting the "More" tab.
const MAX_TABS = 5;

export default function Sidebar({ sections }) {
  const { logout } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const moreRef = useRef(null);
  const closeRef = useRef(null);
  const titleId = useId();

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? "1" : "0");
    } catch {
      /* storage unavailable, keep in-memory state only */
    }
  }, [collapsed]);

  const allItems = sections.flatMap((s) => s.items);
  const hasMore = allItems.length > MAX_TABS;
  const isOverflow = (item) => hasMore && !item.pinned;

  const overflowSections = sections
    .map((s) => ({ ...s, items: s.items.filter(isOverflow) }))
    .filter((s) => s.items.length > 0);
  const overflowItems = overflowSections.flatMap((s) => s.items);
  const moreActive = overflowItems.some((i) => matchPath({ path: i.to, end: i.end ?? false }, pathname));
  const moreBadge = overflowItems.reduce((n, i) => n + (i.badge || 0), 0);

  const closeSheet = useCallback(() => {
    setOpen(false);
    moreRef.current?.focus();
  }, []);

  // While the sheet is open: Esc closes it, the page behind does not scroll,
  // and it closes by itself if the screen grows to the tablet / desktop layout.
  useEffect(() => {
    if (!open) return undefined;
    const mq = window.matchMedia("(min-width: 48.0625rem)");
    const onWide = (e) => { if (e.matches) setOpen(false); };
    const onKey = (e) => { if (e.key === "Escape") closeSheet(); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    mq.addEventListener("change", onWide);
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      mq.removeEventListener("change", onWide);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, closeSheet]);

  const badgeFor = (item) =>
    item.badge > 0 && (
      <span className="sb-badge" title={`${item.badge} ${item.badgeLabel ?? "alerts"}`}>
        {item.badge > 9 ? "9+" : item.badge}
      </span>
    );

  const handleConfirmLogout = () => {
    setConfirmLogout(false);
    logout();
  };

  const toggleButton = (
    <button
      type="button"
      className="sb-toggle"
      onClick={() => setCollapsed((c) => !c)}
      aria-expanded={!collapsed}
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
    >
      {collapsed ? <PanelLeftOpen size={20} {...ICON_PROPS} /> : <PanelLeftClose size={20} {...ICON_PROPS} />}
    </button>
  );

  return (
    <>
      <nav
        className={`sb${hasMore ? " sb--has-more" : ""}${collapsed ? " sb--collapsed" : ""}`}
        aria-label="Main navigation"
      >
        <div className="sb-list">
          {sections.map((section, i) => (
            <div className="sb-section" key={section.label || i}>
              {i === 0 ? (
                <div className="sb-head">
                  {section.label && <p className="sb-heading">{section.label}</p>}
                  {toggleButton}
                </div>
              ) : (
                section.label && <p className="sb-heading">{section.label}</p>
              )}
              {section.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  title={item.label}
                  className={({ isActive }) =>
                    `sb-item${isActive ? " is-active" : ""}${isOverflow(item) ? " sb-item--overflow" : ""}`
                  }
                >
                  <span className="sb-icon" aria-hidden="true">{ICONS[item.icon] ?? item.icon}</span>
                  <span className={`sb-label${item.mobileLabel ? " sb-label--full" : ""}`}>{item.label}</span>
                  {item.mobileLabel && (
                    <span className="sb-label sb-label--short" aria-hidden="true">{item.mobileLabel}</span>
                  )}
                  {badgeFor(item)}
                </NavLink>
              ))}
            </div>
          ))}

          {hasMore && (
            <button
              ref={moreRef}
              type="button"
              className={`sb-item sb-more${moreActive ? " is-active" : ""}`}
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen(true)}
            >
              <span className="sb-icon" aria-hidden="true"><Ellipsis {...ICON_PROPS} /></span>
              <span className="sb-label">More</span>
              {moreBadge > 0 && <span className="sb-badge">{moreBadge > 9 ? "9+" : moreBadge}</span>}
            </button>
          )}
        </div>

        <div className="sb-footer">
          <button type="button" className="sb-item sb-logout" title="Log out" onClick={() => setConfirmLogout(true)}>
            <span className="sb-icon" aria-hidden="true"><LogOut {...ICON_PROPS} /></span>
            <span className="sb-label">Log out</span>
          </button>
        </div>
      </nav>

      {open && (
        <div className="sb-sheet">
          <button type="button" className="sb-sheet__scrim" aria-label="Close menu" tabIndex={-1} onClick={closeSheet} />
          <div className="sb-sheet__panel" role="dialog" aria-modal="true" aria-labelledby={titleId}>
            <div className="sb-sheet__head">
              <span className="sb-sheet__grip" aria-hidden="true" />
              <h2 className="sb-sheet__title" id={titleId}>More</h2>
              <button ref={closeRef} type="button" className="sb-sheet__close" onClick={closeSheet} aria-label="Close menu">
                <X size={20} aria-hidden="true" />
              </button>
            </div>

            <div className="sb-sheet__body">
              {overflowSections.map((section) => (
                <section className="sb-sheet__group" key={section.label}>
                  {section.label && <h3 className="sb-sheet__heading">{section.label}</h3>}
                  <div className="sb-sheet__grid">
                    {section.items.map((item) => (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end}
                        className={({ isActive }) => `sb-tile${isActive ? " is-active" : ""}`}
                        onClick={() => setOpen(false)}
                      >
                        <span className="sb-tile__icon" aria-hidden="true">{ICONS[item.icon] ?? item.icon}</span>
                        <span className="sb-tile__label">{item.label}</span>
                        {badgeFor(item)}
                      </NavLink>
                    ))}
                  </div>
                </section>
              ))}

              <button
                type="button"
                className="sb-sheet__logout"
                onClick={() => {
                  setOpen(false);
                  setConfirmLogout(true);
                }}
              >
                <LogOut size={18} aria-hidden="true" /> Log out
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmLogout && (
        <ConfirmDialog
          title="Log out?"
          message="Are you sure you want to log out?"
          confirmLabel="Logout"
          cancelLabel="Cancel"
          onConfirm={handleConfirmLogout}
          onCancel={() => setConfirmLogout(false)}
        />
      )}
    </>
  );
}