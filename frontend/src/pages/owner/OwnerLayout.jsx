import { useMemo, useEffect } from "react";
import { Outlet } from "react-router-dom";
import Topbar from "../../components/Topbar";
import Sidebar from "../../components/Sidebar";
import OfflineBanner from "../../components/OfflineBanner";
import { useLowStock } from "../../hooks/useInventory";
import { useSessionSync } from "../../hooks/useSessionSync";

const NAV_SECTIONS = [
  {
    label: "Main",
    items: [
      { to: "/owner", icon: "dashboard", label: "Dashboard", end: true, pinned: true },
      { to: "/owner/transactions", icon: "transactions", label: "Transactions", mobileLabel: "Sales", pinned: true },
      { to: "/owner/inventory", icon: "inventory", label: "Inventory", badgeLabel: "low-stock alerts", pinned: true },
      { to: "/owner/menu", icon: "menu", label: "Menu", pinned: true },
    ],
  },
  {
    label: "Finance",
    items: [
      { to: "/owner/food-costing", icon: "costing", label: "Food Costing" },
      { to: "/owner/analytics", icon: "analytics", label: "Analytics" },
    ],
  },
  {
    label: "Admin",
    items: [
      { to: "/owner/staff", icon: "staff", label: "Staff" },
      { to: "/owner/branches", icon: "branches", label: "Branches" },
      { to: "/owner/settings", icon: "settings", label: "Settings" },
    ],
  },
];

export default function OwnerLayout() {
  useSessionSync();
  const { data: lowStock = [] } = useLowStock("all", { refetchInterval: 60 * 1000 });
  const lowStockCount = lowStock.length;

  useEffect(() => {
    const preload = () => {
      import("./TransactionsView");
      import("./InventoryView");
      import("./MenuView");

      import("./FoodCostingView");
      import("./AnalyticsView");
      import("./StaffView");
      import("./BranchesView");
      import("./SettingsView");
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

  const sections = useMemo(
    () =>
      NAV_SECTIONS.map((section) => ({
        ...section,
        items: section.items.map((item) =>
          item.to === "/owner/inventory" ? { ...item, badge: lowStockCount } : item
        ),
      })),
    [lowStockCount]
  );

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <Topbar branchLabel="All Branches" showDate />
      <OfflineBanner />
      <div className="layout">
        <Sidebar sections={sections} />
        <main id="main" className="content" tabIndex={-1}>
          <Outlet />
        </main>
      </div>
    </>
  );
}