import React, { useState, useEffect, useMemo, useRef, Suspense, lazy } from 'react';
import {
  Settings as SettingsIcon, Search, History, LogOut
} from 'lucide-react';

import { KEYS, loadJSON, isOverdue } from '@/lib/familyos';
import { useAppContext } from '@/contexts/AppContext';
import { recordVisit, recordLocation, checkAutobrief } from '@/lib/presenceTracker';
import BrainBatteryModal from '@/components/familyos/BrainBatteryModal';
import { getBrainBattery, BATTERY_LEVELS, type BatteryLevel } from '@/lib/brainBattery';
import { getOfflineSyncSnapshot, subscribeOfflineSyncStatus, retryOfflineWrites } from '@/lib/sync';
import { OPEN_SETTINGS_EVENT, resolveSettingsOpenRequest, type SettingsIntent } from '@/lib/connectionHealth';
import { OPEN_CALM_REPLY_EVENT } from '@/lib/calmReplyIntent';


import { BentoGridProvider } from '@/components/bento/BentoGridContext';
import { BentoGridShell } from '@/components/bento/BentoGridShell';

const HermesChat = lazy(() => import('@/components/familyos/HermesChat'));
const SettingsModal = lazy(() => import('@/components/familyos/SettingsModal'));
const HistoryModal = lazy(() => import('@/components/familyos/HistoryModal'));
const WelcomeBackModal = lazy(() => import('@/components/familyos/WelcomeBackModal'));
const BulletinBoardModal = lazy(() => import('@/components/familyos/BulletinBoardModal'));
const CalmReplyModal = lazy(() => import('@/components/calm-reply/CalmReplyModal'));
const KidsWorldShell = lazy(() =>
  import('@/components/familyos/kids-world/KidsWorldShell').then((m) => ({ default: m.KidsWorldShell }))
);
import { loadBulletinNotes, type BulletinNote } from '@/lib/bulletinBoard';

const COLOR_DOT: Record<string, string> = {
  indigo: 'bg-indigo-400',
  pink: 'bg-pink-400',
  purple: 'bg-purple-400',
  blue: 'bg-blue-400',
};

