
import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { LoaderCircle } from "lucide-react";

import { AuthProvider } from "./context/AuthContext";
import ProtectedRoute from "./components/ProtectedRoute";

import {
  CASHIER_LOGIN_PATH,
  OWNER_LOGIN_PATH,
  KITCHEN_LOGIN_PATH,
} from "./constants/routes";

import LoginPage from "./pages/LoginPage";

const CashierLayout = lazy(() => import("./pages/cashier/CashierLayout"));
const POSView = lazy(() => import("./pages/cashier/POSView"));
const TablesView = lazy(() => import("./pages/cashier/TablesView"));
const OrdersView = lazy(() => import("./pages/cashier/OrdersView"));
const PrinterSetupView = lazy(() => import("./pages/cashier/PrinterSetupView"));

const OwnerLayout = lazy(() => import("./pages/owner/OwnerLayout"));
const DashboardView = lazy(() => import("./pages/owner/DashboardView"));
const TransactionsView = lazy(() => import("./pages/owner/TransactionsView"));
const InventoryView = lazy(() => import("./pages/owner/InventoryView"));
const MenuView = lazy(() => import("./pages/owner/MenuView"));
const FoodCostingView = lazy(() => import("./pages/owner/FoodCostingView"));
const AnalyticsView = lazy(() => import("./pages/owner/AnalyticsView"));
const StaffView = lazy(() => import("./pages/owner/StaffView"));
const BranchesView = lazy(() => import("./pages/owner/BranchesView"));
const SettingsView = lazy(() => import("./pages/owner/SettingsView"));
const KitchenLayout = lazy(() => import("./pages/kitchen/KitchenLayout"));
const ShoppingListView = lazy(() => import("./pages/kitchen/ShoppingListView"));


function PageLoader() {
  return (
    <div className="page-loader" role="status" aria-live="polite">
      <LoaderCircle className="page-loader-icon" size={28} />
      <span>Loading page...</span>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Suspense fallback={<PageLoader />}>
          <Routes>
            <Route
              path={CASHIER_LOGIN_PATH}
              element={<LoginPage key="cashier" portal="cashier" />}
            />

            <Route
              path={OWNER_LOGIN_PATH}
              element={<LoginPage key="owner" portal="owner" />}
            />

            <Route 
              path={KITCHEN_LOGIN_PATH} 
              element={<LoginPage key="kitchen" portal="kitchen" />} 
            />

            {/* Cashier Portal */}
            <Route
              path="/cashier"
              element={
                <ProtectedRoute allowedRoles={["cashier"]}>
                  <CashierLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="pos" replace />} />
              <Route path="pos" element={<POSView />} />
              <Route path="tables" element={<TablesView />} />
              <Route path="orders" element={<OrdersView />} />
              <Route path="printer" element={<PrinterSetupView />} />
            </Route>

            {/* Kitchen Portal */}
            <Route
              path="/kitchen"
              element={
                <ProtectedRoute allowedRoles={["kitchen"]}>
                  <KitchenLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="inventory" replace />} />
              <Route path="inventory" element={<InventoryView />} />
              <Route path="shopping-list" element={<ShoppingListView />} />
            </Route>

            {/* Owner Portal */}
            <Route
              path="/owner"
              element={
                <ProtectedRoute allowedRoles={["owner"]}>
                  <OwnerLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<DashboardView />} />
              <Route path="transactions" element={<TransactionsView />} />
              <Route path="inventory" element={<InventoryView />} />
              <Route path="menu" element={<MenuView />} />
              <Route path="food-costing" element={<FoodCostingView />} />
              <Route path="analytics" element={<AnalyticsView />} />
              <Route path="staff" element={<StaffView />} />
              <Route path="branches" element={<BranchesView />} />
              <Route path="settings" element={<SettingsView />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </AuthProvider>
    </BrowserRouter>
  );
}
