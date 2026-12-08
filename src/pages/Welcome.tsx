import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Hero } from '@/components/welcome/Hero';
import { AppMockupShowcase } from '@/components/welcome/AppMockupShowcase';
import { FeatureGrid } from '@/components/welcome/FeatureGrid';
import { FamilyRoles } from '@/components/welcome/FamilyRoles';
import { signInWithGoogle } from '@/lib/householdAuth';
import { Flame } from 'lucide-react';

const STEPS = [
  {
    step: '1',
    title: 'Sign in with Google',
    body: 'Create your household or join via invite link. Inviting a kid under 13 asks a guardian to confirm consent first so their privacy stays locked down.',
  },
  {
    step: '2',
    title: 'Get the basics rolling',
    body: 'Chores, the AI room scanner, Kids World monster companion den, pet feeding logs, kid rooms with sealed private journals, morning routines, medication safety logs, and school notes work right away with zero complex setup.',
  },
  {
    step: '3',
    title: 'Toggle & connect only what you want',
    body: 'Optional: Flip on Co-Parenting Mode for two-home schedules & BIFF tone checks, or link read-only bank sync with SimpleFIN, Google Calendar, and Home Assistant scenes. Everything stays off until you turn it on.',
  },
  {
    step: '4',
    title: 'Take 7 days on us',
    body: 'Every new household starts with a full 7-day trial. No credit card required upfront, no sneaky auto-charges, and cancel anytime in two clicks.',
  },
];

