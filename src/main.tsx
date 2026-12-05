
import { createRoot } from 'react-dom/client'
import App from './App.tsx'
import './index.css'

// Returning from the parental-consent card verification: stash the Stripe session id.
try {
  const sid = new URLSearchParams(window.location.search).get('coppa_session');
  if (sid && sid.length <= 200 && /^cs_(?:test|live)_[A-Za-z0-9]+$/.test(sid)) {
    const raw = sessionStorage.getItem('coppa_pending_invite');
    const pending: unknown = raw ? JSON.parse(raw) : null;
    if (
      pending && typeof pending === 'object' &&
      'name' in pending && typeof pending.name === 'string' &&
      'email' in pending && typeof pending.email === 'string'
    ) {
      const { name, email } = pending;
      sessionStorage.setItem('coppa_pending_invite', JSON.stringify({ name, email, sessionId: sid }));
      window.history.replaceState({}, '', window.location.pathname);
    }
  }
} catch { /* storage unavailable */ }

// Remove dark mode class addition
createRoot(document.getElementById("root")!).render(<App />);
