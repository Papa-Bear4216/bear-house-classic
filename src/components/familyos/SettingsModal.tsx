import { useId } from 'react';
import React, { useState, useEffect, useRef } from 'react';
import {
  X, Key, Bell, Clock, Users, Trash2, Plus, Download, Eye, EyeOff,
  Plug, Copy, Check, MapPin, CreditCard, Webhook, Tag, Home,
  ShoppingCart, ExternalLink, Grid2x2 as Grid2x2Icon, Shield,
} from 'lucide-react';
import { KEYS, DEFAULT_SETTINGS, DEFAULT_PRESENCE_ZONES, loadJSON, saveJSON, uid, loadMemberPreferences, preferencesKey } from '@/lib/familyos';
import { getVisibleModulesFor, type TopModule } from '@/lib/navVisibility';
import { useAppContext } from '@/contexts/AppContext';
import { authedFetch } from '@/lib/householdAuth';
import { supabase } from '@/lib/sync';
import { BillingPanel } from './BillingPanel';
import { CoParentingPanel } from './CoParentingPanel';
import { HouseholdAiKeysPanel } from './HouseholdAiKeysPanel';
import { HouseholdHAPanel } from './HouseholdHAPanel';
import { HermesModelPanel } from './HermesModelPanel';
import { MemoryReviewList } from './MemoryReviewList';
import { WebhookTokenControl } from './WebhookTokenControl';
import { GmailIntegrationPanel } from './GmailIntegrationPanel';
import { ClassroomPanel } from './ClassroomPanel';
import { GoogleHomeCard } from './GoogleHomeCard';
import { ThemeToggle } from './ThemeToggle';
import { HOME_LOCATION_CHANGED_EVENT } from './WeatherWidget';
import { FeatureSwitchboardPanel } from './FeatureSwitchboardPanel';
import type { SettingsIntent } from '@/lib/connectionHealth';
import { aiProviderLabel } from '@/lib/hermesModels';

interface Props {
  open: boolean;
  onClose: () => void;
  initialTab?: SettingsIntent['tab'];
  initialIntegration?: SettingsIntent['integration'];
}

const BASE_URL = 'https://www.hotmessexpress.lol';

const NFC_TAG_DEFAULTS: Record<string, string> = {
  kitchen_sink: 'Wipe down kitchen sink and counter',
  trash_can: 'Take out trash',
  laundry: 'Move laundry to dryer / fold & put away',
  medicine: 'Give medicine to dog',
  front_door: 'Check front door is locked',
  dog_bowl: 'Refill dog water bowl',
  vacuum: 'Vacuum the living room',
  dishwasher: 'Empty the dishwasher',
};

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => setCopied(false));
  };
  return (
    <button onClick={copy} className="ml-2 p-1 rounded text-slate-400 hover:text-white transition flex-shrink-0">
      {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );
}

function CodeRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between bg-slate-950 rounded px-3 py-2 gap-2">
      <span className="text-xs text-slate-400 flex-shrink-0 w-28">{label}</span>
      <span className="text-xs text-emerald-300 font-mono truncate flex-1">{value}</span>
      <CopyButton text={value} />
    </div>
  );
}

function EnvRow({ name, value, placeholder }: { name: string; value?: string; placeholder?: string }) {
  const val = value || `YOUR_${name}_HERE`;
  return (
    <div className="flex items-center gap-2 bg-slate-950 rounded px-3 py-2">
      <span className="text-xs text-amber-300 font-mono flex-shrink-0">{name}</span>
      <span className="text-xs text-slate-500 truncate flex-1">{placeholder || val}</span>
      <CopyButton text={`npx vercel env add ${name}`} />
    </div>
  );
}

export const COPPA_PENDING_KEY = 'coppa_pending_invite';
export const COPPA_NOTICE_VERSION = '2026-10-v1';

export interface CoppaConsentRecord {
  id: string;
  childName: string;
  guardianId: string;
  guardianName: string;
  consentedAt: number;
  noticeVersion: string;
}

