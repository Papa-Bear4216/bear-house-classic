import React, { useState } from 'react';
import { Brain } from 'lucide-react';
import { authedFetch } from '@/lib/householdAuth';
import { useAppContext } from '@/contexts/AppContext';
import { type HermesModelTier } from '@/lib/hermesModels';

const OPTIONS: { tier: HermesModelTier; label: string; selectedLabel?: string }[] = [
  { tier: 'haiku', label: 'Haiku', selectedLabel: 'Haiku (default)' },
  { tier: 'sonnet', label: 'Sonnet' },
  { tier: 'gemini-flash', label: 'Gemini Flash' },
  { tier: 'gemini-pro', label: 'Gemini Pro' },
];

export function HermesModelPanel() {
  const { hermesModelTier } = useAppContext();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const setTier = async (tier: HermesModelTier) => {
    if (tier === hermesModelTier || busy) return;
    setError('');
    setBusy(true);
    try {
      const res = await authedFetch('/api/hermes-model', {
        method: 'POST',
        body: JSON.stringify({ tier }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Failed to update.');
        return;
      }
      // Takes effect on next session load (AppContext reads it from Supabase).
      window.location.reload();
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-700 overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 bg-slate-900">
        <Brain className="w-4 h-4 text-indigo-400" />
        <span className="font-semibold text-white text-sm">Hermes Reasoning</span>
        <span className="ml-auto text-xs text-slate-500">whole household</span>
      </div>
      <div className="px-4 py-3 space-y-3">
        <p className="text-xs text-slate-400">
          Haiku is fast and cheap. Sonnet reasons better on multi-step requests. Gemini Flash and Gemini Pro
          use the household Google key (or the server Gemini key) and can take over when Claude is out of quota.
        </p>
        {error && <p className="text-rose-400 text-xs">{error}</p>}
        <div className="grid grid-cols-2 gap-2">
          {OPTIONS.map((option) => {
            const selected = hermesModelTier === option.tier;
            const label = selected && option.selectedLabel ? option.selectedLabel : option.label;
            return (
              <button
                key={option.tier}
                onClick={() => setTier(option.tier)}
                disabled={busy}
                aria-pressed={selected}
                className={`text-sm rounded-lg py-2.5 transition disabled:opacity-40 ${
                  selected
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-950 border border-slate-700 text-slate-300 hover:border-slate-600'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
