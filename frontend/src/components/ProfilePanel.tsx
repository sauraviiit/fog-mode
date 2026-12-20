import { useEffect, useState } from "react";
import { subscribeAlertEmail } from "../services/apiClient";
import type { UserPreferences } from "../services/storageService";

interface Props {
  prefs: UserPreferences;
  apiConfigured: boolean;
  onUpdatePrefs: (next: UserPreferences) => void;
}

export function ProfilePanel({ prefs, apiConfigured, onUpdatePrefs }: Props) {
  const [showLoginForm, setShowLoginForm] = useState(false);
  const [loginName, setLoginName] = useState(prefs.displayName);
  const [primaryEmail, setPrimaryEmail] = useState(prefs.primaryContact);
  const [backupEmail, setBackupEmail] = useState(prefs.backupContact);

  const [subBusy, setSubBusy] = useState<"primary" | "backup" | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    setLoginName(prefs.displayName);
    setPrimaryEmail(prefs.primaryContact);
    setBackupEmail(prefs.backupContact);
  }, [prefs.displayName, prefs.primaryContact, prefs.backupContact]);

  function handleGuestEnter() {
    setErrMsg(null);
    setFeedback(null);
    onUpdatePrefs({
      ...prefs,
      profileMode: "guest",
      displayName: prefs.displayName || "Guest",
    });
  }

  function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = loginName.trim();
    if (!cleanName && !primaryEmail.trim()) {
      setErrMsg("Enter your name or email to login.");
      return;
    }
    setErrMsg(null);
    setFeedback(null);
    onUpdatePrefs({
      ...prefs,
      profileMode: "login",
      displayName: cleanName || primaryEmail.trim().split("@")[0] || "Passenger",
      primaryContact: primaryEmail.trim(),
    });
    setShowLoginForm(false);
  }

  async function handleSubscribe(role: "primary" | "backup") {
    const email = (role === "primary" ? primaryEmail : backupEmail).trim();
    if (!email) {
      setErrMsg(`Enter ${role === "primary" ? "primary" : "family"} email first.`);
      return;
    }
    setSubBusy(role);
    setErrMsg(null);
    setFeedback(null);
    try {
      onUpdatePrefs({
        ...prefs,
        primaryContact: primaryEmail.trim(),
        backupContact: backupEmail.trim(),
      });
      const res = await subscribeAlertEmail(email, role);
      setFeedback(res.message);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : "Failed to subscribe email");
    } finally {
      setSubBusy(null);
    }
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setErrMsg(null);
    onUpdatePrefs({
      ...prefs,
      displayName: loginName.trim() || prefs.displayName,
      primaryContact: primaryEmail.trim(),
      backupContact: backupEmail.trim(),
    });
    setFeedback("Saved alert email profile.");
  }

  function handleSwitchProfile() {
    setErrMsg(null);
    setFeedback(null);
    setShowLoginForm(false);
    onUpdatePrefs({ ...prefs, profileMode: null });
  }

  // Screen 1: Entry Choice (LOGIN vs GUEST PROFILE)
  if (!prefs.profileMode) {
    return (
      <section className="family-alert-card entry" aria-label="Family Alert Entry">
        <div className="family-title-pill">FAMILY ALERT</div>

        {!showLoginForm ? (
          <div className="family-entry-buttons">
            <button
              type="button"
              className="family-choice-btn"
              onClick={() => {
                setErrMsg(null);
                setShowLoginForm(true);
              }}
            >
              LOGIN
            </button>
            <button
              type="button"
              className="family-choice-btn"
              onClick={handleGuestEnter}
            >
              GUEST PROFILE
            </button>
          </div>
        ) : (
          <form className="family-login-form" onSubmit={handleLoginSubmit}>
            <input
              type="text"
              placeholder="Your Name"
              value={loginName}
              onChange={(e) => setLoginName(e.target.value)}
            />
            <input
              type="email"
              placeholder="Your Email (optional)"
              value={primaryEmail}
              onChange={(e) => setPrimaryEmail(e.target.value)}
            />
            {errMsg && <p className="family-err">{errMsg}</p>}
            <div className="family-login-actions">
              <button type="submit" className="family-choice-btn">
                CONTINUE
              </button>
              <button
                type="button"
                className="family-link-btn"
                onClick={() => {
                  setErrMsg(null);
                  setShowLoginForm(false);
                }}
              >
                Back
              </button>
            </div>
          </form>
        )}
      </section>
    );
  }

  // Screen 2: FAMILY ALERT — Alert Emails + SUB + SAVE
  return (
    <section className="family-alert-card" aria-label="Family Alert Emails">
      <div className="family-card-top">
        <div className="family-title-pill">FAMILY ALERT</div>
        <button
          type="button"
          className="family-link-btn"
          onClick={handleSwitchProfile}
        >
          Switch
        </button>
      </div>

      <div className="family-teal-bar">
        <span>
          {prefs.profileMode === "guest"
            ? "Guest Profile"
            : prefs.displayName || "Logged In"}
        </span>
      </div>

      <form className="family-email-form" onSubmit={handleSave}>
        <h3 className="family-sub-heading">ALERT EMAIL</h3>

        <div className="family-sub-row">
          <input
            type="email"
            aria-label="Primary alert email"
            placeholder="Primary email"
            value={primaryEmail}
            onChange={(e) => setPrimaryEmail(e.target.value)}
          />
          <button
            type="button"
            className="family-sub-btn"
            disabled={!apiConfigured || subBusy === "primary"}
            onClick={() => void handleSubscribe("primary")}
          >
            {subBusy === "primary" ? "..." : "SUB"}
          </button>
        </div>

        <div className="family-sub-row">
          <input
            type="email"
            aria-label="Backup family alert email"
            placeholder="Family / backup email"
            value={backupEmail}
            onChange={(e) => setBackupEmail(e.target.value)}
          />
          <button
            type="button"
            className="family-sub-btn"
            disabled={!apiConfigured || subBusy === "backup"}
            onClick={() => void handleSubscribe("backup")}
          >
            {subBusy === "backup" ? "..." : "SUB"}
          </button>
        </div>

        {feedback && <p className="family-msg ok">{feedback}</p>}
        {errMsg && <p className="family-msg err">{errMsg}</p>}

        <button type="submit" className="family-save-btn">
          SAVE
        </button>
      </form>
    </section>
  );
}
