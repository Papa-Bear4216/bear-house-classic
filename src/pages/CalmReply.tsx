import { Link } from 'react-router';
import { Sparkles, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CalmReplyChecker } from '@/components/calm-reply/CalmReplyChecker';
import { signInWithGoogle } from '@/lib/householdAuth';

export default function CalmReply() {
  return (
    <div className="min-h-screen bg-[#090D16] text-slate-100 relative overflow-x-hidden selection:bg-emerald-500 selection:text-slate-950">
      <div className="fixed -top-40 -right-40 w-[28rem] h-[28rem] rounded-full bg-emerald-500/[0.08] blur-[140px] pointer-events-none" />
      <div className="fixed -bottom-40 -left-40 w-[28rem] h-[28rem] rounded-full bg-cyan-500/[0.07] blur-[140px] pointer-events-none" />

      <header className="relative z-10 max-w-4xl mx-auto px-4 py-5 flex items-center justify-between gap-4">
        <Link to="/welcome" className="flex items-center gap-2.5 text-white hover:opacity-90 transition">
          <span className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-amber-400 via-pink-500 to-violet-600 flex items-center justify-center text-base shadow-md shadow-pink-500/25">
            🚂
          </span>
          <span className="font-display font-black text-sm tracking-tight">HotMessExpress</span>
        </Link>

        <div className="flex items-center gap-2">
          <Link to="/welcome" className="text-xs text-slate-300 hover:text-white px-3 py-1.5">
            Full app
          </Link>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => signInWithGoogle()}
            className="border-slate-700 bg-slate-900/70 hover:bg-slate-800 text-white text-xs font-semibold"
          >
            Sign in
          </Button>
        </div>
      </header>

      <main className="relative z-10 max-w-2xl mx-auto px-4 pt-4 pb-16 space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-xs font-semibold text-emerald-300">
            <Sparkles className="w-3.5 h-3.5" /> Free Calm Reply Tool · No account needed
          </div>
          <h1 className="text-3xl sm:text-4xl font-black text-white tracking-tight font-display">
            Calm Reply
          </h1>
          <p className="text-sm sm:text-base text-slate-300 max-w-xl mx-auto">
            Paste a tense draft for a teacher, landlord, coworker, or ex. Get a calm, clear reply you can copy and send.
          </p>
        </div>

        <section className="rounded-3xl border border-slate-800 bg-slate-900/75 p-5 sm:p-6 shadow-2xl backdrop-blur-xl">
          <CalmReplyChecker surface="public" variant="general" showPrivacyNotice />
        </section>

        <section className="rounded-3xl border border-cyan-500/25 bg-gradient-to-br from-slate-900/90 via-slate-900/80 to-cyan-950/30 p-6 text-center space-y-3 shadow-xl">
          <h2 className="text-lg sm:text-xl font-bold text-white">
            Want less daily chaos across the whole house?
          </h2>
          <p className="text-xs sm:text-sm text-slate-300 max-w-lg mx-auto">
            HotMessExpress pairs Calm Reply with ADHD-friendly chores, meal planning, kids routines, and Hermes Copilot.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <Button
              type="button"
              onClick={() => signInWithGoogle()}
              className="bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-bold text-xs px-5 py-5 rounded-2xl shadow-lg shadow-cyan-500/20"
            >
              Try HotMessExpress Free (7-day trial)
            </Button>
            <Link
              to="/welcome"
              className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-300 hover:text-cyan-200 px-3 py-2"
            >
              Explore the full app <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="relative z-10 text-center py-8 px-4 border-t border-slate-800/80 text-xs text-slate-500">
        <div className="flex items-center justify-center gap-4 text-[11px] text-slate-400">
          <Link to="/welcome" className="hover:text-cyan-400 transition underline underline-offset-2">
            Home
          </Link>
          <span>&bull;</span>
          <Link to="/privacy" className="hover:text-cyan-400 transition underline underline-offset-2">
            Privacy Policy
          </Link>
          <span>&bull;</span>
          <Link to="/terms" className="hover:text-cyan-400 transition underline underline-offset-2">
            Terms of Service
          </Link>
        </div>
      </footer>
    </div>
  );
}
