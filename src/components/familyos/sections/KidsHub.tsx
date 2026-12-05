import { useId } from 'react';
import React, { useState, useEffect } from 'react';
import { Plus, Trash2, CheckCircle2, Circle, BookOpen, Star, Activity, DollarSign, Gamepad2, Sun, GraduationCap, DoorOpen } from 'lucide-react';
import { loadJSON, saveJSON, uid, canDelete } from '@/lib/familyos';
import { onSyncUpdate } from '@/lib/sync';
import { useAppContext } from '@/contexts/AppContext';
import ArcadeHub from '@/components/familyos/arcade/ArcadeHub';
import RoutinesHub from './RoutinesHub';
import SchoolStuffModal from './SchoolStuffModal';
import KidRoom from './KidRoom';
import { useFeatureFlag } from '@/lib/featureFlags';
import { KidsWorldShell } from '@/components/familyos/kids-world/KidsWorldShell';

const SUBJECTS = ['Math', 'English', 'Science', 'History', 'Reading', 'PE', 'Art', 'Other'];
const HW_STATUSES = ['Not Started', 'In Progress', 'Done'];
const DAYS_OF_WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// Homework
interface HWItem {
  id: string;
  kid: string;
  subject: string;
  task: string;
  dueDate: string;
  status: string;
  createdAt: number;
  deletedAt?: number;
}

// Grades
interface GradeEntry {
  id: string;
  kid: string;
  subject: string;
  grade: string;
  date: string;
  notes: string;
  createdAt: number;
}

// Activities
interface ActivityEntry {
  id: string;
  kid: string;
  name: string;
  day: string;
  time: string;
  location: string;
  createdAt: number;
  deletedAt?: number;
}

// Allowance
interface AllowanceEntry {
  id: string;
  kid: string;
  amount: number;
  type: 'earned' | 'spent';
  reason: string;
  date: string;
  createdAt: number;
}

