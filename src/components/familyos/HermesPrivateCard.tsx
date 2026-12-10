import { useEffect, useState } from 'react';
import { Check, Lock, Trash2 } from 'lucide-react';
import { onSyncUpdate } from '@/lib/sync';
import { PRIVATE_CHANGED_EVENT, changePrivate, loadPrivateItems } from '@/lib/hermesPrivate';

/** Items only this person (and anyone they were shared with) can see. */
export default function HermesPrivateCard({ memberId }: { memberId?: string }) {
  const [, setVersion] = useState(0);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const refresh = () => setVersion((v) => v + 1);
    const unsubscribe = onSyncUpdate(refresh);
    window.addEventListener(PRIVATE_CHANGED_EVENT, refresh);
    return () => {
      unsubscribe();
      window.removeEventListener(PRIVATE_CHANGED_EVENT, refresh);
    };
  }, []);

  const rows = memberId ? loadPrivateItems(memberId) : [];
  if (!rows.length) return null;

  const change = async (op: 'complete' | 'delete', list: string, itemId: string) => {
    setBusyId(itemId);
    setError('');
    const result = await changePrivate(op, list, itemId);
    if (!result.ok) setError(result.error ?? 'Could not change that private item.');
    setBusyId('');
  };

  return (
    <details className="rounded-xl border border-white/10 bg-slate-900/70 px-3 py-2 text-sm text-slate-100">
      <summary className="flex cursor-pointer items-center gap-2 font-semibold">
        <Lock className="h-4 w-4 text-amber-300" aria-hidden="true" />
        Private to you ({rows.length})
      </summary>
      <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
        {rows.map(({ list, label, canFinish, item }) => {
          const name = item.text || item.title || item.name || item.feeling || label;
          // The person it was shared with sees who sent it; the sender sees who got it.
          const sharing = item.sharedByName && item.sharedBy !== memberId
            ? `From ${item.sharedByName}`
            : item.sharedWithName ? `Shared with ${item.sharedWithName}` : '';
          return (
            <li key={`${list}:${item.id}`} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                <span className={item.completed ? 'line-through text-slate-400' : ''}>{name}</span>
                <span className="block text-xs text-slate-400">{[label, item.date, sharing].filter(Boolean).join(' · ')}</span>
              </span>
              {canFinish && !item.completed && (
                <button type="button" disabled={busyId === item.id} onClick={() => void change('complete', list, item.id)}
                  className="rounded-lg p-1.5 hover:bg-white/10 disabled:opacity-50" aria-label={`Done: ${name}`}>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span className="sr-only">Done</span>
                </button>
              )}
              <button type="button" disabled={busyId === item.id} onClick={() => void change('delete', list, item.id)}
                className="rounded-lg p-1.5 hover:bg-white/10 disabled:opacity-50" aria-label={`Delete: ${name}`}>
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">Delete</span>
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
    </details>
  );
}
