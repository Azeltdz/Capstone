// src/pages/LoginPage.jsx
import { useEffect, useRef, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { homeFor } from "../constants/routes";
import logo from "../assets/logo.png";

const HEADING = { cashier: "Cashier Sign-in", owner: "Owner Sign-in" };

// Notices are not user mistakes, so they are not styled as errors.
const NOTICES = {
  expired: { kind: "info", text: "Session expired. Please sign in again." },
  account: { kind: "warning", text: "Account deactivated. Please contact the owner." },
  branch: { kind: "warning", text: "Branch deactivated. Please contact the owner." },
};

/* ---------- inline icons (no icon library needed) ---------- */
const Icon = ({ children, ...rest }) => (
  <svg
    viewBox="0 0 24 24"
    width="20"
    height="20"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
    {...rest}
  >
    {children}
  </svg>
);

const EyeIcon = () => (
  <Icon>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);
const EyeOffIcon = () => (
  <Icon>
    <path d="M3 3l18 18" />
    <path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a10.6 10.6 0 0 0 4.4-.9" />
    <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
  </Icon>
);
const InfoIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 11v5M12 8h.01" />
  </Icon>
);
const WarnIcon = () => (
  <Icon>
    <path d="M12 3 2 20h20L12 3Z" />
    <path d="M12 10v4M12 17h.01" />
  </Icon>
);
const ErrorIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="9" />
    <path d="M15 9l-6 6M9 9l6 6" />
  </Icon>
);
const LockIcon = () => (
  <Icon width="14" height="14">
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </Icon>
);

const STATUS_ICON = { info: InfoIcon, warning: WarnIcon, error: ErrorIcon };

/* ---------- page ---------- */
export default function LoginPage({ portal = "cashier" }) {
  const { user, login } = useAuth();
  const [searchParams] = useSearchParams();
  const heading = HEADING[portal] ?? HEADING.cashier;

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
    if (portal === "owner") {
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
      setStatus({ kind: "error", text: err.message || "Something went wrong. Try again." });
      setLoading(false);
      requestAnimationFrame(() => passwordRef.current?.select());
    }
  }

  const StatusIcon = status ? STATUS_ICON[status.kind] : null;

  return (
    <main className="lg-page" data-portal={portal}>
      <form className="lg-card" onSubmit={handleSubmit} noValidate aria-busy={loading}>
        <img className="lg-logo" src={logo} alt="Filipee's Bistro Logo" />

        <h1 className="lg-title">{heading}</h1>

        <div className="lg-field">
          <label htmlFor="lg-username">Username</label>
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

        <div className="lg-field">
          <label htmlFor="lg-password">Password</label>
          <div className="lg-password">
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
                {showPassword ? <EyeIcon /> : <EyeOffIcon />}
              </button>
            )}
          </div>
        </div>

        {/* Notice sits right above the button. Always mounted so screen readers announce it. */}
        <div className="lg-status-wrap" data-open={status ? "true" : "false"} aria-live="polite">
          <div className="lg-status-clip">
            {status && (
              <p className={`lg-status lg-status--${status.kind}`} role={hasError ? "alert" : "status"}>
                <StatusIcon />
                <span>{status.text}</span>
              </p>
            )}
          </div>
        </div>

        <button type="submit" className="lg-submit" disabled={loading}>
          {loading && <span className="lg-spinner" aria-hidden="true" />}
          {loading ? "Signing in…" : "Sign in"}
        </button>

        <p className="lg-foot">
          <LockIcon />
          Authorized personnel only
        </p>
      </form>
    </main>
  );
}