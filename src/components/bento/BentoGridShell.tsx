import React, { useState, useEffect, useMemo, Suspense, lazy } from 'react';
import {
  ListChecks, CalendarDays, ShoppingCart, Utensils, DollarSign,
  Heart, Trophy, Wrench, ShieldCheck, Scale, Zap, Sparkles, CheckCircle2,
  Clock, AlertTriangle, AlertCircle, Package, Home, Users
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';


import { KEYS, loadJSON, saveJSON, isOverdue, daysUntilDue, relativeDate } from '@/lib/familyos';
import { unpurchasedShoppingItems } from '@/lib/shoppingCategories';
import { useFeatureFlag } from '@/lib/featureFlags';
import { useAppContext } from '@/contexts/AppContext';
import { useBentoGrid } from './BentoGridContext';
import { APP_MAP, type DirectoryActionId, type AppGroup } from '@/lib/appMap';
import { BentoCard } from './BentoCard';
import { BentoExpandedModal } from './BentoExpandedModal';

import { BentoHermesChatPreview, BentoHermesChatExpanded } from './modules/BentoHermesChat';
import { BentoLegalPrivacyPreview, BentoLegalPrivacyExpanded } from './modules/BentoLegalPrivacy';
import { BentoLegalTermsPreview, BentoLegalTermsExpanded } from './modules/BentoLegalTerms';
import { BentoCustodyPreview, BentoCustodyExpanded } from './modules/BentoCustody';

// Lazy load full heavy interactive submodules for inline expansion
const HouseholdBrain = lazy(() => import('@/components/familyos/HouseholdBrain'));
const RunOfShow = lazy(() => import('@/components/familyos/sections/RunOfShow'));
const Shopping = lazy(() => import('@/components/familyos/sections/Shopping'));
const MealPlanner = lazy(() => import('@/components/familyos/sections/MealPlanner'));
const Pantry = lazy(() => import('@/components/familyos/sections/Pantry'));
const BillTracker = lazy(() => import('@/components/familyos/sections/BillTracker'));
const FinanceHub = lazy(() => import('@/components/familyos/sections/FinanceHub'));
const FamilyHub = lazy(() => import('@/components/familyos/sections/FamilyHub'));
const KidsHub = lazy(() => import('@/components/familyos/sections/KidsHub'));
const RewardStore = lazy(() => import('@/components/familyos/RewardStore'));
const HomeMaintenance = lazy(() => import('@/components/familyos/sections/HomeMaintenance'));
const CarMaintenance = lazy(() => import('@/components/familyos/sections/CarMaintenance'));
const QualityTime = lazy(() => import('@/components/familyos/QualityTime'));
const Promises = lazy(() => import('@/components/familyos/Promises'));

const DIRECTORY_ICONS: Record<DirectoryActionId, LucideIcon> = {
  household: ListChecks,
  'meal-planner': Utensils,
  'pantry-shopping': ShoppingCart,
  maintenance: Wrench,
  emotions: Heart,
  kids: Trophy,
  rewards: Trophy,
  promises: CheckCircle2,
  custody: CalendarDays,
  quality: Clock,
  'hermes-chat': Sparkles,
  finance: DollarSign,
  'legal-privacy': ShieldCheck,
  'legal-terms': Scale,
};

const DIRECTORY_GROUPS: { name: AppGroup; HeaderIcon: LucideIcon }[] = [
  { name: 'Home & Tasks', HeaderIcon: Home },
  { name: 'Family & Kids', HeaderIcon: Users },
  { name: 'Logistics & AI', HeaderIcon: CalendarDays },
  { name: 'Legal & Policies', HeaderIcon: Scale },
];

export const BentoGridShell: React.FC = () => {
  const { currentUser, currentRole, householdMembers } = useAppContext();
  const { expandedModule, expandModule, collapseModule, scope } = useBentoGrid();
  const custodyEnabled = useFeatureFlag('custody_calendar');

  useEffect(() => {
    if (expandedModule === 'custody' && !custodyEnabled) {
      collapseModule();
    }
  }, [expandedModule, custodyEnabled, collapseModule]);

  // Live state tracking for glanceable card previews
  const [tasks, setTasks] = useState<any[]>(() => loadJSON(KEYS.tasks, []));
  const [promises, setPromises] = useState<any[]>(() => loadJSON(KEYS.promises, []));
  const [shoppingItems, setShoppingItems] = useState<any[]>(() => loadJSON('familyos_shopping', []));
  const [bills, setBills] = useState<any[]>(() => loadJSON('familyos_bills', []));
  const [activities, setActivities] = useState<any[]>(() => loadJSON(KEYS.activities, []));
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const handleStorage = () => {
      setTasks(loadJSON(KEYS.tasks, []));
      setPromises(loadJSON(KEYS.promises, []));
      setShoppingItems(loadJSON('familyos_shopping', []));
      setBills(loadJSON('familyos_bills', []));
      setActivities(loadJSON(KEYS.activities, []));
      setTick((t) => t + 1);
    };


    window.addEventListener('storage', handleStorage);
    window.addEventListener('familyos:sync-updated', handleStorage);
    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('familyos:sync-updated', handleStorage);
    };
  }, []);

  // Summary Metrics
  const taskStats = useMemo(() => {
    const uncompleted = tasks.filter((t) => !t.completed);
    const overdue = uncompleted.filter((t) => isOverdue(t));
    const today = uncompleted.filter((t) => t.priority === 'High' || (t.dueDate && daysUntilDue(t.dueDate) <= 0));
    return {
      uncompletedCount: uncompleted.length,
      overdueCount: overdue.length,
      todayCount: today.length,
      topTasks: uncompleted.slice(0, 3),
    };
  }, [tasks]);

  const scheduleStats = useMemo(() => {
    const now = Date.now();
    const upcoming = activities
      .filter((a) => !a.completed && a.scheduledAt && a.scheduledAt > now)
      .sort((a, b) => a.scheduledAt - b.scheduledAt);
    return {
      nextItem: upcoming[0] || null,
      count: upcoming.length,
    };
  }, [activities]);

  const shoppingStats = useMemo(() => {
    const needed = unpurchasedShoppingItems(shoppingItems);
    return {
      neededCount: needed.length,
      previewList: needed.slice(0, 3).map((i) => i.name || i.text),
    };
  }, [shoppingItems]);

  const billStats = useMemo(() => {
    const unpaid = bills.filter((b) => !b.paid);
    const totalAmount = unpaid.reduce((sum, b) => sum + (Number(b.amount) || 0), 0);
    return {
      unpaidCount: unpaid.length,
      totalAmount,
      nextDue: unpaid[0]?.dueDate || null,
    };
  }, [bills]);


  const visibleDirectoryModules = useMemo(
    () =>
      APP_MAP.filter(
        (module) =>
          module.directoryActionId &&
          (!module.adultsOnly || scope.role !== 'child') &&
          (module.id !== 'custody' || custodyEnabled)
      ),
    [scope.role, custodyEnabled]
  );

  return (
    <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 py-4 space-y-6">
      {/* 12-Column Responsive Bento Grid Container */}
      <div className="@container/bento-grid grid grid-cols-12 gap-4 sm:gap-5">

        {/* 1. Chores & Household Focus (7 Cols) - Top Anchor */}
        <BentoCard
          id="household"
          title="Chores & Household Focus"
          subtitle="Priority chores & recurring home routines"
          icon={ListChecks}
          accentColor="amber"
          colSpan={7}
          badge={
            taskStats.overdueCount > 0 ? (
              <span className="px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 text-[11px] font-bold flex items-center gap-1 animate-pulse">
                <AlertTriangle className="w-3 h-3" /> {taskStats.overdueCount} Overdue
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-bold">
                {taskStats.uncompletedCount} Active
              </span>
            )
          }
        >
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{taskStats.todayCount} due today</span>
              <span className="text-amber-300/90 font-semibold">⚡ Quick Wins</span>
            </div>
            <div className="space-y-1.5">
              {taskStats.topTasks.length > 0 ? (
                taskStats.topTasks.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between p-2 rounded-xl bg-amber-500/[0.04] border border-amber-500/15 text-xs text-slate-200"
                  >
                    <div className="flex items-center gap-2 truncate">
                      <span className="w-1.5 h-1.5 rounded-full bg-amber-400 flex-shrink-0" />
                      <span className="truncate font-medium">{t.text}</span>
                    </div>
                    <span className="text-[10px] text-amber-200/80 px-2 py-0.5 rounded-md bg-amber-500/10 flex-shrink-0">
                      {t.person || 'Anyone'}
                    </span>
                  </div>
                ))
              ) : (
                <div className="p-3 text-center rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-300 font-medium">
                  🎉 All chores complete! Enjoy your day.
                </div>
              )}
            </div>
          </div>
        </BentoCard>

        {/* 2. Schedule & Run of Show Bento Card (5 Cols) */}
        <BentoCard
          id="quality"
          title="Schedule & Run of Show"
          subtitle="Family timeline & logistics"
          icon={CalendarDays}
          accentColor="sky"
          colSpan={5}
          badge={
            <span className="px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[11px] font-bold">
              {scheduleStats.count} upcoming
            </span>
          }
        >
          <div className="space-y-2.5">
            <div className="text-xs text-slate-400">Next Scheduled Milestone:</div>
            {scheduleStats.nextItem ? (
              <div className="p-3 rounded-2xl bg-sky-950/30 border border-sky-500/25 space-y-1">
                <div className="text-sm font-bold text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-sky-400" />
                  <span>{scheduleStats.nextItem.name}</span>
                </div>
                <div className="text-xs text-sky-300">
                  {new Date(scheduleStats.nextItem.scheduledAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} &bull; {scheduleStats.nextItem.person || 'Family'}
                </div>
              </div>
            ) : (
              <div className="p-3 rounded-2xl bg-white/[0.02] border border-white/5 text-xs text-slate-400 text-center">
                Open schedule &bull; No conflicts right now
              </div>
            )}
          </div>
        </BentoCard>

        {/* 3. Hermes Copilot AI Stream Card (5 Cols) */}
        <BentoCard
          id="hermes-chat"
          title="Hermes Copilot AI"
          subtitle="Intelligent household assistant"
          icon={Sparkles}
          accentColor="violet"
          colSpan={5}
          badge={
            <span className="px-2.5 py-1 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30 text-[11px] font-bold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-violet-400 animate-ping" />
              Live Assistant
            </span>
          }
        >
          <BentoHermesChatPreview />
        </BentoCard>

        {/* 4. Kitchen, Meals & Groceries (7 Cols) */}
        <BentoCard
          id="pantry-shopping"
          title="Kitchen & Groceries"
          subtitle="Dinner menu, pantry & shopping list"
          icon={Utensils}
          accentColor="emerald"
          colSpan={7}
          badge={
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
              {shoppingStats.neededCount} to buy
            </span>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/20 space-y-1">
              <div className="text-[10px] uppercase font-bold text-emerald-400">Tonight&apos;s Dinner</div>
              <div className="text-xs font-bold text-white truncate">Home Cooked Dinner</div>
              <div className="text-[10px] text-slate-400">Recipes synced</div>
            </div>
            <div className="p-2.5 rounded-xl bg-white/[0.02] border border-white/5 space-y-1">
              <div className="text-[10px] uppercase font-bold text-emerald-400">Shopping List</div>
              {shoppingStats.previewList.length > 0 ? (
                <div className="text-slate-200 truncate">{shoppingStats.previewList.join(', ')}</div>
              ) : (
                <div className="text-slate-400 italic">Pantry stocked</div>
              )}
            </div>
          </div>
        </BentoCard>

        {/* 5. Kids Zone, Monster Den & Routines (6 or 12 Cols) */}
        <BentoCard
          id="kids"
          title="Kids Zone & Monster Den"
          subtitle="Clubhouse, 120Hz arcade, daily routines & rewards"
          icon={Trophy}
          accentColor="rose"
          colSpan={scope.role === 'child' ? 12 : 6}
          badge={
            <span className="px-2.5 py-0.5 rounded-full bg-gradient-to-r from-pink-500/20 to-amber-500/20 text-pink-200 border border-pink-400/35 text-[10px] font-extrabold">
              👹 Monster Den + 🕹️ Arcade
            </span>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-pink-950/40 via-purple-950/30 to-amber-950/20 border border-pink-500/25 space-y-1">
              <div className="text-[10px] uppercase font-bold text-pink-300">🏰 Clubhouse &amp; Arcade</div>
              <div className="text-xs font-bold text-white truncate">Monster Den &amp; Kid Rooms</div>
              <div className="text-[10px] text-pink-200/75">Gacha wheel, streaks &amp; Bear Bucks</div>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-950/20 border border-amber-500/20 space-y-1">
              <div className="text-[10px] uppercase font-bold text-amber-300">⭐ Routines &amp; Promises</div>
              <div className="text-xs font-bold text-white truncate">
                {householdMembers.length} {householdMembers.length === 1 ? 'member' : 'members'} in squad
              </div>
              <div className="text-[10px] text-slate-300 truncate">
                {promises.filter((p) => !p.completed).length} active commitments
              </div>
            </div>
          </div>
        </BentoCard>

        {/* 6. Finance & Bills Stream (6 Cols, Role-gated) */}
        {scope.role !== 'child' && (
          <BentoCard
            id="finance"
            title="Finance & Bill Tracker"
            subtitle="Household bills & upcoming expenses"
            icon={DollarSign}
            accentColor="indigo"
            colSpan={6}
            badge={
              billStats.unpaidCount > 0 ? (
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-bold">
                  {billStats.unpaidCount} due
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold">
                  All paid
                </span>
              )
            }
          >
            <div className="p-3 rounded-2xl bg-indigo-950/30 border border-indigo-500/25 flex items-center justify-between">
              <div>
                <div className="text-[10px] text-indigo-300 font-semibold uppercase">Unpaid Total:</div>
                <div className="text-xl font-extrabold text-white font-mono">${billStats.totalAmount.toFixed(2)}</div>
              </div>
              <div className="text-right text-[11px] text-slate-400">
                {billStats.nextDue ? `Next due: ${billStats.nextDue}` : 'No bills due'}
              </div>
            </div>
          </BentoCard>
        )}

        {/* Optional: Custody & Co-Parenting Bento Card (Only shown when toggled ON in Feature Switchboard) */}
        {custodyEnabled && scope.role !== 'child' && (
          <BentoCard
            id="custody"
            title="Custody & Co-Parenting"
            subtitle="Predictable schedules, handoffs & calm swaps"
            icon={CalendarDays}
            accentColor="cyan"
            colSpan={12}
            badge={
              <span className="px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px] font-bold">
                Co-Parent Mode
              </span>
            }
          >
            <BentoCustodyPreview />
          </BentoCard>
        )}

      </div>

      {/* Comprehensive Site Map Directory */}
      <section className="mt-12 pt-8 pb-4 border-t border-slate-800" aria-label="Site Map Directory">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
          <div>
            <h3 className="text-sm font-bold tracking-wide uppercase text-slate-200 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-cyan-400" />
              Family OS Directory &amp; Navigation
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Instant access to all modules, routines, tools and household documentation
            </p>
          </div>
          <span className="text-[11px] font-mono text-cyan-300 bg-cyan-950/40 px-2.5 py-1 rounded-full border border-cyan-500/20 self-start sm:self-auto">
            {visibleDirectoryModules.length} Modules &bull; FamilyOS
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 lg:gap-8 p-5 sm:p-6 rounded-2xl bg-slate-900/80 border border-slate-800 backdrop-blur-md">
          {DIRECTORY_GROUPS.map(({ name, HeaderIcon }) => (
            <div key={name} className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-cyan-400 uppercase tracking-wider pb-1.5 border-b border-slate-800">
                <HeaderIcon className="w-3.5 h-3.5" />
                <span>{name}</span>
              </div>
              <ul className="space-y-1.5 text-xs">
                {visibleDirectoryModules.filter((module) => module.group === name).map((module) => {
                  const Icon = DIRECTORY_ICONS[module.directoryActionId!];
                  return (
                    <li key={module.id}>
                      <button
                        type="button"
                        onClick={() => expandModule(module.directoryActionId!)}
                        className="w-full text-left py-1.5 px-2 -mx-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800/60 transition flex items-center justify-between group"
                      >
                        <span className="flex items-center gap-2">
                          <Icon className="w-3.5 h-3.5 text-slate-400 group-hover:text-cyan-300 transition" />
                          <span className="font-medium">{module.title}</span>
                        </span>
                        <span className="text-[10px] text-slate-500 group-hover:text-slate-300">{module.directoryTag}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        {/* Quiet Clean Footer */}
        <footer className="mt-6 pt-4 border-t border-white/5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-300">HotMessExpress</span>
            <span>&bull;</span>
            <span>Zero-Friction Family OS</span>
            <span>&bull;</span>
            <span className="text-[11px] text-slate-500">v2.1.0</span>
          </div>
          <div className="flex items-center gap-4 text-slate-400 text-[11px]">
            <span>Triad Fusion Architecture</span>
            <span>&bull;</span>
            <span>Local State</span>
          </div>
        </footer>
      </section>

      {/* Inline Spatial Expansion Viewport: Zero Context Shift */}
      {expandedModule && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md">
              <div className="p-6 rounded-3xl bg-slate-900 border border-amber-400/30 text-amber-300 animate-pulse text-sm">
                Expanding Bento Module...
              </div>
            </div>
          }
        >
          {expandedModule === 'hermes-chat' && (
            <BentoExpandedModal
              title="Hermes Copilot"
              subtitle="Triad Fusion Intelligent Household Assistant"
              icon={Sparkles}
            >
              <BentoHermesChatExpanded />
            </BentoExpandedModal>
          )}

          {expandedModule === 'household' && (
            <BentoExpandedModal
              title="Household Brain"
              subtitle="Task Management, Chores, Pantry & Logistics"
              icon={ListChecks}
            >
              <HouseholdBrain />
            </BentoExpandedModal>
          )}

          {expandedModule === 'meal-planner' && (
            <BentoExpandedModal
              title="Meal Planner"
              subtitle="Weekly recipes, prep schedules & family dinners"
              icon={Utensils}
            >
              <MealPlanner />
            </BentoExpandedModal>
          )}

          {expandedModule === 'pantry-shopping' && (
            <BentoExpandedModal
              title="Pantry & Groceries"
              subtitle="Smart grocery list, inventory & household staples"
              icon={ShoppingCart}
            >
              <div className="space-y-6">
                <Shopping />
                <Pantry />
              </div>
            </BentoExpandedModal>
          )}

          {expandedModule === 'maintenance' && (
            <BentoExpandedModal
              title="Home & Vehicle Maintenance"
              subtitle="Appliance checklists, car service logs & recurring upkeep"
              icon={Wrench}
            >
              <div className="space-y-6">
                <HomeMaintenance />
                <CarMaintenance />
              </div>
            </BentoExpandedModal>
          )}

          {(expandedModule === 'quality' || expandedModule === 'run-of-show') && (
            <BentoExpandedModal
              title="Run of Show & Logistics"
              subtitle="Daily timelines, commitments & quality time"
              icon={CalendarDays}
            >
              <div className="space-y-6">
                <RunOfShow />
                <QualityTime />
              </div>
            </BentoExpandedModal>
          )}

          {expandedModule === 'emotions' && (
            <BentoExpandedModal
              title="Family Hub & Roster"
              subtitle="Household roster, connections & family messages"
              icon={Heart}
            >
              <FamilyHub />
            </BentoExpandedModal>
          )}


          {expandedModule === 'finance' && (
            <BentoExpandedModal
              title="Finance Hub & Bills"
              subtitle="Admin financial tracking & upcoming due dates"
              icon={DollarSign}
            >
              <div className="space-y-6">
                <BillTracker />
                <FinanceHub />
              </div>
            </BentoExpandedModal>
          )}

          {expandedModule === 'rewards' && (
            <BentoExpandedModal
              title="Reward Store & Kids Hub"
              subtitle="Allowance, streaks and redeemable rewards"
              icon={Trophy}
            >
              <div className="space-y-6">
                <RewardStore />
                <KidsHub />
              </div>
            </BentoExpandedModal>
          )}

          {expandedModule === 'kids' && (
            <BentoExpandedModal
              title="Kids Corner"
              subtitle="Kid-friendly chores and activities"
              icon={Trophy}
            >
              <KidsHub />
            </BentoExpandedModal>
          )}

          {expandedModule === 'promises' && (
            <BentoExpandedModal
              title="Promises & Commitments"
              subtitle="Track agreements and accountability"
              icon={Heart}
            >
              <Promises />
            </BentoExpandedModal>
          )}

          {expandedModule === 'custody' && custodyEnabled && (
            <BentoExpandedModal
              title="Custody Calendar & Co-Parent Deck"
              subtitle="Predictable schedules, handoffs & calm swap agreements"
              icon={CalendarDays}
            >
              <BentoCustodyExpanded />
            </BentoExpandedModal>
          )}

          {expandedModule === 'legal-privacy' && (
            <BentoExpandedModal
              title="Privacy Policy"
              subtitle="Official HotMessExpress Data Protection Documentation"
              icon={ShieldCheck}
            >
              <BentoLegalPrivacyExpanded />
            </BentoExpandedModal>
          )}

          {expandedModule === 'legal-terms' && (
            <BentoExpandedModal
              title="Terms of Service"
              subtitle="Official HotMessExpress Terms and Licensing"
              icon={Scale}
            >
              <BentoLegalTermsExpanded />
            </BentoExpandedModal>
          )}
        </Suspense>
      )}
    </div>
  );
};
