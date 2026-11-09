import { useState } from "react";
import { AlertTriangle, Eye, EyeOff, Info, KeyRound, LockKeyhole, ShieldCheck } from "lucide-react";
import { changePassword } from "../api/auth";
import heroBg from "../assets/lg-background.jpg"; // use the same hero + logo imports as LoginPage.jsx
import logo from "../assets/logoClear.png";

function PasswordField({ id, label, value, onChange, autoComplete, autoFocus, icon: Icon }) {
  const [show, setShow] = useState(false);
  return (
    <div className="lg-field">
      <label className="lg-sr" htmlFor={id}>{label}</label>
      <div className="lg-control">
        <span className="lg-leading" aria-hidden="true"><Icon size={20} /></span>
        <input
          id={id}
          type={show ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={label}
          autoComplete={autoComplete}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoFocus={autoFocus}
        />
        {value.length > 0 && (
          <button
            type="button"
            className="lg-eye"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? "Hide password" : "Show password"}
            aria-pressed={show}
          >
            {show ? <Eye size={20} aria-hidden="true" /> : <EyeOff size={20} aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
  );
}

// Shown instead of the whole app until a cashier replaces the temporary password the owner gave them.
export default function ForcePasswordChange({ user, onDone, onSignOut }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    if (busy) return;
    if (!current) return setError("Enter the temporary password you were given.");
    if (next.length < 6) return setError("Your new password must be at least 6 characters.");
    if (next !== confirm) return setError("The two new passwords don't match.");
    if (next === current) return setError("Choose a password different from the temporary one.");

    setError("");
    setBusy(true);
    try {
      const data = await changePassword({ current_password: current, new_password: next });
      onDone(data.token, data.user); // the app takes over from here
    } catch (err) {
      setError(err.message || "Couldn't change the password. Try again.");
      setBusy(false);
    }
  }

  return (
    <main className="lg-page" data-portal={user?.role}>
      <div className="lg-card">
        <section className="lg-hero" aria-hidden="true">
          <img className="lg-hero-bg" src={heroBg} alt="" />
          <img className="lg-logo" src={logo} alt="" />
          <p className="lg-tagline">Secure your account to get started.</p>
        </section>

        <form className="lg-panel" onSubmit={handleSubmit} noValidate aria-busy={busy}>
          <header className="lg-head">
            <h1 className="lg-title">
              Choose a <span>new password</span>
            </h1>
            <p className="lg-sub">The owner reset your password. Enter the temporary one, then pick your own.</p>
          </header>

          <PasswordField id="fp-current" label="Temporary password" value={current} onChange={setCurrent} autoComplete="current-password" autoFocus icon={KeyRound} />
          <PasswordField id="fp-new" label="New password" value={next} onChange={setNext} autoComplete="new-password" icon={LockKeyhole} />
          <PasswordField id="fp-confirm" label="Confirm new password" value={confirm} onChange={setConfirm} autoComplete="new-password" icon={ShieldCheck} />

          <p className="lg-hint">
            <Info size={14} aria-hidden="true" /> Use at least 6 characters. You'll use this password from now on.
          </p>

          <div className="lg-status-wrap" data-open={error ? "true" : "false"} aria-live="polite">
            <div className="lg-status-clip">
              {error && (
                <p className="lg-status lg-status--error" role="alert">
                  <AlertTriangle size={20} aria-hidden="true" />
                  <span>{error}</span>
                </p>
              )}
            </div>
          </div>

          <button type="submit" className="lg-submit" disabled={busy}>
            {busy && <span className="lg-spinner" aria-hidden="true" />}
            {busy ? "Saving…" : "Save new password"}
          </button>

          <hr className="lg-divider" />
          <button type="button" className="lg-link" onClick={onSignOut} disabled={busy}>
            Sign out instead
          </button>
        </form>
      </div>
    </main>
  );
}