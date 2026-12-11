import { useEffect } from "react";
import { Outlet } from "react-router-dom";
import Topbar from "../../components/Topbar";
import Sidebar from "../../components/Sidebar";
import OfflineBanner from "../../components/OfflineBanner";
import { useMyBranch } from "../../hooks/useMyBranch";
import { useSessionSync } from "../../hooks/useSessionSync";

const NAV_SECTIONS = [
  {
    label: "Menu",
    items: [
      { to: "/cashier/pos", icon: "pos", label: "POS" },
      { to: "/cashier/tables", icon: "tables", label: "Tables" },
      { to: "/cashier/orders", icon: "orders", label: "Orders" },
      { to: "/cashier/printer", icon: "printer", label: "Printer" },
    ],
  },
];

export default function CashierLayout() {
  useSessionSync();
  const { branch, isLoading, error } = useMyBranch();

  useEffect(() => {
    const preload = () => {
      import("./TablesView");
      import("./OrdersView");
    };

    const id = window.requestIdleCallback
      ? window.requestIdleCallback(preload)
      : setTimeout(preload, 2000);

    return () => {
      if (window.cancelIdleCallback) {
        window.cancelIdleCallback(id);
      } else {
        clearTimeout(id);
      }
    };
  }, []);

  const branchLabel = isLoading
    ? "Loading…"
    : error
    ? "Branch unavailable"
    : branch
    ? `${branch.branch_name}${branch.is_active ? "" : " (inactive)"}`
    : "No branch assigned";

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Topbar branchLabel={branchLabel} showClock />
      <OfflineBanner />
      <div className="layout">
        <Sidebar sections={NAV_SECTIONS} />
        <main id="main" className="content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </>
  );
}