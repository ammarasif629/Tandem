import { useEffect, useState } from 'react'
import { Hourglass, MessageCircleQuestion, ShieldAlert, SquarePen } from 'lucide-react'
import { api } from '../api.ts'
import { attempt, namesOf } from '../store.ts'
import type { Message } from '../../../shared/types.ts'

export function DecisionCard({ m }: { m: Message }) {
  const [busy, setBusy] = useState(false)
  const answer = async (a: object) => { setBusy(true); if (!await attempt(() => api.post(`/decisions/${m.id}`, a))) setBusy(false) }
  const t = m.meta.type
  if (m.meta.status !== 'pending') return <Settled m={m} />
  return <section className={`decision ${t}`} aria-label="Needs your answer"><fieldset disabled={busy}>{t === 'permission' ? <Permission m={m} answer={answer} /> : t === 'prompt' ? <PromptReview m={m} answer={answer} /> : t === 'limit' ? <Limit m={m} answer={async a => { await answer(a); setBusy(false) }} /> : <Question m={m} answer={answer} />}</fieldset></section>
}
type P = { m: Message; answer: (a: object) => void }

function Settled({ m }: { m: Message }) {
  const { type, status, action, tool, input, answer } = m.meta
  if (type === 'prompt') return status === 'expired' || action === 'cancel' ? <p className="event"><SquarePen size={13} />The brief was not sent.</p> : null
  if (type === 'limit') return <p className="event"><Hourglass size={13} />{m.text} {action === 'switch' ? `You switched to ${m.meta.switchTo?.name}.` : action === 'stop' ? 'You chose not to continue automatically.' : action === 'continued' ? 'Tandem waited for the reset.' : 'You continued it yourself.'}</p>
  const label = status === 'expired' ? 'No longer waiting for an answer' : action === 'allow' ? 'You allowed this once' : action === 'allow_similar' ? 'You allowed this and similar commands here' : action === 'deny' ? 'You declined this' : action === 'finish' ? 'You ended the request here' : 'You answered'
  return <article className="settled">{type === 'permission' ? <ShieldAlert size={14} /> : <MessageCircleQuestion size={14} />}<div><b>{label}</b>{tool ? <code>{input?.command ?? input?.file_path ?? input?.url ?? input?.query ?? tool}</code> : <span>{m.text}</span>}{answer && <p>{answer}</p>}</div></article>
}
function Permission({ m, answer }: P) {
  const { tool, input = {}, risks = [], rules = [] } = m.meta, [why, setWhy] = useState('')
  const { coder, t } = namesOf(m), main = input.command ?? input.file_path ?? input.url ?? input.query
  return <><h3><ShieldAlert size={16} />{coder} wants to {['Bash', 'PowerShell'].includes(tool) ? 'run a command' : tool === 'Delete' ? 'delete a file' : ['Write', 'Edit'].includes(tool) ? 'change a file' : `use ${tool}`}</h3>
    {input.description && <p>{input.description}</p>}
    <pre className="out">{main ?? JSON.stringify(input, null, 2)}</pre>
    {input.cwd && <p className="fine">In the folder {input.cwd}</p>}
    {typeof input.diff === 'string' && input.diff && <pre className="out">{input.diff}</pre>}
    {typeof (input.new_string ?? input.content) === 'string' && <pre className="out">{input.new_string ?? input.content}</pre>}
    {risks.length ? <ul className="risks">{risks.map((r: string) => <li key={r}>{r}</li>)}</ul> : <p className="fine">{m.text}. {t("Astra can't approve this for you.")}</p>}
    <input value={why} onChange={e => setWhy(e.target.value)} placeholder={t('If you decline, tell Claude why (optional)')} aria-label="Reason for declining" />
    <div className="row"><button className="btn primary" onClick={() => answer({ action: 'allow' })}>Allow once</button>
      {rules.length > 0 && <button className="btn" title={`Allows ${rules.join(', ')} in this conversation`} onClick={() => answer({ action: 'allow_similar' })}>Allow <code>{rules[0].replace(/^\w+\((.*)\)$/, '$1').slice(0, 40)}</code> in this conversation</button>}
      <button className="btn danger" onClick={() => answer({ action: 'deny', text: why })}>Decline</button></div></>
}
const clock = (t: number) => new Date(t).toLocaleString([], { hour: '2-digit', minute: '2-digit', ...(new Date(t).toDateString() !== new Date().toDateString() && { weekday: 'short', day: 'numeric', month: 'short' }) })
function left(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), min = Math.floor(s % 3600 / 60)
  return d ? `${d} d ${h} h` : h ? `${h} h ${min} min` : min ? `${min} min ${s % 60} s` : `${s} s`
}
function Limit({ m, answer }: P) {
  const { resumeAt, known, awake, switchTo, resumeWith, chosen, problem } = m.meta, [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  return <><h3><Hourglass size={16} />{m.text}</h3>
    <p className="countdown" role="timer"><b>{left(resumeAt - now)}</b><span>until {resumeWith} {known && !problem ? 'continues' : 'tries again'} by itself, at {clock(resumeAt)}</span></p>
    {problem && <p className="fine">It couldn't continue yet. {problem}</p>}
    {!known && <p className="fine">The reset time wasn't reported, so Tandem tries again every 30 minutes.</p>}
    <p className="fine">You can leave now. Keep Tandem open and this computer on{awake ? '. Tandem stops it from falling asleep, but closing the lid still can.' : '. If it is asleep at that time, work continues when it wakes up.'}</p>
    <div className="row">{switchTo && <button className="btn primary" title={`${switchTo.model} codes until the limit resets`} onClick={() => answer({ action: 'switch' })}>Switch to {switchTo.name} now</button>}
      {chosen !== 'wait' && <button className="btn" onClick={() => answer({ action: 'wait' })}>Wait for the reset</button>}
      <button className="btn danger" onClick={() => answer({ action: 'stop' })}>Don't continue automatically</button></div></>
}
function PromptReview({ m, answer }: P) {
  const [text, setText] = useState<string>(m.meta.prompt), { t } = namesOf(m)
  return <><h3><SquarePen size={16} />{t('Check the brief before Claude starts')}</h3>
    <textarea value={text} onChange={e => setText(e.target.value)} rows={Math.min(16, Math.max(4, text.split('\n').length + Math.floor(text.length / 90)))} aria-label={t('Prompt for Claude')} />
    <div className="row"><button className="btn primary" disabled={!text.trim()} onClick={() => answer({ action: 'approve', text })}>{t('Send to Claude')}</button>{text !== m.meta.prompt && <button className="btn" onClick={() => setText(m.meta.prompt)}>Undo edits</button>}<button className="btn danger" onClick={() => answer({ action: 'cancel' })}>Don't send</button></div></>
}
function Question({ m, answer }: P) {
  const multi: any[] = m.meta.questions ?? [{ question: m.text, options: (m.meta.options ?? []).map((label: string) => ({ label })) }]
  const [picked, setPicked] = useState<Record<number, string[]>>({}), [other, setOther] = useState<Record<number, string>>({})
  const value = (i: number) => [...(picked[i] ?? []), other[i]?.trim()].filter(Boolean).join(', '), ready = multi.every((_, i) => value(i))
  const submit = () => answer(m.meta.questions ? { action: 'answer', answers: Object.fromEntries(multi.map((q, i) => [q.question, value(i)])) } : { action: 'answer', text: value(0) })
  return <><h3><MessageCircleQuestion size={16} />{namesOf(m).t(m.meta.from === 'claude' ? 'Claude needs your preference' : 'Astra needs your answer')}</h3>
    {m.meta.reasoning && <p className="fine">{m.meta.reasoning}</p>}
    {multi.map((q, i) => <div key={i} className="question"><p>{q.question}</p>
      <div className="options">{(q.options ?? []).map((o: any) => { const on = picked[i]?.includes(o.label) ?? false
        return <button key={o.label} aria-pressed={on} className={`option${on ? ' on' : ''}`} onClick={() => { setPicked({ ...picked, [i]: q.multiSelect ? on ? picked[i].filter(x => x !== o.label) : [...(picked[i] ?? []), o.label] : on ? [] : [o.label] }); if (!q.multiSelect) setOther({ ...other, [i]: '' }) }}><b>{o.label}</b>{o.description && <span>{o.description}</span>}</button> })}</div>
      <input value={other[i] ?? ''} onChange={e => { setOther({ ...other, [i]: e.target.value }); if (!q.multiSelect && e.target.value) setPicked({ ...picked, [i]: [] }) }} onKeyDown={e => { if (e.key === 'Enter' && ready) submit() }} placeholder={q.options?.length ? 'Or write your own answer' : 'Your answer'} aria-label={`Answer to: ${q.question}`} /></div>)}
    <div className="row"><button className="btn primary" disabled={!ready} onClick={submit}>Send answer</button>{m.meta.canFinish && <button className="btn" onClick={() => answer({ action: 'finish' })}>End here</button>}</div></>
}
