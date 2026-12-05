import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createClient, type Session } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const legalBaseUrl = import.meta.env.BASE_URL;
const supabase = supabaseUrl && supabaseAnonKey
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;

type AccessResult = { access: boolean; expiresAt?: string | null; planId?: string | null; error?: string };

function getEmailConfirmationRedirectUrl() {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin);
  url.searchParams.set('auth', 'signin');
  return url.toString();
}

async function requestAccess(session: Session, reference?: string) {
  const response = await fetch(reference ? '/api/paystack/verify' : '/api/paystack/access', {
    method: reference ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(reference ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(reference ? { body: JSON.stringify({ reference }) } : {}),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not check your purchase access.');
  return result as AccessResult;
}

function AccessGate() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [hasAccess, setHasAccess] = useState(false);
  const emailConfirmationRedirect = useRef(new URLSearchParams(window.location.search).get('auth') === 'signin');
  const [mode, setMode] = useState<'signin' | 'signup'>(() => emailConfirmationRedirect.current ? 'signin' : 'signup');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const signOut = useCallback(() => {
    void supabase?.auth.signOut();
  }, []);
  const getAccessToken = useCallback(async () => {
    const { data } = await supabase?.auth.getSession() ?? { data: { session: null } };
    return data.session?.access_token ?? null;
  }, []);
  const handleAccessRevoked = useCallback(() => {
    setHasAccess(false);
    setMessage('Your paid access could not be confirmed. Please sign in again.');
  }, []);

  useEffect(() => {
    if (!supabase) {
      setReady(true);
      return;
    }
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      if (emailConfirmationRedirect.current) {
        await supabase.auth.signOut({ scope: 'local' });
        if (!active) return;
        window.history.replaceState({}, '', window.location.pathname);
        emailConfirmationRedirect.current = false;
        setSession(null);
        setMode('signin');
        setMessage('Email confirmed. Please sign in to continue.');
        setReady(true);
        return;
      }
      setSession(data.session);
      setReady(true);
    })();
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      if (emailConfirmationRedirect.current && next) return;
      setSession(next);
      setHasAccess(false);
      setMessage('');
      setReady(true);
    });
    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    let active = true;
    const reference = new URLSearchParams(window.location.search).get('reference')
      || new URLSearchParams(window.location.search).get('trxref');
    void requestAccess(session, reference || undefined)
      .then(({ access }) => {
        if (!active) return;
        setHasAccess(access);
        if (reference) {
          window.history.replaceState({}, '', window.location.pathname);
          setMessage(access ? 'Payment confirmed. Your access is ready.' : 'Payment is not confirmed yet. Please try again shortly.');
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setMessage(error instanceof Error ? error.message : 'Could not verify access.');
      });
    return () => { active = false; };
  }, [session]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setMessage('');
    try {
      const result = mode === 'signup'
        ? await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: { emailRedirectTo: getEmailConfirmationRedirectUrl() },
          })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (result.error) throw result.error;
      if (mode === 'signup' && !result.data.session) {
        setMessage('Check your email. After confirming, you’ll return here to sign in.');
      } else if (mode === 'signup') {
        setMessage('Account created. Sign in after confirming your email.');
      }
      setPassword('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  async function startCheckout(planId: 'six_months' | 'twelve_months' | 'lifetime') {
    if (!session) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/paystack/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ planId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.authorizationUrl) {
        throw new Error(result.error || 'Could not start Paystack checkout.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not start checkout.');
      setBusy(false);
    }
  }

  if (hasAccess && session) {
    return (
      <div className="access-app">
        <Simulator
          accountName={
            (typeof session.user.user_metadata?.full_name === 'string' && session.user.user_metadata.full_name)
            || (typeof session.user.user_metadata?.name === 'string' && session.user.user_metadata.name)
            || session.user.email?.split('@')[0]
            || 'Student'
          }
          accountEmail={session.user.email || ''}
          onSignOut={signOut}
          getAccessToken={getAccessToken}
          onAccessRevoked={handleAccessRevoked}
        />
      </div>
    );
  }

  return (
    <main className="paywall-page">
      <section className="paywall-card" aria-labelledby="paywall-title">
        <div className="paywall-mark" aria-hidden="true">S</div>
        <p className="paywall-eyebrow">Studyline · CGPA planner</p>
        <h1 id="paywall-title">Plan your degree with confidence.</h1>
        <p className="paywall-copy">Sign in or create an account, then choose a one-time plan that fits your studies.</p>
        {!supabase ? (
          <div className="paywall-notice" role="status">
            Account setup is not connected yet. Add the Supabase project URL and public anon key to the Vercel environment before enabling access.
          </div>
        ) : !ready ? (
          <p className="paywall-status" role="status">Checking your account…</p>
        ) : !session ? (
          <form className="paywall-form" onSubmit={submitAuth}>
            <h2>{mode === 'signup' ? 'Create your account' : 'Welcome back'}</h2>
            <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            <label>Password<input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
            <button className="paywall-primary" disabled={busy} type="submit">{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
            <button className="paywall-switch" type="button" onClick={() => { setMode(mode === 'signup' ? 'signin' : 'signup'); setMessage(''); }}>
              {mode === 'signup' ? 'Already have an account? Sign in' : 'New to Studyline? Create an account'}
            </button>
          </form>
        ) : (
          <div className="paywall-form">
            <h2>Choose your access plan</h2>
            <p className="paywall-copy">Each plan is paid once. Six- and 12-month access does not renew automatically.</p>
            <div className="paywall-plans">
              <button className="paywall-plan" disabled={busy} type="button" onClick={() => void startCheckout('six_months')}>
                <span className="paywall-plan-duration">6 months</span>
                <strong>GHS 30</strong>
                <span className="paywall-plan-action">{busy ? 'Opening Paystack…' : 'Choose plan'}</span>
              </button>
              <button className="paywall-plan" disabled={busy} type="button" onClick={() => void startCheckout('twelve_months')}>
                <span className="paywall-plan-duration">12 months</span>
                <strong>GHS 55</strong>
                <span className="paywall-plan-action">{busy ? 'Opening Paystack…' : 'Choose plan'}</span>
              </button>
              <button className="paywall-plan paywall-plan-lifetime" disabled={busy} type="button" onClick={() => void startCheckout('lifetime')}>
                <span className="paywall-plan-duration">Lifetime</span>
                <strong>GHS 199</strong>
                <span className="paywall-plan-action">{busy ? 'Opening Paystack…' : 'Choose plan'}</span>
              </button>
            </div>
            <button className="paywall-switch" type="button" onClick={() => void supabase?.auth.signOut()}>Use another account</button>
          </div>
        )}
        {message && <p className="paywall-status" role="status" aria-live="polite">{message}</p>}
        <p className="paywall-footnote">Your payment is linked to this account. Plans stay on this device; paid calculations need an internet connection.</p>
        <nav className="paywall-legal" aria-label="Legal information">
          <a href={`${legalBaseUrl}terms.html`}>Terms</a>
          <span aria-hidden="true">·</span>
          <a href={`${legalBaseUrl}privacy.html`}>Privacy</a>
          <span aria-hidden="true">·</span>
          <a href={`${legalBaseUrl}refunds.html`}>Refunds</a>
        </nav>
      </section>
    </main>
  );
}

function Simulator({
  accountName,
  accountEmail,
  onSignOut,
  getAccessToken,
  onAccessRevoked,
}: {
  accountName: string;
  accountEmail: string;
  onSignOut: () => void;
  getAccessToken: () => Promise<string | null>;
  onAccessRevoked: () => void;
}) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    setLoadError(false);
    void import('./simulator.js')
      .then(({ mountSimulator }) => {
        if (!active || !mountRef.current) return;
        dispose = mountSimulator(mountRef.current, { accountName, accountEmail, onSignOut, getAccessToken, onAccessRevoked });
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
      dispose?.();
    };
  }, [accountName, accountEmail, onSignOut, getAccessToken, onAccessRevoked]);
  return (
    <div ref={mountRef}>
      {loadError && <p className="paywall-notice" role="alert">The planner could not load. Check your connection and refresh the page.</p>}
    </div>
  );
}

function App() {
  return <AccessGate />;
}

export default App;
