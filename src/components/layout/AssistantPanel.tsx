import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import { T } from '../../motion';
import { Sparkles, Send, X, Info, ArrowRight } from 'lucide-react';
import { useStore } from '../../context/AppStore';
import { useUi } from '../../context/UiContext';
import { answer, SUGGESTED_QUESTIONS, type AssistantAnswer } from '../../services/assistant';
import { SimulatedTag } from '../common/ui';
import { cx } from '../../utils/format';

interface Msg { role: 'user' | 'assistant'; text: string; answer?: AssistantAnswer }

export function AssistantPanel() {
  const { assistantOpen, setAssistantOpen } = useUi();
  const { state, now } = useStore();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setAssistantOpen(!assistantOpen);
      }
      if (e.key === 'Escape' && assistantOpen) setAssistantOpen(false);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [assistantOpen, setAssistantOpen]);

  useEffect(() => {
    if (assistantOpen) setTimeout(() => inputRef.current?.focus(), 50);
  }, [assistantOpen]);
  useEffect(() => {
    // Block body: scrollIntoView may return a Promise in newer browsers, which must not be returned to React as a cleanup.
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs]);

  const ask = (q: string) => {
    if (!q.trim()) return;
    const a = answer(state, q, now);
    setMsgs((m) => [...m, { role: 'user', text: q }, { role: 'assistant', text: a.text, answer: a }]);
    setInput('');
  };

  return (
    <AnimatePresence>
    {assistantOpen && (
    <m.div
      className="fixed inset-y-0 right-0 z-[60] flex w-full max-w-[440px] flex-col border-l border-slate-200 bg-white shadow-pop dark:border-white/10 dark:bg-navy-900"
      role="dialog"
      aria-label="PRIVEX Assistant"
      initial={{ x: 32, opacity: 0 }}
      animate={{ x: 0, opacity: 1, transition: T.slow }}
      exit={{ x: 24, opacity: 0, transition: T.exit }}
    >
      <div className="flex items-center gap-3 border-b border-ink-border bg-ink-bg px-5 py-3.5 text-ink-text">
        <span className="grid h-8 w-8 place-items-center rounded-lg border border-ink-border bg-ink-elev">
          <Sparkles className="h-4 w-4 text-brand-400" />
        </span>
        <div className="flex-1">
          <p className="text-sm font-semibold">PRIVEX Assistant</p>
          <p className="text-xs text-ink-muted">Answers from local governance data</p>
        </div>
        <button onClick={() => setAssistantOpen(false)} className="rounded-md p-1.5 text-ink-muted transition-colors hover:bg-ink-elev hover:text-ink-text" aria-label="Close assistant">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
        <div className="flex gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-[12.5px] text-slate-600 dark:border-white/10 dark:bg-white/[0.03] dark:text-slate-400">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <span>Deterministic analysis of PRIVEX data — no external AI service and no API key. Usage-based suggestions rely on stored usage statistics, which are synthetic in the demo organisation.</span>
        </div>
        {msgs.length === 0 && (
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500">Try asking</p>
            <div className="flex flex-col gap-1.5">
              {SUGGESTED_QUESTIONS.map((s) => (
                <button key={s} onClick={() => ask(s)} className="group flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2 text-left text-[13px] text-slate-700 transition-colors duration-150 hover:border-brand-200 hover:bg-brand-50/60 dark:border-white/10 dark:text-slate-300 dark:hover:border-white/20 dark:hover:bg-white/[0.04]">
                  {s}
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" />
                </button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={cx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={cx('max-w-[92%] animate-slideUp rounded-xl px-3.5 py-2.5 text-[13px] leading-relaxed', m.role === 'user' ? 'rounded-br-sm bg-brand-600 text-white' : 'rounded-bl-sm border border-slate-200 bg-slate-50 text-slate-800 dark:border-white/[0.06] dark:bg-white/[0.06] dark:text-slate-200')}>
              {m.answer?.simulated && <div className="mb-1.5"><SimulatedTag label="Simulated recommendation" /></div>}
              <p>{m.text}</p>
              {m.answer?.bullets && m.answer.bullets.length > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {m.answer.bullets.map((b, j) =>
                    m.answer?.intent === 'help' ? (
                      <li key={j}>
                        <button className="link text-left" onClick={() => ask(b)}>{b}</button>
                      </li>
                    ) : (
                      <li key={j} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-current opacity-60" /><span>{b}</span></li>
                    ),
                  )}
                </ul>
              )}
              {m.answer?.links?.map((l) => (
                <Link key={l.to} to={l.to} onClick={() => setAssistantOpen(false)} className="mt-2 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-600 hover:underline dark:text-brand-300">
                  {l.label} <ArrowRight className="h-3 w-3" />
                </Link>
              ))}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <form
        className="flex gap-2 border-t border-slate-100 p-3 dark:border-white/[0.07]"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <input ref={inputRef} className="input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about access, risks, expiries…" aria-label="Ask PRIVEX Assistant" />
        <button className="btn-primary w-10 shrink-0 p-0" type="submit" aria-label="Send" disabled={!input.trim()}>
          <Send className="h-4 w-4" />
        </button>
      </form>
    </m.div>
    )}
    </AnimatePresence>
  );
}