export default function Welcome() {
  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 relative overflow-x-hidden selection:bg-cyan-500 selection:text-slate-950">
      {/* Ambient background glows */}
      <div className="fixed -top-40 -right-40 w-[28rem] h-[28rem] rounded-full bg-amber-500/[0.08] blur-[140px] pointer-events-none" />
      <div className="fixed top-1/2 -left-40 w-[28rem] h-[28rem] rounded-full bg-fuchsia-600/[0.07] blur-[140px] pointer-events-none" />
      <div className="fixed -bottom-40 right-1/4 w-[28rem] h-[28rem] rounded-full bg-cyan-500/[0.07] blur-[140px] pointer-events-none" />

      {/* Top Banner: HotMessExpress — A Product of Dysfunction Junction */}
      <aside aria-label="Product attribution" className="w-full bg-gradient-to-r from-cyan-950/40 via-slate-900/60 to-blue-950/40 border-b border-cyan-500/20 backdrop-blur-xl px-4 py-2.5 text-center relative z-20">
        <div className="max-w-4xl mx-auto flex items-center justify-center gap-2 flex-wrap text-xs">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 font-extrabold text-[10px] tracking-wider uppercase shadow-sm">
            🚂 Junction Dispatch
          </span>
          <span className="text-slate-200 font-medium">
            <strong className="text-white font-black">HotMessExpress</strong> — Proudly engineered at{' '}
            <span className="bg-gradient-to-r from-cyan-400 via-sky-300 to-blue-400 bg-clip-text text-transparent font-black tracking-tight">
              Dysfunction Junction
            </span>
            .
          </span>
          <span className="text-slate-400 hidden md:inline font-normal">
            Keeping high-speed chaotic households mostly on the rails.
          </span>
        </div>
      </aside>

      <Hero />

      <section id="how-it-works" className="px-4 py-8 max-w-5xl mx-auto relative z-10">
        <h2 className="text-3xl font-black text-white text-center font-display mb-8">How your household gets started</h2>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {STEPS.map((s) => (
            <div key={s.step} className="rounded-3xl border border-slate-800 bg-slate-900/60 p-5 backdrop-blur-md">
              <div className="text-cyan-400 text-xs font-bold mb-2">Step {s.step}</div>
              <h3 className="text-white font-bold mb-2">{s.title}</h3>
              <p className="text-sm text-slate-300 leading-relaxed">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      <AppMockupShowcase />

      {/* Kids Zone Spotlight */}
      <section className="px-4 py-12 max-w-5xl mx-auto relative z-10">
        <div className="rounded-3xl border border-pink-500/30 bg-gradient-to-br from-[#1f1137]/90 via-[#2a124a]/80 to-[#111936]/90 p-6 sm:p-8 shadow-2xl backdrop-blur-xl relative overflow-hidden">
          <div className="absolute -top-16 -right-16 w-64 h-64 rounded-full bg-pink-500/15 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-16 -left-16 w-64 h-64 rounded-full bg-amber-400/15 blur-3xl pointer-events-none" />
          <div className="relative z-10 text-center max-w-2xl mx-auto mb-8">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-pink-500/20 border border-pink-400/35 text-xs font-extrabold text-pink-200 mb-3">
              <span>👹</span> Built So Kids Actually WANT to Use It
            </div>
            <h2 className="text-2xl sm:text-4xl font-black text-white font-display tracking-tight">
              A full clubhouse, not a boring chore chart
            </h2>
            <p className="text-sm sm:text-base text-purple-100/80 mt-2">
              When kids sign in, they land straight in their own colorful Kids World — with monsters to raise, Bear Bucks to spend, and zero adult clutter.
            </p>
          </div>
          <div className="relative z-10 grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-slate-950/60 border border-pink-400/25 p-4 space-y-2">
              <div className="text-2xl">👹</div>
              <h3 className="text-white font-extrabold text-sm">Monster Den Clubhouse</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Hatch creatures, spin the Gacha Prize Wheel, decorate a drag-and-drop room, and go on habit-fueled adventures.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-950/60 border border-amber-400/25 p-4 space-y-2">
              <div className="text-2xl">🕹️</div>
              <h3 className="text-white font-extrabold text-sm">120Hz Retro Arcade</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Finished routines unlock tokens for Sock Python, Pantry Chomper, and Cosmic Clutter with family leaderboards.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-950/60 border border-purple-400/25 p-4 space-y-2">
              <div className="text-2xl">🔒</div>
              <h3 className="text-white font-extrabold text-sm">Kid Rooms &amp; Sealed Journal</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Unlockable room themes, mood tags, and a device-only private journal parents can never peek into.
              </p>
            </div>
            <div className="rounded-2xl bg-slate-950/60 border border-emerald-400/25 p-4 space-y-2">
              <div className="text-2xl">🐾</div>
              <h3 className="text-white font-extrabold text-sm">“Who Fed the Dog?”</h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Kids log pet meals for bonus Bear Bucks and adventure fuel — with 2-hour double-feeding protection.
              </p>
            </div>
          </div>
        </div>
      </section>

      <FeatureGrid />
      <FamilyRoles />

      <section id="pricing" className="px-4 py-8 max-w-xl mx-auto relative z-10">
        <div className="rounded-3xl border border-slate-800 bg-slate-900/70 p-8 shadow-2xl backdrop-blur-xl">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-xs font-semibold text-cyan-300 mb-4">
            <span>✨</span> Honest Family Pricing
          </div>
          <h2 className="text-2xl font-bold text-white font-display mb-2">One simple plan</h2>
          <p className="text-sm text-slate-300 mb-6">
            Free covers the basics. Premium keeps the lights on and the kids' space growing without ad trackers or data brokers.
          </p>
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-extrabold text-white">$9.99</span>
            <span className="text-slate-400 font-medium">/month after your 7-day trial</span>
          </div>
          <p className="text-sm text-slate-300 mt-3 font-semibold">Includes up to 3 household members. Works for one home — or flip on Co-Parenting Mode for two.</p>
          <p className="text-sm text-slate-400 mt-1">Each additional member is $2.99/month. Pets are always 100% free.</p>
          <div className="my-6 border-t border-slate-800 pt-6">
            <ul className="space-y-2.5 text-sm text-slate-300">
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Bento Grid ADHD Dashboard: zero-friction priority focus cards with deep expanded views
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> AI Room Chore Scanner: photo any room to convert clutter into quick wins
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Kids World Monster Den & Voice Translator: kid-friendly creature companion & homework helper
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Kid rooms & sealed private journal: spend chore points on room themes + device-only journal
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Family Pet Station: real-time “Who Fed the Dog?” log & walk tracker (pets are always free)
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> ADHD-friendly One Next Chore, 5-minute timer & routines
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> 120Hz Retro Canvas Arcade: Sock Python, Pantry Chomper & Cosmic Clutter
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Bedtime wind-down: calming generative soundscape chimes & creature sleep routines
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Popup Family Bulletin Board for floating notes & urgent announcements
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Medication dosing log & allergy safety alerts
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Backpack & School Stuff Adder for flyers & teacher emails
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Receipts & pantry shelf vision scanner to stop duplicate buys
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Read-only SimpleFIN bank sync with compounding review queue
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Home Assistant allowlist & parent-controlled child accounts
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Optional Co-Parenting Mode (toggle on anytime): custody calendar, calm swaps, ROFR rules & BIFF tone check
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> Household data isolation enforced by database access rules
              </li>
              <li className="flex items-start gap-2">
                <span className="text-cyan-400 font-bold">✓</span> No contracts, no card needed for trial, cancel in two clicks
              </li>
            </ul>
          </div>
          <Button
            onClick={() => signInWithGoogle()}
            className="w-full bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-bold py-6 rounded-2xl shadow-xl shadow-cyan-500/25 transition active:scale-[0.98]"
          >
            Start 7-Day Free Trial
          </Button>
          <p className="text-xs text-center text-slate-500 mt-3">No credit card required to start your trial.</p>
        </div>
      </section>

      <section className="text-center px-4 py-20 relative z-10">
        <div className="max-w-xl mx-auto p-8 rounded-3xl bg-gradient-to-b from-slate-900/90 to-slate-950 border border-slate-800 backdrop-blur-xl shadow-2xl">
          <div className="w-12 h-12 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 mx-auto mb-4">
            <Flame className="w-6 h-6 animate-pulse" />
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-white font-display mb-2">Ready to bring calm to the chaos?</h2>
          <p className="text-sm text-slate-300 mb-6 max-w-sm mx-auto">
            Sign in with Google, name your household, and invite your crew. 7-day free trial, no card needed.
          </p>
          <Button
            size="lg"
            onClick={() => signInWithGoogle()}
            className="bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-bold px-8 py-6 rounded-2xl shadow-xl shadow-cyan-500/25 transition active:scale-[0.98]"
          >
            Sign in with Google
          </Button>
        </div>
      </section>

      {/* Clever Footer */}
      <footer className="text-center py-12 px-4 border-t border-slate-800/80 text-xs text-slate-500 relative z-10 space-y-3">
        <p className="flex items-center justify-center gap-2 font-semibold text-slate-300">
          <span>🚂</span>
          <span>HotMessExpress is operated by <strong className="text-cyan-400">Dysfunction Junction</strong>.</span>
        </p>
        <p className="text-[11px] text-slate-500 max-w-md mx-auto leading-relaxed">
          ADHD-friendly FamilyOS for everyday household calm — with optional Co-Parenting Mode whenever you need it. You confirm all scans, drafts, and device actions before they happen.
        </p>
        <div className="flex items-center justify-center gap-4 text-[11px] text-slate-400 pt-2">
          <Link to="/calm-reply" className="hover:text-emerald-400 transition underline underline-offset-2">
            Free Calm Reply Tool
          </Link>
          <span>&bull;</span>
          <Link to="/privacy" className="hover:text-cyan-400 transition underline underline-offset-2">
            Privacy Policy
          </Link>
          <span>&bull;</span>
          <Link to="/terms" className="hover:text-cyan-400 transition underline underline-offset-2">
            Terms of Service
          </Link>
          <span>&bull;</span>
          <a href="mailto:michael@hotmessexpress.lol" className="hover:text-cyan-400 transition">
            Contact Support
          </a>
        </div>
      </footer>
    </div>
  );
}