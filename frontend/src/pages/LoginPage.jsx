// src/pages/LoginPage.jsx
import { useEffect, useRef, useState } from "react";
import {
  ChefHat,
  CircleX,
  Eye,
  EyeOff,
  Info,
  Lock,
  LogIn,
  TriangleAlert,
  User,
  Utensils,
} from "lucide-react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { homeFor } from "../constants/routes";
import logo from "../assets/logoClear.png";
import heroBg from "../assets/lg-background.jpg";

// The heading is split so the second word can be accented in CSS.
const HEADING = {
  cashier: { lead: "Cashier", accent: "Sign-In" },
  owner: { lead: "Owner", accent: "Sign-In" },
  kitchen: { lead: "Kitchen", accent: "Sign-In" },
};

// Notices are not user mistakes, so they are not styled as errors.
const NOTICES = {
  expired: { kind: "info", text: "Session expired. Please sign in again." },
  account: { kind: "warning", text: "Account deactivated. Please contact the owner." },
  branch: { kind: "warning", text: "Branch deactivated. Please contact the owner." },
};

/* ---------- icons: lucide-react ---------- */
const STATUS_ICON = { info: Info, warning: TriangleAlert, error: CircleX };

/* ---------- page ---------- */
export default function LoginPage({ portal = "cashier" }) {
  const { user, login } = useAuth();
  const [searchParams] = useSearchParams();
  const { lead, accent } = HEADING[portal] ?? HEADING.cashier;
  const heading = `${lead} ${accent}`;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [status, setStatus] = useState(() => NOTICES[searchParams.get("notice")] ?? null);
  const [loading, setLoading] = useState(false);

  const usernameRef = useRef(null);
  const passwordRef = useRef(null);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `${heading} · Filipee's Bistro`;

    let robots;
    if (portal === "owner" || portal === "kitchen") {
      robots = document.createElement("meta");
      robots.name = "robots";
      robots.content = "noindex, nofollow";
      document.head.appendChild(robots);
    }
    return () => {
      document.title = previousTitle;
      robots?.remove();
    };
  }, [portal, heading]);

  if (user) return <Navigate to={homeFor(user.role)} replace />;

  const hasError = status?.kind === "error";

  function clearError() {
    if (hasError) setStatus(null);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;

    if (!username.trim() || !password) {
      setStatus({ kind: "error", text: "Enter your username and password." });
      (!username.trim() ? usernameRef : passwordRef).current?.focus();
      return;
    }

    setStatus(null);
    setLoading(true);
    try {
      await login(username.trim(), password, portal);
    } catch (err) {
      const limited = err.code === "RATE_LIMITED" || /too many failed/i.test(err.message);
      setStatus({
        kind: limited ? "warning" : "error",
        text: limited ? `${err.message} If you're sure of your password, ask the owner to unlock your account.` : err.message,
      });
      setLoading(false);
      requestAnimationFrame(() => passwordRef.current?.select());
    }
  }

  const StatusIcon = status ? STATUS_ICON[status.kind] : null;

  return (
    <main className="lg-page" data-portal={portal}>
      <div className="lg-card">
        {/* Brand side: photo + logo + tagline */}
        <aside className="lg-hero">
          <img className="lg-hero-bg" src={heroBg} alt="" decoding="async" />
          <img className="lg-logo" src={logo} alt="Filipee's Bistro" />
          <p className="lg-tagline">
            Masarap na Mura pa,
            <br />
            Saan ka pa!
          </p>
        </aside>

        {/* Form side */}
        <form className="lg-panel" onSubmit={handleSubmit} noValidate aria-busy={loading}>
          <div className="lg-deco" aria-hidden="true">
            <ChefHat strokeWidth={1.5} />
            <Utensils strokeWidth={1.5} />
          </div>

          <header className="lg-head">
            <h1 className="lg-title">
              {lead} <span>{accent}</span>
            </h1>
            <p className="lg-sub">Welcome back! Please sign in to continue.</p>
          </header>

          <div className="lg-field">
            <label className="lg-sr" htmlFor="lg-username">
              Username
            </label>
            <div className="lg-control">
              <span className="lg-leading">
                <User size={20} aria-hidden="true" />
              </span>
              <input
                ref={usernameRef}
                id="lg-username"
                name="username"
                type="text"
                value={username}
                onChange={(e) => {
                  setUsername(e.target.value);
                  clearError();
                }}
                placeholder="Enter your username"
                autoComplete="username"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                aria-invalid={hasError}
                autoFocus
              />
            </div>
          </div>

          <div className="lg-field">
            <label className="lg-sr" htmlFor="lg-password">
              Password
            </label>
            <div className="lg-control">
              <span className="lg-leading">
                <Lock size={20} aria-hidden="true" />
              </span>
              <input
                ref={passwordRef}
                id="lg-password"
                name="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => {
                  const value = e.target.value;
                  setPassword(value);
                  if (!value) setShowPassword(false);
                  clearError();
                }}
                placeholder="Enter your password"
                autoComplete="current-password"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                aria-invalid={hasError}
              />
              {password.length > 0 && (
                <button
                  type="button"
                  className="lg-eye"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <Eye size={20} aria-hidden="true" /> : <EyeOff size={20} aria-hidden="true" />}
                </button>
              )}
            </div>
          </div>

          {/* Notice sits right above the button. Always mounted so screen readers announce it. */}
          <div className="lg-status-wrap" data-open={status ? "true" : "false"} aria-live="polite">
            <div className="lg-status-clip">
              {status && (
                <p className={`lg-status lg-status--${status.kind}`} role={hasError ? "alert" : "status"}>
                  <StatusIcon size={20} aria-hidden="true" />
                  <span>{status.text}</span>
                </p>
              )}
            </div>
          </div>

          <button type="submit" className="lg-submit" disabled={loading}>
            {loading ? <span className="lg-spinner" aria-hidden="true" /> : <LogIn size={20} aria-hidden="true" />}
            {loading ? "Signing in…" : "Sign in"}
          </button>

          <hr className="lg-divider" />

          <p className="lg-foot">
            <Lock size={14} aria-hidden="true" />
            Authorized personnel only
          </p>
        </form>
      </div>
    </main>
  );
}