function InviteMemberForm({ onInvited }: { onInvited: () => void }) {
  const { currentUser } = useAppContext();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'child'>('child');
  const [coppaConfirmed, setCoppaConfirmed] = useState(false);
  const [consentSessionId, setConsentSessionId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Reset confirmation if any field changes to prevent stale consent binding
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) { restoredRef.current = false; return; }
    setCoppaConfirmed(false);
    setConsentSessionId(null);
  }, [role, name, email]);

  // Returning from the Stripe card verification: restore the pending invite + verified session.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(COPPA_PENDING_KEY);
      if (!raw) return;
      sessionStorage.removeItem(COPPA_PENDING_KEY);
      const p = JSON.parse(raw) as { name: string; email: string; sessionId: string };
      if (!p.sessionId) return;
      restoredRef.current = true; // skip the field-change reset for this restore
      setRole('child'); setName(p.name); setEmail(p.email);
      setCoppaConfirmed(true); setConsentSessionId(p.sessionId);
    } catch { /* ignore */ }
  }, []);

  const startVerification = async () => {
    setError('');
    if (!name.trim() || !email.trim()) { setError('Enter the child name and email first.'); return; }
    setSubmitting(true);
    try {
      const res = await authedFetch('/api/setup', {
        method: 'POST',
        body: JSON.stringify({ action: 'startChildConsent', memberName: name.trim() }),
      });
      const data = await res.json();
      if (!res.ok || !data.url) { setError(data.error || 'Could not start card verification.'); return; }
      try { sessionStorage.setItem(COPPA_PENDING_KEY, JSON.stringify({ name: name.trim(), email: email.trim(), sessionId: '' })); } catch { /* ignore */ }
      window.location.href = data.url;
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const invite = async () => {
    setError(''); setNotice('');
    if (!name.trim() || !email.trim()) { setError('Name and email are required.'); return; }
    if (role === 'child') {
      if (!currentUser?.id) {
        setError('You must be signed in as an authenticated parent or admin to grant parental consent.');
        return;
      }
      if (!coppaConfirmed || !consentSessionId) {
        setError('Confirm consent and verify with your card before inviting a child account.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await authedFetch('/api/setup', {
        method: 'POST',
        body: JSON.stringify({ action: 'inviteMember', memberName: name.trim(), email: email.trim(), role, ...(role === 'child' ? { consentSessionId } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'Failed to invite.'); return; }

      // Persist verifiable parental consent audit trail (without storing raw child email for PII safety)
      if (role === 'child' && currentUser?.id) {
        const existingConsents = loadJSON<CoppaConsentRecord[]>(KEYS.coppaConsents, []);
        const consentRecord: CoppaConsentRecord = {
          id: uid(),
          childName: name.trim(),
          guardianId: currentUser.id,
          guardianName: currentUser.name || 'Parent',
          consentedAt: Date.now(),
          noticeVersion: COPPA_NOTICE_VERSION,
        };
        saveJSON(KEYS.coppaConsents, [consentRecord, ...existingConsents]);
      }

      setNotice(data.note || 'Invite sent.');
      setName(''); setEmail(''); setRole('child'); setCoppaConfirmed(false); setConsentSessionId(null);
      onInvited();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="bg-slate-900 rounded-lg p-4 space-y-2 mt-3">
      <div className="text-xs text-slate-400 uppercase tracking-wide font-medium mb-1">Invite a member</div>
      <div className="grid grid-cols-2 gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name"
          className="bg-slate-950 border border-slate-700 rounded px-3 py-2 text-sm text-white placeholder-slate-500 outline-none"
          disabled={submitting}
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as 'admin' | 'child')}
          className="bg-slate-950 border border-slate-700 rounded px-3 py-2 text-sm text-white outline-none"
          disabled={submitting}
        >
          <option value="child">Child</option>
          <option value="admin">Admin</option>
        </select>
      </div>
      <input
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="Email"
        type="email"
        className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-2 text-sm text-white placeholder-slate-500 outline-none"
        disabled={submitting}
      />
      {role === 'child' && (
        <div className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 text-[11px] text-slate-400 space-y-2">
          <div className="font-semibold text-slate-300 flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-amber-400" />
            Parental Consent & Privacy Notice
          </div>
          <p>
            Hot Mess Express is designed with the Children's Online Privacy Protection Act (COPPA) in mind. We collect minimal child data, never sell personal information, and restrict account permissions by default.
          </p>
          <label className="flex items-start gap-2 cursor-pointer select-none text-slate-300 font-medium pt-1">
            <input
              type="checkbox"
              checked={coppaConfirmed}
              onChange={(e) => setCoppaConfirmed(e.target.checked)}
              className="mt-0.5 rounded border-slate-700 bg-slate-900 text-amber-500 focus:ring-amber-500"
            />
            <span>
              I affirm that I am the parent or legal guardian of this child ({name.trim() || 'child'}) and consent to their account creation under the COPPA Child Privacy Policy.
            </span>
          </label>
          {consentSessionId ? (
            <p className="text-emerald-400 text-xs mt-2">Card verified. You can send the invite.</p>
          ) : (
            <button
              type="button"
              onClick={startVerification}
              disabled={submitting || !coppaConfirmed}
              className="mt-2 text-xs bg-amber-600/80 hover:bg-amber-500 disabled:opacity-50 text-white rounded-lg px-3 py-2 transition"
            >
              Verify with your card (temporary $0.50 hold, never charged)
            </button>
          )}
        </div>
      )}
      {error && <p className="text-rose-400 text-xs">{error}</p>}
      {notice && <p className="text-emerald-400 text-xs">{notice}</p>}
      <button
        onClick={invite}
        disabled={submitting || (role === 'child' && (!coppaConfirmed || !consentSessionId))}
        className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm px-4 py-2 rounded-lg transition"
      >
        {submitting ? 'Sending…' : 'Send invite'}
      </button>
    </div>
  );
}

type Tab = 'general' | 'integrations' | 'switchboard' | 'family';

const SettingsModal: React.FC<Props> = ({ open, onClose, initialTab, initialIntegration }) => {
  const formFieldId = useId();
  const { currentUser, currentRole, householdMembers, householdId, hermesModelTier } = useAppContext();
  const isAdmin = currentRole === 'superadmin' || currentRole === 'admin';

  const [coreNav, setCoreNav] = useState<TopModule[]>(() =>
    currentUser ? loadMemberPreferences(currentUser.id).coreNav : []
  );

  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const refreshPending = React.useCallback(() => {
    if (!householdId || !isAdmin) return;
    supabase
      .from('household_members')
      .select('id')
      .eq('household_id', householdId)
      .is('auth_user_id', null)
      .then(({ data }) => setPendingIds(new Set((data ?? []).map((r: any) => r.id))));
  }, [householdId, isAdmin]);
  useEffect(() => { refreshPending(); }, [refreshPending]);

  // Optimistic local overlay for the device-control toggle — this app has
  // no context-wide roster refetch after a mutation (same limitation
  // InviteMemberForm already has), so reflect the click immediately and
  // revert only if the request actually fails.
  const [deviceOverrides, setDeviceOverrides] = useState<Record<string, boolean>>({});
  const toggleDevicePermission = async (memberId: string, current: boolean) => {
    const next = !current;
    setDeviceOverrides((prev) => ({ ...prev, [memberId]: next }));
    try {
      const res = await authedFetch('/api/setup', {
        method: 'POST',
        body: JSON.stringify({ action: 'setDevicePermission', memberId, canControlDevices: next }),
      });
      if (!res.ok) {
        setDeviceOverrides((prev) => {
          const { [memberId]: _drop, ...rest } = prev;
          return rest;
        });
      }
    } catch {
      setDeviceOverrides((prev) => {
        const { [memberId]: _drop, ...rest } = prev;
        return rest;
      });
    }
  };

  const [tab, setTab] = useState<Tab>(() =>
    initialTab === 'integrations' && isAdmin ? 'integrations' : 'general'
  );
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [zones, setZones] = useState<any[]>(DEFAULT_PRESENCE_ZONES);
  const [newZone, setNewZone] = useState({ name: '', startHour: 18, endHour: 21, days: '1,2,3,4,5' });

  // Integration settings
  const [homeLat, setHomeLat] = useState('');
  const [homeLon, setHomeLon] = useState('');
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState('');
  const [nfcTags, setNfcTags] = useState<Record<string, string>>(NFC_TAG_DEFAULTS);
  const [newTagKey, setNewTagKey] = useState('');
  const [newTagVal, setNewTagVal] = useState('');
  const [expandedIntegration, setExpandedIntegration] = useState<string | null>(() =>
    initialIntegration === 'ha' && isAdmin ? 'ha' : null
  );

  useEffect(() => {
    if (open) {
      setApiKey(sessionStorage.getItem(KEYS.apiKey) || '');
      setSettings(loadJSON(KEYS.settings, DEFAULT_SETTINGS));
      setZones(loadJSON(KEYS.presenceZones, DEFAULT_PRESENCE_ZONES));
      setHomeLat(localStorage.getItem('home_lat') || '30.45');
      setHomeLon(localStorage.getItem('home_lon') || '-91.15');
      setNfcTags(loadJSON('nfc_tag_map', NFC_TAG_DEFAULTS));
    }
  }, [open]);

  const saveAll = () => {
    if (isAdmin) {
      sessionStorage.setItem(KEYS.apiKey, apiKey);
      localStorage.setItem('home_lat', homeLat);
      localStorage.setItem('home_lon', homeLon);
      window.dispatchEvent(new Event(HOME_LOCATION_CHANGED_EVENT));
      saveJSON('nfc_tag_map', nfcTags);
    }
    saveJSON(KEYS.settings, settings);
    saveJSON(KEYS.presenceZones, zones);
    onClose();
  };

  const addZone = () => {
    if (!newZone.name) return;
    const days = newZone.days.split(',').map((d) => Number.parseInt(d.trim())).filter((d) => !Number.isNaN(Number(d)));
    setZones([...zones, { id: uid(), ...newZone, days }]);
    setNewZone({ name: '', startHour: 18, endHour: 21, days: '1,2,3,4,5' });
  };

  const exportData = () => {
    const data: any = {};
    Object.values(KEYS).forEach((k) => { const v = localStorage.getItem(k); if (v) data[k] = JSON.parse(v); });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `familyos-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };

  const toggleIntegration = (key: string) =>
    setExpandedIntegration(expandedIntegration === key ? null : key);

  const toggleCoreModule = (id: TopModule) => {
    if (!currentUser) return;
    setCoreNav((prev) => {
      let next: TopModule[];
      if (prev.includes(id)) {
        next = prev.filter((m) => m !== id);
      } else if (prev.length >= 3) {
        return prev; // already at the 3-module cap — no-op until the user deselects one
      } else {
        next = [...prev, id];
      }
      const prefs = loadMemberPreferences(currentUser.id);
      saveJSON(preferencesKey(currentUser.id), { ...prefs, coreNav: next, updatedAt: Date.now() });
      return next;
    });
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) { setLocateError('Geolocation not available on this device.'); return; }
    setLocating(true);
    setLocateError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setHomeLat(pos.coords.latitude.toFixed(4));
        setHomeLon(pos.coords.longitude.toFixed(4));
        setLocating(false);
      },
      (err) => {
        setLocateError(err.code === err.PERMISSION_DENIED ? 'Location permission denied.' : 'Could not get your location.');
        setLocating(false);
      },
      { timeout: 10000 }
    );
  };

  if (!open) return null;

  const TABS: { id: Tab; label: string }[] = [
    { id: 'general', label: 'General' },
    ...(isAdmin ? [{ id: 'integrations' as Tab, label: 'Integrations' }] : []),
    ...(isAdmin ? [{ id: 'switchboard' as Tab, label: 'Switchboard' }] : []),
    { id: 'family', label: 'Family' },
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
      <button type="button" tabIndex={-1} aria-label="Close dialog" className="absolute inset-0" onClick={onClose} />
      <div className="relative bg-slate-800 border border-slate-700 rounded-2xl max-w-2xl w-full mx-auto my-8 shadow-2xl" role="dialog" aria-label="Settings">

        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b border-slate-700 sticky top-0 bg-slate-800 rounded-t-2xl z-10">
          <h2 className="text-2xl font-bold text-white">Settings</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-slate-700 px-6">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-3 text-sm font-medium border-b-2 transition -mb-px ${
                tab === t.id
                  ? 'border-indigo-500 text-white'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-6 space-y-6">

          {/* ── GENERAL TAB ── */}
          {tab === 'general' && (
            <div className="space-y-4">

              <ThemeToggle />

              {/* Device-local API Keys — admins only. Used only by client-side
                  direct calls (e.g. MealPlanner's barcode scanner) — NOT the
                  same as the household-wide server-side keys below. */}
              {isAdmin && (
                <div className="rounded-xl border border-slate-700 overflow-hidden">
                  <div className="flex items-center gap-2 px-4 py-3 bg-slate-900">
                    <Key className="w-4 h-4 text-amber-400" />
                    <span className="font-semibold text-white text-sm">Device API Keys</span>
                    <span className="ml-auto text-xs text-slate-500">stored on this device only</span>
                  </div>
                  <div className="divide-y divide-slate-700/50">
                    <KeyRow label="Claude" placeholder="sk-ant-..." value={apiKey} onChange={setApiKey} show={showKey} onToggleShow={() => setShowKey(!showKey)} accentClass="focus:border-amber-500" />
                    <p className="px-4 py-2 text-xs text-slate-500">
                      This device key is not used by Hermes. Hermes uses the household keys below, or the server keys.
                    </p>
                  </div>
                </div>
              )}

              {/* Household-wide server-side BYO keys — used by every AI
                  route (chat, secretary, briefing, gmail-suggestions,
                  walmart, vision) for the whole family, not just this device. */}
              {isAdmin && <HermesModelPanel />}
              {isAdmin && <MemoryReviewList />}

              {isAdmin && <HouseholdAiKeysPanel />}

              {isAdmin && <GmailIntegrationPanel />}
              {isAdmin && <GoogleHomeCard />}

              {/* AI toggle — big and obvious */}
              <label htmlFor={formFieldId + '-div-div-classname-text-1'} aria-label="AI Features" className={`flex items-center justify-between rounded-xl border px-5 py-4 cursor-pointer transition ${settings.aiEnabled ? 'border-indigo-500/50 bg-indigo-950/30' : 'border-slate-700 bg-slate-900'}`}>
                <span>
                  <span className="block text-white font-medium">AI Features</span>
                  <span className="block text-xs text-slate-400 mt-0.5">{settings.aiEnabled ? `On — ${aiProviderLabel(hermesModelTier)} is active` : 'Off — no AI calls'}</span>
                </span>
                <div className={`w-12 h-6 rounded-full relative transition-colors ${settings.aiEnabled ? 'bg-indigo-600' : 'bg-slate-700'}`}>
                  <div className={`absolute top-1 w-4 h-4 rounded-full bg-white shadow transition-all ${settings.aiEnabled ? 'left-7' : 'left-1'}`} />
                  <input id={formFieldId + '-div-div-classname-text-1'} type="checkbox" checked={settings.aiEnabled} onChange={(e) => setSettings({ ...settings, aiEnabled: e.target.checked })} className="sr-only" />
                </div>
              </label>

              {/* My Navigation — per-user core module picker */}
              {currentUser && (
                <div className="rounded-xl border border-cream-400/10 overflow-hidden">
                  <div className="flex items-center gap-2 px-4 py-3 bg-bark-700">
                    <Grid2x2Icon className="w-4 h-4 text-honey-400" />
                    <span className="font-semibold text-white text-sm">My Navigation</span>
                    <span className="ml-auto text-xs text-cream-400/50">pick 3</span>
                  </div>
                  <div className="p-4 space-y-2">
                    <label htmlFor={formFieldId + '-span-classname-text-sm-2'} className="flex items-center justify-between px-3 py-2 rounded-lg bg-bark-800 opacity-60 cursor-not-allowed">
                      <span className="text-sm text-white">Dashboard</span>
                      <span className="text-xs text-cream-400/50">always on</span>
                    </label>
                    {getVisibleModulesFor(currentRole!).filter((m) => m.id !== 'dashboard').map((m) => {
                      const selected = coreNav.includes(m.id);
                      const disabled = !selected && coreNav.length >= 3;
                      return (
                        <label
                          key={m.id}
                          className={`flex items-center justify-between px-3 py-2 rounded-lg transition ${disabled ? 'bg-bark-800 opacity-40 cursor-not-allowed' : 'bg-bark-800 cursor-pointer hover:bg-bark-700'}`}
                        >
                          <span className="text-sm text-white">{m.label}</span>
                          <input id={formFieldId + '-span-classname-text-sm-2'}
                            type="checkbox"
                            checked={selected}
                            disabled={disabled}
                            onChange={() => toggleCoreModule(m.id)}
                            className="w-4 h-4 accent-honey-500"
                          />
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Two simple numbers */}
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-3">
                  <label htmlFor={formFieldId + '-overdue-after-days-3'} className="text-xs text-slate-400 block mb-2">Overdue after (days)</label>
                  <input id={formFieldId + '-overdue-after-days-3'} type="number" value={settings.overdueThreshold}
                    onChange={(e) => setSettings({ ...settings, overdueThreshold: Number.parseInt(e.target.value) || 3 })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white text-lg font-bold text-center" />
                </div>
                <div className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-3">
                  <label htmlFor={formFieldId + '-reminder-before-event-min-4'} className="text-xs text-slate-400 block mb-2">Reminder before event (min)</label>
                  <input id={formFieldId + '-reminder-before-event-min-4'} type="number" value={settings.preActivityReminder}
                    onChange={(e) => setSettings({ ...settings, preActivityReminder: Number.parseInt(e.target.value) || 30 })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-white text-lg font-bold text-center" />
                </div>
              </div>

              {/* Presence Zones — collapsible */}
              <details className="rounded-xl border border-slate-700 overflow-hidden group">
                <summary className="flex items-center gap-2 px-4 py-3 bg-slate-900 cursor-pointer list-none select-none">
                  <Clock className="w-4 h-4 text-orange-400" />
                  <span className="font-semibold text-white text-sm">Presence Zones</span>
                  <span className="ml-auto text-xs text-slate-500">{zones.length} configured</span>
                </summary>
                <div className="px-4 py-3 space-y-2">
                  {zones.map((z) => (
                    <div key={z.id} className="flex items-center justify-between bg-slate-900 rounded-lg px-3 py-2">
                      <div>
                        <div className="text-white text-sm">{z.name}</div>
                        <div className="text-xs text-slate-400">{z.startHour}:00–{z.endHour}:00 · Days {z.days.join(', ')}</div>
                      </div>
                      <button onClick={() => setZones(zones.filter((x) => x.id !== z.id))} className="text-rose-400 hover:text-rose-300 p-1">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <div className="pt-1 space-y-2">
                    <input placeholder="Zone name" value={newZone.name}
                      onChange={(e) => setNewZone({ ...newZone, name: e.target.value })}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm" />
                    <div className="grid grid-cols-3 gap-2">
                      {(['startHour', 'endHour'] as const).map((f) => (
                        <input key={f} type="number" placeholder={f === 'startHour' ? 'Start hr' : 'End hr'}
                          value={newZone[f]}
                          onChange={(e) => setNewZone({ ...newZone, [f]: Number.parseInt(e.target.value) || 0 })}
                          className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm" />
                      ))}
                      <input placeholder="Days (0-6)" value={newZone.days}
                        onChange={(e) => setNewZone({ ...newZone, days: e.target.value })}
                        className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white text-sm" />
                    </div>
                    <button onClick={addZone} className="w-full bg-orange-600 hover:bg-orange-500 text-white rounded-lg py-2 text-sm flex items-center justify-center gap-2">
                      <Plus className="w-4 h-4" /> Add Zone
                    </button>
                  </div>
                </div>
              </details>

              <button onClick={exportData} className="w-full bg-slate-700 hover:bg-slate-600 text-white rounded-xl py-3 flex items-center justify-center gap-2 text-sm font-medium border border-slate-600">
                <Download className="w-4 h-4" /> Export All Data (JSON)
              </button>

            </div>
          )}

          {/* ── INTEGRATIONS TAB ── */}
          {tab === 'integrations' && isAdmin && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Server-side env vars are set via terminal (<code className="bg-slate-900 px-1 rounded">npx vercel env add NAME</code>) from your project folder.
                Client-side settings are saved here and used in-app.
              </p>

              {/* Weather */}
              <IntegrationCard
                icon={<MapPin className="w-4 h-4 text-sky-400" />}
                title="Weather"
                badge="Live"
                badgeColor="emerald"
                description="NWS forecast — no API key needed. Set your home coordinates."
                expanded={expandedIntegration === 'weather'}
                onToggle={() => toggleIntegration('weather')}
              >
                <p className="text-xs text-slate-400 mb-3">These are saved locally and sent to the weather endpoint as query params.</p>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={formFieldId + '-latitude-5'} className="text-xs text-slate-400 block mb-1">Latitude</label>
                    <input id={formFieldId + '-latitude-5'} value={homeLat} onChange={(e) => setHomeLat(e.target.value)}
                      placeholder="30.45"
                      className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-2 text-white text-sm font-mono" />
                  </div>
                  <div>
                    <label htmlFor={formFieldId + '-longitude-6'} className="text-xs text-slate-400 block mb-1">Longitude</label>
                    <input id={formFieldId + '-longitude-6'} value={homeLon} onChange={(e) => setHomeLon(e.target.value)}
                      placeholder="-91.15"
                      className="w-full bg-slate-950 border border-slate-700 rounded px-3 py-2 text-white text-sm font-mono" />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={useMyLocation}
                  disabled={locating}
                  className="mt-2 flex items-center gap-1.5 text-xs bg-sky-950/50 hover:bg-sky-900/60 border border-sky-700/40 text-sky-300 px-3 py-1.5 rounded-lg transition disabled:opacity-50"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  {locating ? 'Locating…' : 'Use my current location'}
                </button>
                {locateError && <p className="text-xs text-rose-400 mt-1.5">{locateError}</p>}
                <p className="text-xs text-slate-500 mt-2">Default is Baton Rouge, LA. Find your coords at <a href="https://www.latlong.net" target="_blank" className="text-sky-400 underline">latlong.net</a>.</p>
              </IntegrationCard>

              {/* SimpleFIN */}
              <IntegrationCard
                icon={<CreditCard className="w-4 h-4 text-violet-400" />}
                title="SimpleFIN — Bank Sync"
                badge="Needs Setup"
                badgeColor="amber"
                description="Sync real bank transactions read-only. $15/yr, no developer approval."
                expanded={expandedIntegration === 'simplefin'}
                onToggle={() => toggleIntegration('simplefin')}
              >
                <div className="space-y-2">
                  <p className="text-xs text-slate-400">1. Sign up and connect your bank at <a href="https://beta-bridge.simplefin.org" target="_blank" className="text-violet-400 underline inline-flex items-center gap-1">beta-bridge.simplefin.org <ExternalLink className="w-3 h-3" /></a></p>
                  <p className="text-xs text-slate-400">2. Generate a <strong>setup token</strong> (a long Base64 string).</p>
                  <p className="text-xs text-slate-400">3. Open Finance Hub → Expenses → the "Linked Bank Accounts (SimpleFIN)" panel, paste the token, and click <strong>Connect</strong>.</p>
                  <p className="text-xs text-slate-400">4. Hit <strong>Sync</strong> to import transactions. A daily cron keeps them fresh automatically.</p>
                </div>
              </IntegrationCard>

              {/* Billing — hidden internally for non-admin roles */}
              <BillingPanel />

              {/* Co-Parenting — co-parenting toggle and merge consent flow */}
              <CoParentingPanel />

              {/* Webhooks — HA, Secretary, NFC */}
              <IntegrationCard
                icon={<Webhook className="w-4 h-4 text-orange-400" />}
                title="Webhook Endpoints"
                badge="Live"
                badgeColor="emerald"
                description="URLs for Home Assistant, Tasker/NFC, and the Hermes secretary agent."
                expanded={expandedIntegration === 'webhooks'}
                onToggle={() => toggleIntegration('webhooks')}
              >
                <p className="text-xs text-slate-400 mb-3">All endpoints require <code className="bg-slate-950 px-1 rounded">x-webhook-token</code> header containing your household webhook token.</p>
                {isAdmin && <WebhookTokenControl />}
                <div className="space-y-2">
                  <p className="text-xs text-slate-500 uppercase tracking-wide font-medium mb-1">Endpoint URLs</p>
                  <CodeRow label="General webhook" value={`${BASE_URL}/api/webhook`} />
                  <CodeRow label="Home Assistant" value={`${BASE_URL}/api/ha-webhook`} />
                  <CodeRow label="Hermes secretary" value={`${BASE_URL}/api/secretary`} />
                  <CodeRow label="Calendar sync" value={`${BASE_URL}/api/calendar-sync`} />
                  <CodeRow label="Classroom sync" value={`${BASE_URL}/api/classroom`} />
                  <CodeRow label="Morning briefing" value={`${BASE_URL}/api/briefing`} />
                  <CodeRow label="Evening briefing" value={`${BASE_URL}/api/briefing?type=evening`} />
                  <CodeRow label="Walmart scan" value={`${BASE_URL}/api/walmart`} />
                  <CodeRow label="Weather" value={`${BASE_URL}/api/weather`} />
                </div>
                <div className="mt-3 space-y-1">
                  <p className="text-xs text-slate-500 uppercase tracking-wide font-medium mb-1">Example cURL (tasks)</p>
                  <div className="bg-slate-950 rounded px-3 py-2 flex items-start gap-2">
                    <pre className="text-xs text-emerald-300 font-mono whitespace-pre-wrap flex-1">{`curl -X POST ${BASE_URL}/api/webhook \\
  -H "x-webhook-token: YOUR_TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{"type":"task","text":"Buy milk","person":"Daddy"}'`}</pre>
                    <CopyButton text={`curl -X POST ${BASE_URL}/api/webhook -H "x-webhook-token: YOUR_TOKEN" -H "Content-Type: application/json" -d '{"type":"task","text":"Buy milk","person":"Daddy"}'`} />
                  </div>
                </div>
              </IntegrationCard>

              {/* NFC / Tasker */}
              <IntegrationCard
                icon={<Tag className="w-4 h-4 text-teal-400" />}
                title="NFC Tags / Tasker"
                badge="Live"
                badgeColor="emerald"
                description="Tap NFC tags to complete chores. Customize what each tag name maps to."
                expanded={expandedIntegration === 'nfc'}
                onToggle={() => toggleIntegration('nfc')}
              >
                <p className="text-xs text-slate-400 mb-3">
                  In Tasker, POST to <code className="bg-slate-950 px-1 rounded font-mono text-teal-300">/api/webhook</code> with <code className="bg-slate-950 px-1 rounded font-mono text-teal-300">{`{"type":"nfc","tagName":"kitchen_sink","person":"Daddy"}`}</code>
                </p>
                <div className="space-y-2 mb-3">
                  {Object.entries(nfcTags).map(([key, val]) => (
                    <div key={key} className="flex items-center gap-2 bg-slate-950 rounded px-3 py-2">
                      <span className="text-xs text-teal-300 font-mono w-32 flex-shrink-0">{key}</span>
                      <input
                        value={val}
                        onChange={(e) => setNfcTags({ ...nfcTags, [key]: e.target.value })}
                        className="flex-1 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white text-xs"
                      />
                      <button onClick={() => {
                        const t = { ...nfcTags };
                        delete t[key];
                        setNfcTags(t);
                      }} className="text-rose-400 hover:text-rose-300 flex-shrink-0">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input value={newTagKey} onChange={(e) => setNewTagKey(e.target.value.toLowerCase().replace(/\s+/g, '_'))}
                    placeholder="tag_name" className="bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-teal-300 font-mono text-xs w-36" />
                  <input value={newTagVal} onChange={(e) => setNewTagVal(e.target.value)}
                    placeholder="Task description"
                    className="flex-1 bg-slate-950 border border-slate-700 rounded px-3 py-1.5 text-white text-xs" />
                  <button onClick={() => {
                    if (!newTagKey || !newTagVal) return;
                    setNfcTags({ ...nfcTags, [newTagKey]: newTagVal });
                    setNewTagKey(''); setNewTagVal('');
                  }} className="bg-teal-700 hover:bg-teal-600 text-white rounded px-3 py-1.5 text-xs">
                    Add
                  </button>
                </div>
              </IntegrationCard>

              {/* Home Assistant */}
              <IntegrationCard
                icon={<Home className="w-4 h-4 text-rose-400" />}
                title="Home Assistant"
                badge="Live"
                badgeColor="emerald"
                description="Connect your own HA instance for device control, cameras, and health checks."
                expanded={expandedIntegration === 'ha'}
                onToggle={() => toggleIntegration('ha')}
              >
                <div className="space-y-4">
                  <HouseholdHAPanel />
                  <div className="space-y-2">
                    <p className="text-xs text-slate-500 uppercase tracking-wide font-medium">Inbound webhook (HA → app)</p>
                    <CodeRow label="Endpoint" value={`${BASE_URL}/api/ha-webhook`} />
                    <p className="text-xs text-slate-400 mt-2">Supported events:</p>
                    <div className="grid grid-cols-2 gap-1">
                      {['person_arrived', 'person_left', 'package_delivered', 'door_left_open', 'low_battery', 'motion_detected', 'wyze_alert', 'custom'].map((e) => (
                        <span key={e} className="text-xs bg-slate-950 text-rose-300 font-mono rounded px-2 py-1">{e}</span>
                      ))}
                    </div>
                    <p className="text-xs text-slate-400 mt-2">In HA, use a REST command with <code className="bg-slate-950 px-1 rounded">x-webhook-token</code> set to your household's webhook token.</p>
                  </div>
                </div>
              </IntegrationCard>

              {/* Google Classroom: per-student account linking + grades */}
              <ClassroomPanel />

              {/* Walmart */}
              <IntegrationCard
                icon={<ShoppingCart className="w-4 h-4 text-yellow-400" />}
                title="Walmart / Shopping Scanner"
                badge="Auto via OAuth"
                badgeColor="sky"
                description="Scans Gmail for Walmart order emails to suggest restocking items."
                expanded={expandedIntegration === 'walmart'}
                onToggle={() => toggleIntegration('walmart')}
              >
                <p className="text-xs text-slate-400 mb-2">Uses your Gmail access token from Google sign-in. No extra setup needed.</p>
                <CodeRow label="Scan endpoint" value={`${BASE_URL}/api/walmart`} />
                <p className="text-xs text-slate-400 mt-2">Voice assistant add-to-list also works:</p>
                <div className="bg-slate-950 rounded px-3 py-2 mt-1">
                  <pre className="text-xs text-emerald-300 font-mono whitespace-pre-wrap">{`{"action":"add","items":["milk","eggs"],"person":"Mommy"}`}</pre>
                </div>
              </IntegrationCard>

            </div>
          )}

          {/* ── SWITCHBOARD TAB ── */}
          {tab === 'switchboard' && isAdmin && (
            <FeatureSwitchboardPanel />
          )}

          {/* ── FAMILY TAB ── */}
          {tab === 'family' && (
            <section>
              <div className="flex items-center gap-2 mb-3">
                <Users className="w-4 h-4 text-pink-400" />
                <h3 className="font-semibold text-white">Family Members</h3>
              </div>
              <div className="bg-slate-900 rounded-lg p-4 text-sm text-slate-300 space-y-2">
                {householdMembers.length === 0 ? (
                  <div className="text-slate-500 text-xs">No household members yet.</div>
                ) : (
                  householdMembers.map((m) => {
                    const devicesOn = deviceOverrides[m.id] ?? m.canControlDevices;
                    return (
                      <div key={m.id} className="flex items-center justify-between">
                        <span className={`font-medium text-${m.color || 'slate'}-400`}>{m.name}</span>
                        <span className="text-slate-500 text-xs flex items-center gap-2">
                          {pendingIds.has(m.id) && (
                            <span className="bg-amber-900/40 text-amber-300 px-1.5 py-0.5 rounded text-[10px] uppercase tracking-wide">Pending</span>
                          )}
                          {m.role}
                          {isAdmin && (m.role === 'child' || m.role === 'pet') && (
                            <button
                              onClick={() => toggleDevicePermission(m.id, devicesOn)}
                              className={`ml-2 px-2 py-0.5 rounded text-[10px] uppercase tracking-wide ${
                                devicesOn ? 'bg-emerald-900/40 text-emerald-300' : 'bg-slate-800 text-slate-500'
                              }`}
                              title="Allow this account to control devices (locks, lights, etc.)"
                            >
                              {devicesOn ? 'Devices: On' : 'Devices: Off'}
                            </button>
                          )}
                        </span>
                      </div>
                    );
                  })
                )}
              </div>
              {isAdmin && <InviteMemberForm onInvited={refreshPending} />}
            </section>
          )}

          <section className="pt-4 border-t border-slate-700/50">
            <h3 className="text-sm font-semibold text-white mb-1">Delete my account</h3>
            <p className="text-xs text-slate-400 mb-2">
              Request deletion of your account and household data. We delete it within 30 days.{' '}
              <a href="/delete-account" className="text-indigo-400 underline">Learn more</a>
            </p>
            <a
              href="mailto:michael@hotmessexpress.lol?subject=Delete%20my%20HotMessExpress%20account&body=Please%20delete%20my%20account%20and%20household%20data.%20I%20am%20writing%20from%20the%20email%20address%20on%20the%20account."
              className="inline-block text-xs bg-red-600/20 text-red-300 hover:bg-red-600/30 rounded-lg px-3 py-2 transition"
            >
              Request account deletion
            </a>
          </section>
        </div>

        <div className="p-6 border-t border-slate-700 sticky bottom-0 bg-slate-800 rounded-b-2xl">
          <button onClick={saveAll} className="w-full bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg py-3 font-semibold transition">
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};

/* ── API Key row ── */
interface KeyRowProps {
  label: string; placeholder: string; value: string; onChange: (v: string) => void;
  show: boolean; onToggleShow: () => void; accentClass: string; note?: string;
}
function KeyRow({ label, placeholder, value, onChange, show, onToggleShow, accentClass, note }: KeyRowProps) {
  return (
    <div className="px-4 py-3">
      <label className="text-xs text-slate-400 block mb-1.5">
        {label}{note && <span className="text-emerald-400 ml-2">— {note}</span>}
      </label>
      <div className="relative">
        <input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={`w-full bg-slate-950 border border-slate-700 rounded-lg px-4 py-2.5 pr-10 text-white text-sm outline-none ${accentClass}`} />
        <button onClick={onToggleShow} className="absolute right-3 top-3 text-slate-400 hover:text-white">
          {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

/* ── Reusable integration card ── */
interface CardProps {
  icon: React.ReactNode;
  title: string;
  badge: string;
  badgeColor: 'emerald' | 'amber' | 'sky' | 'rose';
  description: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

const BADGE_COLORS: Record<string, string> = {
  emerald: 'bg-emerald-900/50 text-emerald-300',
  amber: 'bg-amber-900/50 text-amber-300',
  sky: 'bg-sky-900/50 text-sky-300',
  rose: 'bg-rose-900/50 text-rose-300',
};

function IntegrationCard({ icon, title, badge, badgeColor, description, expanded, onToggle, children }: CardProps) {
  return (
    <div className="bg-slate-900 rounded-xl border border-slate-700 overflow-hidden">
      <button onClick={onToggle} className="w-full flex items-center gap-3 p-4 text-left hover:bg-slate-800/50 transition">
        <span className="flex-shrink-0">{icon}</span>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-white">{title}</span>
            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${BADGE_COLORS[badgeColor]}`}>{badge}</span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5 truncate">{description}</p>
        </div>
        <Plug className={`w-4 h-4 flex-shrink-0 transition-transform ${expanded ? 'rotate-90 text-indigo-400' : 'text-slate-500'}`} />
      </button>
      {expanded && (
        <div className="px-4 pb-4 border-t border-slate-700/50 pt-4">
          {children}
        </div>
      )}
    </div>
  );
}

export default SettingsModal;