const KidsHub: React.FC = () => {
  const { currentRole, householdMembers } = useAppContext();
  const routinesEnabled = useFeatureFlag('shared_routines');
  const kids = householdMembers.filter((m) => m.role === 'child').map((m) => m.name);
  const [tab, setTab] = useState<'room' | 'homework' | 'grades' | 'activities' | 'allowance' | 'arcade' | 'routines'>('room');
  const activeTab = tab === 'routines' && !routinesEnabled ? 'room' : tab;
  const isAdm = currentRole && canDelete(currentRole);
  const TABS = [
    { id: 'room' as const, label: 'Rooms', icon: DoorOpen },
    ...(routinesEnabled ? [{ id: 'routines' as const, label: 'Routines', icon: Sun }] : []),
    { id: 'homework' as const, label: 'Homework', icon: BookOpen },
    { id: 'grades' as const, label: 'Grades', icon: Star },
    { id: 'activities' as const, label: 'Activities', icon: Activity },
    { id: 'allowance' as const, label: 'Allowance', icon: DollarSign },
    { id: 'arcade' as const, label: 'Arcade', icon: Gamepad2 },
  ];

  const [inMonsterDen, setInMonsterDen] = useState(false);
  const activeHomeworkCount = loadJSON<HWItem[]>('familyos_homework', []).filter(
    (h) => !h.deletedAt && h.status !== 'Done'
  ).length;

  const TAB_STYLES: Record<
    typeof TABS[number]['id'],
    { emoji: string; active: string; badge?: number }
  > = {
    room: { emoji: '🏰', active: 'from-fuchsia-500 to-purple-600 text-white shadow-fuchsia-500/25' },
    routines: { emoji: '☀️', active: 'from-amber-400 to-orange-500 text-slate-950 shadow-amber-500/25' },
    homework: { emoji: '📚', active: 'from-sky-500 to-blue-600 text-white shadow-sky-500/25', badge: activeHomeworkCount },
    grades: { emoji: '⭐', active: 'from-yellow-400 to-amber-500 text-slate-950 shadow-yellow-500/25' },
    activities: { emoji: '⚽', active: 'from-emerald-500 to-teal-600 text-white shadow-emerald-500/25' },
    allowance: { emoji: '🪙', active: 'from-amber-500 to-yellow-500 text-slate-950 shadow-amber-500/25' },
    arcade: { emoji: '🕹️', active: 'from-pink-500 to-rose-600 text-white shadow-pink-500/25' },
  };

  if (inMonsterDen) {
    return <KidsWorldShell onExitKidMode={() => setInMonsterDen(false)} />;
  }

  return (
    <div className="space-y-5">
      {/* Playful Kids Zone Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-pink-500/30 bg-gradient-to-r from-[#1f1137] via-[#2b124c] to-[#1a1f3d] p-4 sm:p-5 shadow-xl">
        <div className="absolute -top-10 -right-10 w-40 h-40 rounded-full bg-pink-500/20 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-10 left-1/3 w-36 h-36 rounded-full bg-amber-400/15 blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 flex items-center justify-center text-2xl shadow-lg shadow-pink-500/30 ring-2 ring-white/20 flex-shrink-0">
              👹
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-xl sm:text-2xl font-black text-white tracking-tight">Kids Zone</h2>
                <span className="px-2 py-0.5 rounded-full bg-amber-400/20 border border-amber-400/40 text-amber-200 text-[10px] font-extrabold uppercase tracking-wider">
                  Clubhouse &amp; Arcade
                </span>
              </div>
              <p className="text-xs text-purple-200/80 mt-0.5">
                Customize your room, crush routines for Bear Bucks, unlock monsters &amp; play 120Hz arcade games.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setInMonsterDen(true)}
              className="px-4 py-2.5 bg-gradient-to-r from-amber-400 via-pink-500 to-purple-600 hover:from-amber-300 hover:to-purple-500 text-white font-black rounded-2xl text-xs flex items-center gap-2 shadow-lg shadow-pink-500/30 active:scale-95 transition"
            >
              <span className="text-base">👹</span> ENTER MONSTER DEN 🚀
            </button>
            <button
              onClick={() => setTab('arcade')}
              className="px-3.5 py-2.5 bg-white/10 hover:bg-white/15 border border-white/15 text-pink-100 font-bold rounded-2xl text-xs flex items-center gap-1.5 active:scale-95 transition"
            >
              <span>🕹️</span> Arcade
            </button>
          </div>
        </div>
      </div>

      {/* Tactile Kid-Friendly Tab Bar */}
      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
        {TABS.map(t => {
          const style = TAB_STYLES[t.id];
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-2xl text-xs sm:text-sm font-bold whitespace-nowrap transition active:scale-95 focus-ring ${
                isActive
                  ? `bg-gradient-to-r ${style.active} shadow-lg`
                  : 'bg-slate-900/70 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
              }`}
            >
              <span>{style.emoji}</span>
              <span>{t.label}</span>
              {style.badge && style.badge > 0 ? (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-black/25 text-[10px] font-black">
                  {style.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {activeTab === 'room' && <KidRoom />}
      {activeTab === 'routines' && routinesEnabled && <RoutinesHub />}
      {activeTab === 'homework' && <HomeworkTab isAdm={!!isAdm} kids={kids} />}
      {activeTab === 'grades' && <GradesTab isAdm={!!isAdm} kids={kids} />}
      {activeTab === 'activities' && <ActivitiesTab isAdm={!!isAdm} kids={kids} />}
      {activeTab === 'allowance' && <AllowanceTab isAdm={!!isAdm} kids={kids} />}
      {activeTab === 'arcade' && <ArcadeHub />}
    </div>
  );
};

export const HomeworkTab: React.FC<{ isAdm: boolean; kids: string[] }> = ({ isAdm, kids: KIDS }) => {
  const formFieldId = useId();
  const [items, setItems] = useState<HWItem[]>(() => loadJSON('familyos_homework', []));
  const [showForm, setShowForm] = useState(false);
  const [showSchoolModal, setShowSchoolModal] = useState(false);
  const schoolAdderEnabled = useFeatureFlag('school_adder');
  const [kid, setKid] = useState(KIDS[0] || '');
  const [subject, setSubject] = useState(SUBJECTS[0]);
  const [task, setTask] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [status, setStatus] = useState('Not Started');
  const [filterKid, setFilterKid] = useState<string>('All');

  const save = (next: HWItem[]) => { setItems(next); saveJSON('familyos_homework', next); };
  useEffect(() => onSyncUpdate((key) => {
    if (key !== 'familyos_homework' && key !== '*') return;
    setItems(loadJSON('familyos_homework', []));
  }), []);

  const add = () => {
    if (!task.trim()) return;
    save([{ id: uid(), kid, subject, task: task.trim(), dueDate, status, createdAt: Date.now() }, ...items]);
    setTask(''); setShowForm(false);
  };

  const setItemStatus = (id: string, s: string) => save(items.map(i => i.id === id ? { ...i, status: s } : i));
  const del = (id: string) => save(items.map(i => i.id === id ? { ...i, deletedAt: Date.now() } : i));

  const active = items.filter(i => !i.deletedAt && (filterKid === 'All' || i.kid === filterKid));

  return (
    <div className="space-y-3">
      {schoolAdderEnabled && (
        <SchoolStuffModal
          open={showSchoolModal}
          onOpenChange={setShowSchoolModal}
          onItemsSaved={() => setItems(loadJSON('familyos_homework', []))}
        />
      )}
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {['All', ...KIDS].map(k => (
            <button key={k} onClick={() => setFilterKid(k)} className={`px-2.5 py-1 rounded-lg text-xs transition focus-ring ${filterKid === k ? 'bg-berry-600 text-white' : 'bg-bark-700 text-cream-400/60 hover:text-white'}`}>{k}</button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {schoolAdderEnabled && (
            <button
              onClick={() => setShowSchoolModal(true)}
              className="flex items-center gap-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg transition shadow-md shadow-emerald-500/20 focus-ring"
              title="Scan flyer or paste school announcements"
            >
              <GraduationCap className="w-3.5 h-3.5" />
              <span>School Ingest</span>
            </button>
          )}
          <button onClick={() => setShowForm(f => !f)} className="flex items-center gap-1 bg-berry-600 hover:bg-berry-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition focus-ring"><Plus className="w-3.5 h-3.5" /> Add</button>
        </div>
      </div>

      {showForm && (
        <div className="bg-bark-700/60 border border-cream-400/10 rounded-xl p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={formFieldId + '-kid-1'} className="text-cream-400/60 text-xs mb-1 block">Kid</label>
              <select id={formFieldId + '-kid-1'} value={kid} onChange={e => setKid(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {KIDS.map(k => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={formFieldId + '-subject-2'} className="text-cream-400/60 text-xs mb-1 block">Subject</label>
              <select id={formFieldId + '-subject-2'} value={subject} onChange={e => setSubject(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {SUBJECTS.map(s => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div className="col-span-2">
              <label htmlFor={formFieldId + '-task-3'} className="text-cream-400/60 text-xs mb-1 block">Task</label>
              <input id={formFieldId + '-task-3'} value={task} onChange={e => setTask(e.target.value)} placeholder="Describe the homework..." className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
            <div>
              <label htmlFor={formFieldId + '-due-date-4'} className="text-cream-400/60 text-xs mb-1 block">Due date</label>
              <input id={formFieldId + '-due-date-4'} type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring" />
            </div>
            <div>
              <label htmlFor={formFieldId + '-status-5'} className="text-cream-400/60 text-xs mb-1 block">Status</label>
              <select id={formFieldId + '-status-5'} value={status} onChange={e => setStatus(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {HW_STATUSES.map(s => <option key={s}>{s}</option>)}
              </select>
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setShowForm(false)} className="text-cream-400/60 text-xs hover:text-white transition focus-ring">Cancel</button>
            <button onClick={add} className="bg-berry-600 hover:bg-berry-500 text-white text-xs px-3 py-1 rounded transition focus-ring">Add</button>
          </div>
        </div>
      )}

      {active.length === 0 && <div className="text-center text-cream-400/60 py-6 text-sm">No homework items. Add one to help keep track of what's due.</div>}

      <div className="space-y-2">
        {active.map(item => (
          <div key={item.id} className={`flex items-start gap-3 bg-bark-700/40 border border-cream-400/10 rounded-xl px-3 py-2.5 ${item.status === 'Done' ? 'opacity-60' : ''}`}>
            <div className={`w-2 h-2 rounded-full mt-1.5 flex-shrink-0 ${KIDS.indexOf(item.kid) % 2 === 0 ? 'bg-berry-400' : 'bg-honey-400'}`} />
            <div className="flex-1 min-w-0">
              <div className={`text-white text-sm ${item.status === 'Done' ? 'line-through text-cream-400/60' : ''}`}>{item.task}</div>
              <div className="text-cream-400/50 text-xs">{item.kid} · {item.subject}{item.dueDate ? ` · Due ${item.dueDate}` : ''}</div>
            </div>
            <select
              value={item.status}
              onChange={e => setItemStatus(item.id, e.target.value)}
              className={`bg-bark-700 border border-cream-400/10 rounded text-xs px-1 py-0.5 outline-none focus-ring ${item.status === 'Done' ? 'text-sage-500' : item.status === 'In Progress' ? 'text-honey-400' : 'text-cream-200'}`}
            >
              {HW_STATUSES.map(s => <option key={s}>{s}</option>)}
            </select>
            {isAdm && (
              <button onClick={() => del(item.id)} className="text-cream-400/60 hover:text-rose-400 transition focus-ring"><Trash2 className="w-3.5 h-3.5" /></button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

const GradesTab: React.FC<{ isAdm: boolean; kids: string[] }> = ({ isAdm, kids: KIDS }) => {
  const formFieldId1 = useId();
  const [entries, setEntries] = useState<GradeEntry[]>(() => loadJSON('familyos_grades', []));
  const [showForm, setShowForm] = useState(false);
  const [kid, setKid] = useState(KIDS[0] || '');
  const [subject, setSubject] = useState(SUBJECTS[0]);
  const [grade, setGrade] = useState('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  const [filterKid, setFilterKid] = useState('All');

  const save = (next: GradeEntry[]) => { setEntries(next); saveJSON('familyos_grades', next); };
  useEffect(() => onSyncUpdate((key) => {
    if (key !== 'familyos_grades' && key !== '*') return;
    setEntries(loadJSON('familyos_grades', []));
  }), []);
  const add = () => {
    if (!grade.trim()) return;
    save([{ id: uid(), kid, subject, grade: grade.trim(), date, notes, createdAt: Date.now() }, ...entries]);
    setGrade(''); setNotes(''); setShowForm(false);
  };
  const del = (id: string) => { if (isAdm) save(entries.filter(e => e.id !== id)); };

  const filtered = entries.filter(e => filterKid === 'All' || e.kid === filterKid);

  const gradeColor = (g: string) => {
    const n = Number.parseFloat(g);
    if (!Number.isNaN(Number(n))) {
      if (n >= 90) return 'text-sage-500';
      if (n >= 80) return 'text-berry-400';
      if (n >= 70) return 'text-honey-400';
      return 'text-rose-400';
    }
    const letter = g.toUpperCase()[0];
    if (letter === 'A') return 'text-sage-500';
    if (letter === 'B') return 'text-berry-400';
    if (letter === 'C') return 'text-honey-400';
    return 'text-rose-400';
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {['All', ...KIDS].map(k => (
            <button key={k} onClick={() => setFilterKid(k)} className={`px-2.5 py-1 rounded-lg text-xs transition focus-ring ${filterKid === k ? 'bg-berry-600 text-white' : 'bg-bark-700 text-cream-400/60 hover:text-white'}`}>{k}</button>
          ))}
        </div>
        <button onClick={() => setShowForm(f => !f)} className="flex items-center gap-1 bg-berry-600 hover:bg-berry-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition focus-ring"><Plus className="w-3.5 h-3.5" /> Add Grade</button>
      </div>

      {showForm && (
        <div className="bg-bark-700/60 border border-cream-400/10 rounded-xl p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={formFieldId1 + '-kid-6'} className="text-cream-400/60 text-xs mb-1 block">Kid</label>
              <select id={formFieldId1 + '-kid-6'} value={kid} onChange={e => setKid(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {KIDS.map(k => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={formFieldId1 + '-subject-7'} className="text-cream-400/60 text-xs mb-1 block">Subject</label>
              <select id={formFieldId1 + '-subject-7'} value={subject} onChange={e => setSubject(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {SUBJECTS.map(s => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={formFieldId1 + '-grade-8'} className="text-cream-400/60 text-xs mb-1 block">Grade</label>
              <input id={formFieldId1 + '-grade-8'} value={grade} onChange={e => setGrade(e.target.value)} placeholder="e.g. 95, A+" className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
            <div>
              <label htmlFor={formFieldId1 + '-date-9'} className="text-cream-400/60 text-xs mb-1 block">Date</label>
              <input id={formFieldId1 + '-date-9'} type="date" value={date} onChange={e => setDate(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring" />
            </div>
            <div className="col-span-2">
              <label htmlFor={formFieldId1 + '-notes-10'} className="text-cream-400/60 text-xs mb-1 block">Notes</label>
              <input id={formFieldId1 + '-notes-10'} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional" className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setShowForm(false)} className="text-cream-400/60 text-xs hover:text-white transition focus-ring">Cancel</button>
            <button onClick={add} className="bg-berry-600 hover:bg-berry-500 text-white text-xs px-3 py-1 rounded transition focus-ring">Save</button>
          </div>
        </div>
      )}

      {filtered.length === 0 && <div className="text-center text-cream-400/60 py-6 text-sm">No grades logged. Log one to start tracking progress over time.</div>}

      <div className="space-y-2">
        {filtered.map(e => (
          <div key={e.id} className="flex items-center gap-3 bg-bark-700/40 border border-cream-400/10 rounded-xl px-3 py-2.5">
            <div className={`w-2 h-2 rounded-full flex-shrink-0 ${KIDS.indexOf(e.kid) % 2 === 0 ? 'bg-berry-400' : 'bg-honey-400'}`} />
            <div className="flex-1 min-w-0">
              <div className="text-white text-sm">{e.kid} · {e.subject}</div>
              <div className="text-cream-400/50 text-xs">{e.date}{e.notes ? ` · ${e.notes}` : ''}</div>
            </div>
            <span className={`text-lg font-bold ${gradeColor(e.grade)}`}>{e.grade}</span>
            {isAdm && <button onClick={() => del(e.id)} className="text-cream-400/60 hover:text-rose-400 transition focus-ring"><Trash2 className="w-3.5 h-3.5" /></button>}
          </div>
        ))}
      </div>
    </div>
  );
};

const ActivitiesTab: React.FC<{ isAdm: boolean; kids: string[] }> = ({ isAdm, kids: KIDS }) => {
  const formFieldId2 = useId();
  const [entries, setEntries] = useState<ActivityEntry[]>(() => loadJSON('familyos_activities_kids', []));
  const [showForm, setShowForm] = useState(false);
  const [kid, setKid] = useState(KIDS[0] || '');
  const [name, setName] = useState('');
  const [day, setDay] = useState('Monday');
  const [time, setTime] = useState('');
  const [location, setLocation] = useState('');

  const save = (next: ActivityEntry[]) => { setEntries(next); saveJSON('familyos_activities_kids', next); };
  useEffect(() => onSyncUpdate((key) => {
    if (key !== 'familyos_activities_kids' && key !== '*') return;
    setEntries(loadJSON('familyos_activities_kids', []));
  }), []);
  const add = () => {
    if (!name.trim()) return;
    save([...entries, { id: uid(), kid, name: name.trim(), day, time, location, createdAt: Date.now() }]);
    setName(''); setTime(''); setLocation(''); setShowForm(false);
  };
  const del = (id: string) => {
    if (isAdm) save(entries.filter(e => e.id !== id));
  };

  const byKid = (k: string) => entries.filter(e => !e.deletedAt && e.kid === k);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-cream-400/60 text-sm">Extracurricular schedule</span>
        <button onClick={() => setShowForm(f => !f)} className="flex items-center gap-1 bg-berry-600 hover:bg-berry-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition focus-ring"><Plus className="w-3.5 h-3.5" /> Add Activity</button>
      </div>

      {showForm && (
        <div className="bg-bark-700/60 border border-cream-400/10 rounded-xl p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={formFieldId2 + '-kid-11'} className="text-cream-400/60 text-xs mb-1 block">Kid</label>
              <select id={formFieldId2 + '-kid-11'} value={kid} onChange={e => setKid(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {KIDS.map(k => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={formFieldId2 + '-activity-name-12'} className="text-cream-400/60 text-xs mb-1 block">Activity name</label>
              <input id={formFieldId2 + '-activity-name-12'} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Soccer" className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
            <div>
              <label htmlFor={formFieldId2 + '-day-13'} className="text-cream-400/60 text-xs mb-1 block">Day</label>
              <select id={formFieldId2 + '-day-13'} value={day} onChange={e => setDay(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {DAYS_OF_WEEK.map(d => <option key={d}>{d}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={formFieldId2 + '-time-14'} className="text-cream-400/60 text-xs mb-1 block">Time</label>
              <input id={formFieldId2 + '-time-14'} value={time} onChange={e => setTime(e.target.value)} placeholder="e.g. 4:00 PM" className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
            <div className="col-span-2">
              <label htmlFor={formFieldId2 + '-location-15'} className="text-cream-400/60 text-xs mb-1 block">Location</label>
              <input id={formFieldId2 + '-location-15'} value={location} onChange={e => setLocation(e.target.value)} placeholder="e.g. City Park Field 3" className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setShowForm(false)} className="text-cream-400/60 text-xs hover:text-white transition focus-ring">Cancel</button>
            <button onClick={add} className="bg-berry-600 hover:bg-berry-500 text-white text-xs px-3 py-1 rounded transition focus-ring">Add</button>
          </div>
        </div>
      )}

      {KIDS.map((k, i) => {
        const kidActivities = byKid(k);
        return (
          <div key={k}>
            <div className={`text-sm font-semibold mb-2 ${i % 2 === 0 ? 'text-berry-400' : 'text-honey-400'}`}>{k}</div>
            {kidActivities.length === 0 && <div className="text-cream-400/60 text-xs mb-3">No activities scheduled.</div>}
            <div className="space-y-1.5 mb-3">
              {kidActivities.map(a => (
                <div key={a.id} className="flex items-center gap-3 bg-bark-700/40 border border-cream-400/10 rounded-lg px-3 py-2">
                  <div className="flex-1 min-w-0">
                    <div className="text-white text-sm">{a.name}</div>
                    <div className="text-cream-400/50 text-xs">{a.day}{a.time ? ` · ${a.time}` : ''}{a.location ? ` · ${a.location}` : ''}</div>
                  </div>
                  {isAdm && <button onClick={() => del(a.id)} className="text-cream-400/60 hover:text-rose-400 transition focus-ring"><Trash2 className="w-3.5 h-3.5" /></button>}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const AllowanceTab: React.FC<{ isAdm: boolean; kids: string[] }> = ({ isAdm, kids: KIDS }) => {
  const formFieldId3 = useId();
  const [entries, setEntries] = useState<AllowanceEntry[]>(() => loadJSON('familyos_allowance', []));
  const [showForm, setShowForm] = useState(false);
  const [kid, setKid] = useState(KIDS[0] || '');
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<'earned' | 'spent'>('earned');
  const [reason, setReason] = useState('');
  const [date, setDate] = useState('');
  const [filterKid, setFilterKid] = useState(KIDS[0] || '');

  const save = (next: AllowanceEntry[]) => { setEntries(next); saveJSON('familyos_allowance', next); };
  useEffect(() => onSyncUpdate((key) => {
    if (key !== 'familyos_allowance' && key !== '*') return;
    setEntries(loadJSON('familyos_allowance', []));
  }), []);
  const add = () => {
    if (!amount || !reason.trim()) return;
    save([{ id: uid(), kid, amount: Number.parseFloat(amount), type, reason: reason.trim(), date, createdAt: Date.now() }, ...entries]);
    setAmount(''); setReason(''); setShowForm(false);
  };
  const del = (id: string) => { if (isAdm) save(entries.filter(e => e.id !== id)); };

  const kidEntries = entries.filter(e => e.kid === filterKid);
  const balance = kidEntries.reduce((s, e) => e.type === 'earned' ? s + e.amount : s - e.amount, 0);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {KIDS.map(k => (
            <button key={k} onClick={() => setFilterKid(k)} className={`px-2.5 py-1 rounded-lg text-xs transition focus-ring ${filterKid === k ? 'bg-berry-600 text-white' : 'bg-bark-700 text-cream-400/60 hover:text-white'}`}>{k}</button>
          ))}
        </div>
        <button onClick={() => setShowForm(f => !f)} className="flex items-center gap-1 bg-berry-600 hover:bg-berry-500 text-white text-xs px-2.5 py-1.5 rounded-lg transition focus-ring"><Plus className="w-3.5 h-3.5" /> Add Entry</button>
      </div>

      <div className={`bg-bark-700/40 border border-cream-400/10 rounded-xl p-3 flex justify-between items-center`}>
        <span className="text-cream-400/60 text-sm">{filterKid}'s balance</span>
        <span className={`text-2xl font-bold ${balance >= 0 ? 'text-sage-500' : 'text-rose-400'}`}>${balance.toFixed(2)}</span>
      </div>

      {showForm && (
        <div className="bg-bark-700/60 border border-cream-400/10 rounded-xl p-3 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={formFieldId3 + '-kid-16'} className="text-cream-400/60 text-xs mb-1 block">Kid</label>
              <select id={formFieldId3 + '-kid-16'} value={kid} onChange={e => setKid(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                {KIDS.map(k => <option key={k}>{k}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor={formFieldId3 + '-type-17'} className="text-cream-400/60 text-xs mb-1 block">Type</label>
              <select id={formFieldId3 + '-type-17'} value={type} onChange={e => setType(e.target.value as 'earned' | 'spent')} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring">
                <option value="earned">Earned</option>
                <option value="spent">Spent</option>
              </select>
            </div>
            <div>
              <label htmlFor={formFieldId3 + '-amount-18'} className="text-cream-400/60 text-xs mb-1 block">Amount ($)</label>
              <input id={formFieldId3 + '-amount-18'} type="number" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
            <div>
              <label htmlFor={formFieldId3 + '-date-19'} className="text-cream-400/60 text-xs mb-1 block">Date</label>
              <input id={formFieldId3 + '-date-19'} type="date" value={date} onChange={e => setDate(e.target.value)} className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs outline-none focus-ring" />
            </div>
            <div className="col-span-2">
              <label htmlFor={formFieldId3 + '-reason-20'} className="text-cream-400/60 text-xs mb-1 block">Reason</label>
              <input id={formFieldId3 + '-reason-20'} value={reason} onChange={e => setReason(e.target.value)} placeholder="e.g. Chores, Treat" className="w-full bg-bark-800 border border-cream-400/10 rounded px-2 py-1.5 text-white text-xs placeholder-cream-400/50 outline-none focus-ring" />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <button onClick={() => setShowForm(false)} className="text-cream-400/60 text-xs hover:text-white transition focus-ring">Cancel</button>
            <button onClick={add} className="bg-berry-600 hover:bg-berry-500 text-white text-xs px-3 py-1 rounded transition focus-ring">Save</button>
          </div>
        </div>
      )}

      {kidEntries.length === 0 && <div className="text-center text-cream-400/60 py-6 text-sm">No allowance entries yet. Log one to start tracking what's owed.</div>}

      <div className="space-y-2">
        {kidEntries.map(e => (
          <div key={e.id} className="flex items-center gap-3 bg-bark-700/40 border border-cream-400/10 rounded-xl px-3 py-2.5">
            <div className={`w-2 h-2 rounded-full flex-shrink-0 ${e.type === 'earned' ? 'bg-sage-500' : 'bg-rose-400'}`} />
            <div className="flex-1 min-w-0">
              <div className="text-white text-sm">{e.reason}</div>
              <div className="text-cream-400/50 text-xs">{e.date}</div>
            </div>
            <span className={`font-semibold ${e.type === 'earned' ? 'text-sage-500' : 'text-rose-400'}`}>
              {e.type === 'earned' ? '+' : '-'}${e.amount.toFixed(2)}
            </span>
            {isAdm && <button onClick={() => del(e.id)} className="text-cream-400/60 hover:text-rose-400 transition focus-ring"><Trash2 className="w-3.5 h-3.5" /></button>}
          </div>
        ))}
      </div>
    </div>
  );
};

export default KidsHub;
