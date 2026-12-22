"use client";

import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { createBrowserSupabase, supabaseConfigured, supabaseRequested } from "@/lib/supabase";

type Account = { client: SupabaseClient; session: Session };
const AccountContext = createContext<Account | null>(null);
export const useAccount = () => useContext(AccountContext);

const allowSignup = process.env.NEXT_PUBLIC_ALLOW_SIGNUP === "true";

export default function AccountGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ client: SupabaseClient; session: Session | null } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [connectionError, setConnectionError] = useState("");

  useEffect(() => {
    if (!supabaseConfigured) return;
    const timer = window.setTimeout(() => setConnectionError("Account connection timed out. Check your internet connection and retry."), 15_000);
    let unsubscribe: (() => void) | undefined;
    try {
      const client = createBrowserSupabase();
      const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
        window.clearTimeout(timer);
        setConnectionError("");
        setState({ client, session });
      });
      unsubscribe = () => subscription.unsubscribe();
    } catch {
      window.clearTimeout(timer);
      const failed = window.setTimeout(() => setConnectionError("Could not initialise account sign-in. Retry the connection."), 0);
      return () => window.clearTimeout(failed);
    }
    return () => { window.clearTimeout(timer); unsubscribe?.(); };
  }, []);

  useEffect(() => {
    if (!passwordVisible) return;
    const timer = window.setTimeout(() => setPasswordVisible(false), 10_000);
    return () => window.clearTimeout(timer);
  }, [passwordVisible]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!state || busy) return;
    setPasswordVisible(false);
    setBusy(true);
    setMessage("");
    try {
      const result = register
        ? await state.client.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
        : await state.client.auth.signInWithPassword({ email, password });
      if (result.error) setMessage(result.error.message);
      else if (register && !result.data.session) setMessage("Check your email to confirm your account, then sign in.");
    } catch {
      setMessage("Could not reach Supabase. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!supabaseRequested) return children;
  if (!supabaseConfigured) return <main className="diary"><p>Supabase configuration is incomplete. Add the project URL and publishable key, then restart.</p></main>;
  if (!state) return <main className="diary"><p role="status">{connectionError || "Connecting to your account…"}</p>{connectionError && <button className="secondary-button" type="button" onClick={() => window.location.reload()}>Retry connection</button>}</main>;
  if (state.session) return <AccountContext.Provider key={state.session.user.id} value={{ client: state.client, session: state.session }}>{children}</AccountContext.Provider>;
  return (
    <main className="diary">
      <header className="header"><div className="brand">Calorie<span className="brand-accent">Buddha</span></div></header>
      <section className="reference-card auth-card">
        <h1 className="auth-title">{register ? "Create your account" : "Welcome back"}</h1>
        <p className="section-hint">Your private diary and saved items, across devices.</p>
        <form onSubmit={submit}>
          <label htmlFor="email">Email</label><input id="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          <label htmlFor="password">Password</label><div className="password-field"><input id="password" type={passwordVisible ? "text" : "password"} autoComplete={register ? "new-password" : "current-password"} autoCapitalize="none" spellCheck={false} required minLength={6} value={password} onChange={(event) => setPassword(event.target.value)} /><button type="button" className="password-toggle" aria-pressed={passwordVisible} aria-label={passwordVisible ? "Hide password" : "Show password"} onClick={() => setPasswordVisible(!passwordVisible)}>{passwordVisible ? "Hide" : "Show"}</button></div>
          <button className="estimate-button" disabled={busy}>{busy ? "Please wait…" : register ? "Create account" : "Sign in"}</button>
        </form>
        {message && <p role="status" className="section-hint">{message}</p>}
        {allowSignup && <button type="button" className="secondary-button" onClick={() => { setRegister(!register); setPasswordVisible(false); setMessage(""); }}>{register ? "Already have an account? Sign in" : "Create an account"}</button>}
      </section>
    </main>
  );
}
