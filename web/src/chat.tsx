import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, time, useLive } from './api.ts';

export const Mark = ({ size = 34 }: { size?: number }) => (
  <svg className="mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden><rect width="32" height="32" rx="8" fill="#22c55e" /><path d="M8 12.2 16 8l8 4.2v8.6L16 25l-8-4.2z" fill="none" stroke="#031108" strokeWidth="2.2" strokeLinejoin="round" /><path d="m12 16.3 3 2.9 5.2-5.4" fill="none" stroke="#031108" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
);
interface Msg { id: string; sender: 'agent' | 'ops' | 'customer'; text: string; created_at: string }
export function Bubbles({ messages, me, typing }: { messages: Msg[]; me: 'customer' | 'desk'; typing?: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [messages.length, typing]);
  return (
    <div className="bubbles" role="log" aria-live="polite">
      {messages.map((m) => {
        const mine = me === 'customer' ? m.sender === 'customer' : m.sender !== 'customer';
        return (
          <div key={m.id} className={`bubble ${mine ? 'mine' : 'theirs'} ${m.sender}`} dir="auto">
            {m.sender === 'ops' && <b className="from">{me === 'customer' ? 'Dellivery team' : 'Desk'}</b>}
            <p>{linkify(m.text)}</p><time>{time(m.created_at)}</time>
          </div>
        );
      })}
      {typing && <div className="bubble theirs typing" aria-label="Typing"><i /><i /><i /></div>}
      <div ref={end} />
    </div>
  );
}
const linkify = (t: string) => t.split(/(https:\/\/\S+)/).map((p, i) => (p.startsWith('https://') ? <a key={i} href={p} target="_blank" rel="noreferrer">{p}</a> : p));

/** Reads a message aloud with a voice stored on the device, so the text never leaves it. Null when there is no such voice for the language. */
function useVoice(lang: string | null) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const load = () => setVoices(speechSynthesis.getVoices().filter((v) => v.localService));
    load(); speechSynthesis.addEventListener('voiceschanged', load);
    return () => { speechSynthesis.removeEventListener('voiceschanged', load); speechSynthesis.cancel(); };
  }, []);
  const want = lang === 'hi' ? ['hi'] : lang === 'ta' ? ['ta'] : lang === 'hinglish' ? ['en-IN'] : ['en-IN', 'en'];
  const v = want.map((w) => voices.find((x) => x.lang.replace('_', '-').startsWith(w))).find(Boolean);
  return v ? (text: string) => { const u = new SpeechSynthesisUtterance(text.replace(/https:\S+/g, '')); u.voice = v; u.lang = v.lang; speechSynthesis.cancel(); speechSynthesis.speak(u); } : null;
}

export function Chat({ id, token }: { id: string; token: string }) {
  const path = `/chat/${id}/${token}`;
  const { data, error, reload } = useLive<{ brand: string; opted_out: boolean; suggestions: string[]; language: string | null; messages: Msg[] }>(path, 3000);
  const [text, setText] = useState(''), [pending, setPending] = useState<string | null>(null), [problem, setProblem] = useState('');
  useEffect(() => { if (data) document.title = `Dellivery, ${data.brand} order`; }, [data?.brand]);
  const voice = useVoice(data?.language ?? null);
  async function send(e: FormEvent | null, tap?: string) {
    e?.preventDefault();
    const t = (tap ?? text).trim();
    if (!t || pending) return;
    if (!tap) setText('');
    setPending(t); setProblem('');
    try { await api(path, { text: t }); } catch (err) { setProblem((err as Error).message); if (!tap) setText(t); }
    await reload(); setPending(null);
  }
  if (error && !data) return <main className="chat-page"><div className="empty"><h1>Chat not found</h1><p>{error.message}</p></div></main>;
  const messages = data?.messages ?? [];
  const last = messages.at(-1);
  const shown = pending && !(last?.sender === 'customer' && last.text === pending) ? [...messages, { id: 'pending', sender: 'customer' as const, text: pending, created_at: new Date().toISOString() }] : messages;
  return (
    <main className="chat-page">
      <header><Mark size={40} /><div><h1>Dellivery</h1><p>{data ? `About your ${data.brand} order` : 'Loading…'}</p></div>{voice && last?.sender === 'agent' && <><span className="spacer" /><button onClick={() => voice(last.text)}>Listen</button></>}</header>
      <Bubbles messages={shown} me="customer" typing={!!pending} />
      {problem && <p className="problem" role="alert">{problem}</p>}
      {data?.opted_out && <p className="note">You opted out. Dellivery will not message you here again.</p>}
      {!pending && !!data?.suggestions.length && last?.sender !== 'customer' && <div className="taps" role="group" aria-label="Quick replies">{data.suggestions.map((s) => <button key={s} onClick={() => send(null, s)}>{s}</button>)}</div>}
      <form onSubmit={send}>
        <input aria-label="Message" placeholder="Message" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} autoComplete="off" />
        <button className="primary" disabled={!text.trim() || !!pending} aria-label="Send"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><path d="M3 20.5 21 12 3 3.5V10l12 2-12 2z" fill="currentColor" /></svg></button>
      </form>
    </main>
  );
}
