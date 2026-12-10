import React, { useState, useEffect, useRef } from 'react';
import { Bot, Send, Trash2, Zap, Loader2, Sparkles, AlertCircle } from 'lucide-react';
import { useAppContext } from '@/contexts/AppContext';
import HermesPrivateCard from '@/components/familyos/HermesPrivateCard';
import { hasPrivateRequest } from '@/lib/hermesPrivate';
import { getAccessToken } from '@/lib/householdAuth';
import { apiUrl } from '@/lib/api';
import { executeAction, type Action } from '@/lib/hermesActionExecutor';
import { collectKnownLabels } from '@/lib/hermesKnownLabels';
import { composeHermesReply, type ActionOutcome } from '@/lib/hermesTruth';
import { buildSystemPrompt, extractClientSnapshot } from '@/lib/hermesPrompt';
import {
  type TriadChatMessage,
  hydrateScopedChat,
  persistScopedChat,
  purgeChatSession,
  executeTriadJsonPipeline,
} from '@/lib/triadFusion';
import { useBentoGrid } from '../BentoGridContext';
import { hermesModelIdForTier } from '@/lib/hermesModels';

export const BentoHermesChatPreview: React.FC = () => {
  const { scope } = useBentoGrid();
  const { hermesModelTier } = useAppContext();
  const [messages, setMessages] = useState<TriadChatMessage[]>(() => hydrateScopedChat(scope));

  useEffect(() => {
    setMessages(hydrateScopedChat(scope));
  }, [scope]);

  const latestMsg = messages[messages.length - 1];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-violet-300 font-semibold">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span>Hermes Copilot Active</span>
        </div>
        <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-500/30 text-violet-300">
          Tier: {hermesModelTier}
        </span>
      </div>

      <div className="p-3 rounded-2xl bg-white/[0.03] border border-white/5 space-y-1.5">
        <div className="text-[11px] text-slate-400 font-medium">Recent Stream Fragment:</div>
        <div className="text-xs text-slate-200 line-clamp-2 leading-relaxed italic">
          {latestMsg ? (
            <span>&ldquo;{latestMsg.text}&rdquo;</span>
          ) : (
            <span className="text-slate-500">
              &ldquo;Hey! I&apos;m Hermes, your family copilot. Ask what&apos;s for dinner, check chores, or summarize tasks.&rdquo;
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 pt-1">
        {["What's on my plate?", "Any overdue chores?", "Dinner ideas"].map((chip) => (
          <span
            key={chip}
            className="text-[10px] px-2 py-1 rounded-xl bg-violet-500/10 border border-violet-500/20 text-violet-200 font-medium"
          >
            {chip}
          </span>
        ))}
      </div>
    </div>
  );
};

export const BentoHermesChatExpanded: React.FC = () => {
  const { scope, expandedModule } = useBentoGrid();
  const { householdMembers, currentUser, currentRole, hermesModelTier } = useAppContext();
  const [messages, setMessages] = useState<TriadChatMessage[]>(() => hydrateScopedChat(scope));
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Hydrate strictly for this scope
  useEffect(() => {
    const loaded = hydrateScopedChat(scope);
    if (loaded.length === 0) {
      const welcome: TriadChatMessage = {
        role: 'assistant',
        text: `Hey ${currentUser?.name || 'friend'}! I'm Hermes. What can I help you tackle today?`,
        ts: Date.now(),
      };
      setMessages([welcome]);
      persistScopedChat(scope, [welcome]);
    } else {
      setMessages(loaded);
    }
  }, [scope, currentUser?.name]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  // Cleanup abort controller on unmount or collapse
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleClearChat = () => {
    if (confirm('Clear chat history for your session? (Triad Clear-Chat Protocol)')) {
      purgeChatSession(scope.householdId, scope.memberId);
      const resetMsg: TriadChatMessage = {
        role: 'assistant',
        text: 'Chat history cleared. What should we organize next?',
        ts: Date.now(),
      };
      setMessages([resetMsg]);
      persistScopedChat(scope, [resetMsg]);
    }
  };

  const handleSend = async (override?: string) => {
    const text = (override || input).trim();
    if (!text || loading) return;
    setInput('');
    setError(null);

    const userMsg: TriadChatMessage = { role: 'user', text, ts: Date.now() };
    const nextList = [...messages, userMsg];
    setMessages(nextList);
    persistScopedChat(scope, nextList);
    setLoading(true);

    // Cancel any previous request
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();

    try {
      const token = await getAccessToken();
      const systemPrompt = buildSystemPrompt(householdMembers, currentUser?.name, currentRole);
      const payload = {
        messages: nextList.map((m) => ({ role: m.role, content: m.text })),
        system: systemPrompt, // Backward-compatible until the server context builder consumes clientSnapshot.
        surface: 'bento-copilot',
        currentModule: expandedModule || 'hermes-chat',
        clientSnapshot: extractClientSnapshot(systemPrompt),
        enableTools: true,
        maxTokens: 4096,
        model: hermesModelIdForTier(hermesModelTier),
      };

      const result = await executeTriadJsonPipeline<{ text?: string; actions?: Action[]; notice?: string }>(
        apiUrl('/api/chat'),
        payload,
        {
          signal: abortControllerRef.current.signal,
          timeoutMs: 70_000,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }
      );

      if (!result.ok) {
        throw new Error(result.error || 'Failed to communicate with Hermes');
      }

      const outcomes: ActionOutcome[] = [];
      const isAdult = currentRole === 'admin' || currentRole === 'superadmin';
      const canControlDevices = currentUser?.canControlDevices ?? isAdult;
      const defaultPerson = currentUser?.name || householdMembers[0]?.name || 'General';
      for (const action of result.data?.actions || []) {
        if (!isAdult && ['manageMember', 'notifyPerson', 'addBill', 'updateBill', 'markBillPaid', 'clearWeekMeals'].includes(action.type)) {
          outcomes.push({ ok: false, result: `Permission denied (admin required): ${action.type}`, type: action.type });
          continue;
        }
        if (!isAdult && action.type === 'queryHousehold' && action.params?.domain === 'bills') {
          outcomes.push({ ok: false, result: 'Bills are not available to this account', type: action.type });
          continue;
        }
        if (!canControlDevices && ['controlDevice', 'discoverSmartHome'].includes(action.type)) {
          outcomes.push({ ok: false, result: `Permission denied (smart home access required): ${action.type}`, type: action.type });
          continue;
        }
        if (action.type === 'controlDevice' && ['unlock', 'open_cover'].includes(String(action.params?.service || ''))) {
          if (!window.confirm(`Hermes wants to ${String(action.params.service).replace('_', ' ')} ${action.params.entityId}. Confirm?`)) {
            outcomes.push({ ok: false, result: 'Cancelled by user (security confirmation declined)', type: action.type });
            continue;
          }
        }
        if (action.type === 'clearWeekMeals' || (action.type === 'genericAction' && action.params?.op === 'clear')) {
          const target = action.type === 'clearWeekMeals' ? 'the entire weekly meal plan' : `all items in ${action.params?.domain}`;
          if (!window.confirm(`Hermes wants to clear ${target}. Confirm?`)) {
            outcomes.push({ ok: false, result: 'Cancelled by user (clear confirmation declined)', type: action.type });
            continue;
          }
        }
        const { result: actionResult, ok, kind } = await executeAction(action, defaultPerson, householdMembers, scope.memberId || undefined, { allowMoney: isAdult, privateTurn: hasPrivateRequest(result.data?.actions, text) });
        outcomes.push({ ok, result: actionResult, type: action.type, kind });
      }

      const modelText = [result.data?.notice, result.data?.text || result.rawText].filter(Boolean).join('\n\n');
      const replyText = composeHermesReply(modelText, outcomes, collectKnownLabels())
        || modelText
        || 'Hermes did not send a reply. Try again.';
      const assistantMsg: TriadChatMessage = {
        role: 'assistant',
        text: replyText,
        ts: Date.now(),
      };

      const updated = [...nextList, assistantMsg];
      setMessages(updated);
      persistScopedChat(scope, updated);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      // Collapsing the card aborts the request on purpose. A timeout used to
      // share that wording, so the user message was saved with no reply and no error.
      if (msg === 'Request aborted') return;
      setError(msg);
      const assistantMsg: TriadChatMessage = { role: 'assistant', text: msg, ts: Date.now() };
      const updated = [...nextList, assistantMsg];
      setMessages(updated);
      persistScopedChat(scope, updated);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-[70vh] max-h-[700px] space-y-4">
      {/* Control Strip */}
      <div className="flex items-center justify-between pb-3 border-b border-white/10">
        <div className="flex items-center gap-2">
          <Bot className="w-5 h-5 text-violet-400" />
          <span className="text-sm font-bold text-white">Triad Fusion Copilot Stream</span>
          <span className="text-xs text-slate-400">({messages.length} messages scoped)</span>
        </div>
        <button
          onClick={handleClearChat}
          title="Triad Clear-Chat Protocol"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-200 border border-white/10 text-xs font-semibold transition"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear Chat</span>
        </button>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto space-y-3.5 pr-2 scrollbar-thin">
        <HermesPrivateCard memberId={currentUser?.id} />
        {messages.map((m, i) => (
          <div
            key={i}
            className={`flex items-start gap-2.5 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            {m.role === 'assistant' && (
              <div className="w-7 h-7 rounded-full bg-violet-500/20 border border-violet-500/40 text-violet-300 flex items-center justify-center flex-shrink-0 mt-1">
                <Bot className="w-4 h-4" />
              </div>
            )}
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'bg-amber-500 text-slate-950 font-medium'
                  : 'bg-white/5 border border-white/10 text-slate-100'
              }`}
            >
              <div className="whitespace-pre-wrap">{m.text}</div>
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 text-violet-300 text-xs animate-pulse p-2">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Hermes is thinking...</span>
          </div>
        )}

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input Box */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="flex items-center gap-2 pt-2 border-t border-white/10"
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Hermes anything or give an action..."
          className="flex-1 bg-white/5 border border-white/15 rounded-2xl px-4 py-3 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-amber-400 focus:ring-1 focus:ring-amber-400/20 transition"
        />
        <button
          type="submit"
          disabled={!input.trim() || loading}
          className="flex items-center justify-center p-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 disabled:opacity-40 transition font-bold"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