const AppLayout: React.FC = () => {
  const { currentUser, currentRole, logout } = useAppContext();
  const isAdm = currentRole === 'superadmin' || currentRole === 'admin';

  const [now, setNow] = useState(new Date());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsIntent, setSettingsIntent] = useState<SettingsIntent | null>(null);
  const [settingsNonce, setSettingsNonce] = useState(0);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [hasApiKey, setHasApiKey] = useState(true);
  const [tick, setTick] = useState(0);
  const [autobrief, setAutobrief] = useState<{ days: number; reason: 'offline' | 'location'; miles?: number } | null>(null);
  const [batteryModalOpen, setBatteryModalOpen] = useState(false);
  const [batteryLevel, setBatteryLevel] = useState<BatteryLevel>(() => getBrainBattery());
  const syncStatus = React.useSyncExternalStore(subscribeOfflineSyncStatus, getOfflineSyncSnapshot, getOfflineSyncSnapshot);
  const [bulletinOpen, setBulletinOpen] = useState(false);
  const [calmReplyOpen, setCalmReplyOpen] = useState(false);
  const [calmReplyInitialText, setCalmReplyInitialText] = useState('');
  const [bulletinNotes, setBulletinNotes] = useState<BulletinNote[]>(() => loadBulletinNotes());
  const [kidsWorldOpen, setKidsWorldOpen] = useState(false);
  const presenceChecked = useRef(false);

  useEffect(() => {
    const updateNotes = () => setBulletinNotes(loadBulletinNotes());
    window.addEventListener('familyos:bulletin-updated', updateNotes);
    window.addEventListener('storage', updateNotes);
    return () => {
      window.removeEventListener('familyos:bulletin-updated', updateNotes);
      window.removeEventListener('storage', updateNotes);
    };
  }, []);


  useEffect(() => {
    const onBatteryChange = (e: any) => {
      if (e.detail) setBatteryLevel(e.detail);
    };
    window.addEventListener('familyos:battery-changed', onBatteryChange);
    return () => window.removeEventListener('familyos:battery-changed', onBatteryChange);
  }, []);

  useEffect(() => {
    const handleOpenSettings = (e: Event) => {
      const intent = resolveSettingsOpenRequest(currentRole, (e as CustomEvent).detail);
      if (intent) {
        setSettingsIntent(intent);
        setSettingsNonce((n) => n + 1);
        setSettingsOpen(true);
      }
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, handleOpenSettings);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, handleOpenSettings);
  }, [currentRole]);

  useEffect(() => {
    const handleOpenCalmReply = (e: Event) => {
      const detail = (e as CustomEvent<{ initialText?: string }>).detail;
      setCalmReplyInitialText(typeof detail?.initialText === 'string' ? detail.initialText : '');
      setCalmReplyOpen(true);
    };
    window.addEventListener(OPEN_CALM_REPLY_EVENT, handleOpenCalmReply);
    return () => window.removeEventListener(OPEN_CALM_REPLY_EVENT, handleOpenCalmReply);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    setHasApiKey(true);
  }, [settingsOpen]);

  // Presence tracking — runs once on mount
  useEffect(() => {
    if (presenceChecked.current) return;
    presenceChecked.current = true;

    const homeLat = Number.parseFloat(localStorage.getItem('home_lat') || '30.45');
    const homeLon = Number.parseFloat(localStorage.getItem('home_lon') || '-91.15');
    const result = checkAutobrief(homeLat, homeLon);
    if (result.should) {
      setAutobrief({ days: result.days, reason: result.reason as 'offline' | 'location', miles: result.miles });
    }

    recordVisit();

    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => recordLocation(pos.coords.latitude, pos.coords.longitude),
        () => {}
      );
    }
  }, []);

  const totals = useMemo(() => {
    if (tick < 0) return { overdue: 0 };
    const tasks = loadJSON<any[]>(KEYS.tasks, []);
    const promises = loadJSON<any[]>(KEYS.promises, []);
    return {
      overdue:
        tasks.filter((t) => !t.completed && isOverdue(t)).length +
        promises.filter((p) => !p.completed && isOverdue(p)).length,
    };
  }, [tick]);

  const inZone = useMemo(() => {
    const zones = loadJSON<any[]>(KEYS.presenceZones, []);
    const day = now.getDay();
    const hour = now.getHours();
    return zones.some((z) => z.days?.includes(day) && hour >= z.startHour && hour < z.endHour);
  }, [now]);

  const searchResults = useMemo(() => {
    if (!search.trim() || tick < 0) return null;
    const q = search.toLowerCase();
    const tasks = loadJSON<any[]>(KEYS.tasks, []).filter((t) => !t.completed && t.text?.toLowerCase().includes(q));
    const promises = loadJSON<any[]>(KEYS.promises, []).filter((p) => !p.completed && p.text?.toLowerCase().includes(q));
    return { tasks, promises };
  }, [search, tick]);

  const dotColor = currentUser ? (COLOR_DOT[currentUser.color] || 'bg-slate-400') : 'bg-slate-400';

  // Child accounts launch straight into the playful Monster Den clubhouse;
  // parents can also jump in/out via the Kids World header button.
  if (currentRole === 'child' || kidsWorldOpen) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#130b29] flex items-center justify-center text-amber-300 font-bold text-sm animate-pulse">
            👹 Loading Monster Den...
          </div>
        }
      >
        <KidsWorldShell
          onExitKidMode={currentRole === 'child' ? logout : () => setKidsWorldOpen(false)}
        />
      </Suspense>
    );
  }

  return (
    <BentoGridProvider>
      <div className="min-h-screen bg-[#090D16] text-slate-100 relative selection:bg-amber-400 selection:text-slate-950 overflow-x-hidden font-sans">
        {/* Warm playful ambient lighting */}
        <div className="fixed -top-40 -right-40 w-[28rem] h-[28rem] rounded-full bg-amber-500/[0.07] blur-[140px] pointer-events-none" />
        <div className="fixed top-1/3 -left-40 w-[28rem] h-[28rem] rounded-full bg-fuchsia-600/[0.06] blur-[140px] pointer-events-none" />
        <div className="fixed -bottom-40 right-1/3 w-[28rem] h-[28rem] rounded-full bg-cyan-500/[0.06] blur-[140px] pointer-events-none" />

        {/* HEADER */}
        <header className="sticky top-0 z-30 bg-[#090D16]/85 backdrop-blur-xl border-b border-white/10 shadow-lg shadow-black/20">
          <div className="max-w-7xl mx-auto px-4 py-2.5 flex items-center gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-amber-400 via-pink-500 to-violet-600 flex items-center justify-center font-display font-extrabold text-base text-slate-950 shadow-md shadow-pink-500/25 ring-2 ring-white/15">
                🚂
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="font-display font-black text-sm tracking-tight text-white">HotMessExpress</span>
                  <span className="text-[11px] bg-gradient-to-r from-amber-300 to-pink-300 bg-clip-text text-transparent font-bold hidden sm:inline tracking-tight">— The Family OS</span>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${dotColor} ring-2 ring-white/10`} />
                  <span>{currentUser?.name || 'Guest'}</span>
                </div>
              </div>
            </div>

            {/* Brain Battery pill in header */}
            <button
              onClick={() => setBatteryModalOpen(true)}
              className={`hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition-all hover:scale-105 shadow-sm active:scale-95 ${BATTERY_LEVELS[batteryLevel].badgeClass}`}
              title="ADHD Brain Battery — Click to adjust"
            >
              <span>{BATTERY_LEVELS[batteryLevel].emoji}</span>
              <span>{BATTERY_LEVELS[batteryLevel].label}</span>
            </button>

            <div className="flex-1 max-w-md mx-auto hidden md:block relative">
              <Search className="w-4 h-4 absolute left-3.5 top-2.5 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search chores, promises..."
                className="w-full bg-white/5 border border-white/10 rounded-full pl-9 pr-4 py-2 text-xs sm:text-sm text-white placeholder-slate-400 focus:border-cyan-400 focus:ring-2 focus:ring-cyan-400/20 outline-none transition"
              />
              {searchResults && (searchResults.tasks.length > 0 || searchResults.promises.length > 0) && (
                <div className="absolute top-full left-0 right-0 mt-2 bg-slate-900/95 border border-white/10 rounded-2xl shadow-2xl backdrop-blur-xl max-h-80 overflow-y-auto z-40 p-2">
                  {searchResults.tasks.length > 0 && (
                    <div className="p-1">
                      <div className="text-[10px] uppercase font-bold text-cyan-400 px-2 py-1">Chores</div>
                      {searchResults.tasks.map((t) => (
                        <button type="button"
                          key={t.id}
                          className="block w-full text-left px-3 py-2 text-sm text-slate-200 hover:bg-white/10 rounded-xl cursor-pointer transition"
                          onClick={() => setSearch('')}
                        >
                          {t.text}
                        </button>
                      ))}
                    </div>
                  )}
                  {searchResults.promises.length > 0 && (
                    <div className="p-1 border-t border-white/10">
                      <div className="text-[10px] uppercase font-bold text-sky-400 px-2 py-1">Promises</div>
                      {searchResults.promises.map((p) => (
                        <button type="button"
                          key={p.id}
                          className="block w-full text-left px-3 py-2 text-sm text-slate-200 hover:bg-white/10 rounded-xl cursor-pointer transition"
                          onClick={() => setSearch('')}
                        >
                          <span className="text-sky-400 mr-2 font-semibold">{p.person}</span>{p.text}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
              {/* Reactive Offline & Sync Status Pill */}
              {(!syncStatus.online || syncStatus.syncing || syncStatus.pendingWrites > 0 || syncStatus.unassignedWrites > 0) && (
                <button
                  onClick={() => { if (syncStatus.online && !syncStatus.syncing) void retryOfflineWrites(); }}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition shadow-sm active:scale-95 ${
                    !syncStatus.online
                      ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                      : syncStatus.syncing
                        ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/30'
                        : syncStatus.unassignedWrites > 0
                          ? 'bg-rose-500/10 text-rose-300 border-rose-500/30'
                          : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                  }`}
                  title={
                    !syncStatus.online
                      ? 'Offline: edits are saved locally'
                      : syncStatus.syncing
                        ? 'Syncing saved edits with cloud...'
                        : 'Click to retry syncing pending edits'
                  }
                >
                  <span className={syncStatus.syncing ? 'animate-spin inline-block' : ''}>
                    {!syncStatus.online ? '⚡' : syncStatus.syncing ? '🔄' : '☁️'}
                  </span>
                  <span className="hidden sm:inline">
                    {!syncStatus.online
                      ? 'Offline'
                      : syncStatus.syncing
                        ? 'Syncing…'
                        : `${syncStatus.pendingWrites} Pending`}
                  </span>
                </button>
              )}
              {/* Quick Jump to Kids World Monster Den */}
              <button
                onClick={() => setKidsWorldOpen(true)}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-gradient-to-r from-pink-500/20 via-purple-500/20 to-amber-500/20 hover:from-pink-500/30 hover:to-amber-500/30 text-pink-200 border border-pink-400/35 text-xs font-extrabold transition shadow-sm active:scale-95"
                title="Open Kids World Monster Den"
              >
                <span>👹</span>
                <span className="hidden md:inline">Kids World</span>
              </button>

              {/* Family Popup Bulletin Board */}
              <button
                onClick={() => setBulletinOpen(true)}
                className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-xs font-bold transition shadow-sm active:scale-95"
                title="Family Bulletin Board — Quick sticky notes & announcements"
              >
                <span>📌</span>
                <span className="hidden sm:inline">Bulletin</span>
                {bulletinNotes.length > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${
                      bulletinNotes.some((n) => n.category === 'urgent' || n.pinned)
                        ? 'bg-rose-500 text-white animate-pulse'
                        : 'bg-cyan-400 text-slate-950'
                    }`}
                  >
                    {bulletinNotes.length}
                  </span>
                )}
              </button>

              <button
                onClick={() => {
                  setCalmReplyInitialText('');
                  setCalmReplyOpen(true);
                }}
                className="flex items-center gap-1 px-2.5 sm:px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-xs font-bold transition shadow-sm active:scale-95"
                title="Calm Reply — Rewrite a tense draft calmly"
              >
                <span>🕊️</span>
                <span className="hidden sm:inline">Calm Reply</span>
              </button>

              <button
                onClick={() => setBatteryModalOpen(true)}
                className="sm:hidden p-2 rounded-xl bg-white/5 border border-white/10 text-sm"
                title="Brain Battery"
              >
                {BATTERY_LEVELS[batteryLevel].emoji}
              </button>

              <button onClick={() => setHistoryOpen(true)} title="History" className="text-slate-400 hover:text-white p-2 rounded-xl hover:bg-white/5 transition">
                <History className="w-4 h-4" />
              </button>

              {isAdm && (
                <button
                  onClick={() => {
                    setSettingsIntent(null);
                    setSettingsNonce((n) => n + 1);
                    setSettingsOpen(true);
                  }}
                  className="relative text-slate-400 hover:text-white p-2 rounded-xl hover:bg-white/5 transition"
                >
                  <SettingsIcon className="w-4 h-4" />
                  {totals.overdue > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 bg-rose-500 text-white text-[10px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center animate-pulse">
                      {totals.overdue}
                    </span>
                  )}
                </button>
              )}
              <button onClick={logout} title="Sign Out" className="text-slate-400 hover:text-rose-400 p-2 rounded-xl hover:bg-white/5 transition">
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        {/* No-API-key banner */}
        {!hasApiKey && isAdm && (
          <div className="bg-amber-950/40 border-b border-amber-500/30 text-amber-200 text-sm px-4 py-2 text-center">
            AI features need an Anthropic API key.{' '}
            <button
              onClick={() => {
                setSettingsIntent(null);
                setSettingsNonce((n) => n + 1);
                setSettingsOpen(true);
              }}
              className="underline font-semibold"
            >
              Add one in Settings
            </button>
            .
          </div>
        )}

        {(!syncStatus.online || syncStatus.syncing || syncStatus.pendingWrites > 0 || syncStatus.unassignedWrites > 0) && (
          <div role="status" aria-live="polite" className="bg-slate-900/90 border-b border-white/10 text-slate-300 text-xs px-4 py-2 text-center">
            {!syncStatus.online
              ? 'Offline. Changes are saved on this device and will sync when connected.'
              : syncStatus.syncing
                ? 'Syncing saved changes…'
                : syncStatus.unassignedWrites > 0
                  ? 'Some older offline changes need household review before they can sync.'
                  : `${syncStatus.pendingWrites} saved change${syncStatus.pendingWrites === 1 ? '' : 's'} waiting to sync.`}
          </div>
        )}

        {/* MAIN: Zero-Friction ADHD Bento Grid System */}
        <main className="w-full py-6 pb-20">
          <BentoGridShell />
        </main>

        <Suspense fallback={null}>
          <HermesChat />
        </Suspense>

        <Suspense fallback={null}>
          {bulletinOpen && (
            <BulletinBoardModal
              open={bulletinOpen}
              onClose={() => setBulletinOpen(false)}
            />
          )}
          {calmReplyOpen && (
            <CalmReplyModal
              open={calmReplyOpen}
              onOpenChange={setCalmReplyOpen}
              initialText={calmReplyInitialText}
            />
          )}
          {settingsOpen && (

            <SettingsModal
              key={settingsNonce}
              open={settingsOpen}
              initialTab={settingsIntent?.tab}
              initialIntegration={settingsIntent?.integration}
              onClose={() => { setSettingsOpen(false); setSettingsIntent(null); }}
            />
          )}
          {historyOpen && <HistoryModal open={historyOpen} onClose={() => { setHistoryOpen(false); setTick((t) => t + 1); }} />}
          <BrainBatteryModal open={batteryModalOpen} onClose={() => setBatteryModalOpen(false)} />
        </Suspense>
        <Suspense fallback={null}>
          {autobrief && (
            <WelcomeBackModal
              days={autobrief.days}
              reason={autobrief.reason}
              miles={autobrief.miles}
              onClose={() => setAutobrief(null)}
            />
          )}
        </Suspense>
      </div>
    </BentoGridProvider>
  );
};

export default AppLayout;
