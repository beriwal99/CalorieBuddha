"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useAccount } from "./account";

export default function ChangePassword() {
  const account = useAccount();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => setVisible(false), 10_000);
    return () => window.clearTimeout(timer);
  }, [visible]);

  function clearFields() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmation("");
    setVisible(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || busy) return;
    setError("");
    setMessage("");
    setVisible(false);

    if (newPassword !== confirmation) {
      setError("The new passwords do not match.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("Choose a password different from your current one.");
      return;
    }

    setBusy(true);
    try {
      const email = account.session.user.email;
      if (!email) {
        setError("Sign in with your email to change your password.");
        return;
      }
      // Confirm the existing credential and refresh the session before updating it.
      const { data, error: signInError } = await account.client.auth.signInWithPassword({ email, password: currentPassword });
      if (signInError || data.user?.id !== account.session.user.id) {
        setError(signInError?.code === "invalid_credentials" ? "Your current password is incorrect." : signInError?.message || "Could not verify your account. Please sign in again.");
        return;
      }
      const { error: authError } = await account.client.auth.updateUser({
        current_password: currentPassword,
        password: newPassword,
      });
      if (authError) {
        setError(authError.code === "reauthentication_needed"
          ? "Please sign out and sign in again before changing your password."
          : authError.message);
        return;
      }
      clearFields();
      setMessage("Password changed. Use your new password the next time you sign in.");
    } catch {
      setError("Could not change your password. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!account) return null;
  const inputType = visible ? "text" : "password";

  return (
    <details className="password-settings" onToggle={(event) => {
      if (!event.currentTarget.open && !busy) {
        clearFields();
        setMessage("");
        setError("");
      }
    }}>
      <summary>Change password</summary>
      <form className="memory-form password-form" onSubmit={submit}>
        <label htmlFor="current-password">Current password</label>
        <input id="current-password" type={inputType} autoComplete="current-password" autoCapitalize="none" spellCheck={false} required disabled={busy} value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
        <label htmlFor="new-password">New password</label>
        <input id="new-password" type={inputType} autoComplete="new-password" autoCapitalize="none" spellCheck={false} minLength={8} required disabled={busy} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} aria-describedby="password-hint" />
        <p id="password-hint" className="section-hint">Use at least 8 characters.</p>
        <label htmlFor="confirm-password">Confirm new password</label>
        <input id="confirm-password" type={inputType} autoComplete="new-password" autoCapitalize="none" spellCheck={false} required disabled={busy} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
        <button type="button" className="quiet-button password-visibility" aria-pressed={visible} disabled={busy} onClick={() => setVisible(!visible)}>{visible ? "Hide passwords" : "Show passwords"}</button>
        {error && <p className="save-error" role="alert">{error}</p>}
        <button type="submit" className="estimate-button" disabled={busy || !currentPassword || !newPassword || !confirmation}>{busy ? "Changing…" : "Update password"}</button>
        {message && <p className="password-success" role="status">{message}</p>}
      </form>
    </details>
  );
}
