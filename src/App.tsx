import { useState, useCallback, useEffect, useRef } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router";
import { ThemeProvider } from "@/components/theme-provider";
import Index from "./pages/Index";
import NotFound from "./pages/NotFound";
import GoogleHomeLinkPage from "@/pages/GoogleHomeLink";
import { readPendingLink, stashLinkParams } from "@/lib/googleHomeLink";
import LoginPage from "@/pages/Login";
import SetupPage from "@/pages/Setup";
import BillingLockedPage from "@/pages/BillingLocked";
import Welcome from "@/pages/Welcome";
import CalmReplyPage from "@/pages/CalmReply";
import Privacy from "@/pages/Privacy";
import Terms from "@/pages/Terms";
import { onAuthStateChange, getHouseholdSession, getAccessToken, initNativeAuthRedirect, authedFetch } from "@/lib/householdAuth";
import { pullFromCloud, setSyncMemberId, subscribeToRealtime, supabase } from "@/lib/sync";
import { apiUrl } from "@/lib/api";
import { AppProvider, useAppContext } from "@/contexts/AppContext";

const queryClient = new QueryClient();

type AuthState = 'loading' | 'signed_out' | 'needs_setup' | 'ready';

// Rendered inside <AppProvider>, so useAppContext() (and therefore
// subscriptionStatus) is available here. Grandfathered household #1 has
// subscription_status='active' set directly in SQL — treat 'active' as
// sufficient regardless of how it got set, no other bypass.
const AuthedApp: React.FC = () => {
  const { subscriptionStatus, bypassBilling } = useAppContext();

  // Google is waiting on the user to approve account linking (see googleHomeLink.ts).
  const linkParams = readPendingLink();
  if (linkParams) return <GoogleHomeLinkPage params={linkParams} />;

  if (!bypassBilling && subscriptionStatus !== null && subscriptionStatus !== 'active') {
    return <BillingLockedPage />;
  }

  return <Index />;
};

const App = () => {
  // Google Smart Home account linking arrives at /link/google-home; park its
  // params before any sign-in redirect can lose them.
  useState(() => { stashLinkParams(window.location.pathname, window.location.search); return null; });
  const [authState, setAuthState] = useState<AuthState>('loading');
  const [syncReady, setSyncReady] = useState(false);
  // Latest authState for async continuations (onAuthStateChange, claimInvite)
  // so a stale closure can't clobber a newer state (e.g. needs_setup landing
  // after a successful native login already flipped us to loading/ready).
  const authStateRef = useRef<AuthState>(authState);
  authStateRef.current = authState;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('billing') === 'success') {
      params.delete('billing');
      const newSearch = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (newSearch ? `?${newSearch}` : ''));
    }
  }, []);

  useEffect(() => initNativeAuthRedirect(), []);

  // Tracks the live Realtime subscription across calls (not just per-mount)
  // so a resume-triggered reload can tear down the previous — possibly
  // dead — channel before opening a fresh one, instead of leaking it.
  const unsubRealtimeRef = useRef<(() => void) | undefined>(undefined);

  // getHouseholdSession() (an optimistic local-cache read) and
  // onAuthStateChange() (Supabase's own server-validated listener) both run
  // independently on mount and can race: on a cold/hard reload, Supabase may
  // emit a transient SIGNED_OUT while it revalidates a persisted session,
  // landing after loadSession() has already flipped to 'ready' — yanking the
  // user back to the login screen right after the app briefly rendered.
  // initialCheckDone gates the listener so it can't act on that transient
  // event before the initial session check has settled at least once; a
  // real logout after that point still goes through normally.
  const initialCheckDone = useRef(false);

  const loadSession = useCallback(() => {
    const loadStart = performance.now();
    getHouseholdSession().then((result) => {
      initialCheckDone.current = true;
      if (!result) {
        setSyncMemberId(null);
        setAuthState((prev) => (prev === 'loading' ? 'signed_out' : prev));
        setSyncReady(true);
        return;
      }
      const sessionMs = performance.now() - loadStart;
      setSyncMemberId(result.member?.id ?? null);
      setAuthState('ready');
      void pullFromCloud(result.householdId).catch(() => undefined).finally(() => {
        setSyncReady(true);
        const totalMs = performance.now() - loadStart;
        authedFetch('/api/client-metric', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: 'household_load',
            totalMs: Math.round(totalMs),
            detail: {
              sessionMs: Math.round(sessionMs),
              pullFromCloudMs: Math.round(totalMs - sessionMs),
            },
          }),
        }).catch(() => {}); // best-effort — never let a metric report block or error the UI
      });
      unsubRealtimeRef.current?.();
      unsubRealtimeRef.current = subscribeToRealtime(result.householdId);
    }).catch(() => {
      initialCheckDone.current = true;
      setSyncMemberId(null);
      setAuthState((prev) => (prev === 'loading' ? 'signed_out' : prev));
      setSyncReady(true);
    });

    return () => unsubRealtimeRef.current?.();
  }, []);

  useEffect(() => {
    const cleanupSession = loadSession();

    const unsubAuth = onAuthStateChange((loggedIn) => {
      if (!loggedIn) {
        if (!initialCheckDone.current) return; // transient pre-settle event — ignore
        setSyncMemberId(null);
        setAuthState('signed_out');
        setSyncReady(true);
      } else if (initialCheckDone.current && authStateRef.current !== 'ready') {
        // Genuine sign-in after the initial settle. On native, the deep-link
        // redirect returns into the already-loaded SPA (no full-page reload
        // like web), so nothing else would re-run the session load — the app
        // would sit on the login page with a valid session forever. Re-run
        // loadSession() so the fresh token resolves the household and renders
        // the dashboard (which mounts AppProvider → push registration).
        setAuthState('loading');
        loadSession();
      }
    });

    return () => {
      unsubAuth();
      cleanupSession?.();
    };
  }, [loadSession]);

  // Android backgrounds the WebView freely, and Supabase Realtime's
  // WebSocket doesn't auto-reconnect once that happens — silently going
  // stale until the next full app restart. Re-run loadSession (fresh pull +
  // fresh Realtime subscription) whenever the app comes back to the
  // foreground, on both native (Capacitor resume) and web (visibilitychange).
  const loadSessionRef = useRef(loadSession);
  loadSessionRef.current = loadSession;

  useEffect(() => {
    if (authState !== 'ready') return;

    let active = true;
    const resumeSession = () => {
      if (active) loadSessionRef.current();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') resumeSession();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const listenerPromise = CapacitorApp.addListener('resume', resumeSession).catch(() => null);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void listenerPromise.then((listener) => listener?.remove()).catch(() => undefined);
    };
  }, [authState]);

  // getHouseholdSession() returns null for both "not signed in" and "signed
  // in but no household row yet" — disambiguate via the Supabase auth
  // session directly. A pending invite (household_members row with a
  // matching email and no auth_user_id) is claimed automatically here,
  // before falling back to /setup's "create a new household" flow.
  useEffect(() => {
    if (authState !== 'signed_out') return;
    let active = true;
    const isCurrent = () => active && authStateRef.current === 'signed_out';
    void supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session?.user || !isCurrent()) return;
      const token = await getAccessToken();
      if (!isCurrent()) return;
      if (token) {
        try {
          const res = await fetch(apiUrl('/api/setup'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'claimInvite' }),
          });
          if (res.ok) { if (isCurrent()) loadSession(); return; }
        } catch { /* fall through to /setup */ }
      }
      if (isCurrent()) setAuthState('needs_setup');
    }).catch(() => {
      if (isCurrent()) console.warn('Could not load the sign-in session.');
    });
    return () => { active = false; };
  }, [authState, loadSession]);

  const handleLogout = useCallback(() => setAuthState('signed_out'), []);
  const handleHouseholdCreated = useCallback(() => {
    setAuthState('loading');
    setSyncReady(false);
    loadSession();
  }, [loadSession]);

  const isPublicRoute = typeof window !== 'undefined' &&
    (window.location.pathname === '/privacy' ||
      window.location.pathname === '/terms' ||
      window.location.pathname === '/calm-reply');

  if (isPublicRoute) {
    return (
      <ThemeProvider defaultTheme="dark">
        <BrowserRouter>
          <Routes>
            <Route path="/calm-reply" element={<CalmReplyPage />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/welcome" element={<Welcome />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="*" element={<Privacy />} />
          </Routes>
        </BrowserRouter>
      </ThemeProvider>
    );
  }

  if (authState === 'loading' || !syncReady) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-slate-400 text-sm animate-pulse">Loading Family OS…</div>
      </div>
    );
  }

  if (authState === 'signed_out') {
    return (
      <ThemeProvider defaultTheme="dark">
        <BrowserRouter>
          <Routes>
            <Route path="/welcome" element={<Welcome />} />
            <Route path="/calm-reply" element={<CalmReplyPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="*" element={<Welcome />} />
          </Routes>
        </BrowserRouter>
      </ThemeProvider>
    );
  }

  if (authState === 'needs_setup') {
    return (
      <ThemeProvider defaultTheme="dark">
        <SetupPage onHouseholdCreated={handleHouseholdCreated} />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider defaultTheme="system">
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <AppProvider onLogout={handleLogout}>
            <AuthedApp />
          </AppProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
};

export default App;
