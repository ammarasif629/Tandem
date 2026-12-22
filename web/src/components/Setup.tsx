import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Check, CircleAlert, CircleCheck, Download, ExternalLink, KeyRound, LoaderCircle, LogOut, RefreshCw, TriangleAlert } from 'lucide-react'
import { api } from '../api.ts'
import { attempt, set, useStore } from '../store.ts'
import { providerNames } from '../../../shared/names.ts'
import type { Activity, InstallState, ModelChoice, ProviderId, Settings, SetupState, SystemCheck } from '../../../shared/types.ts'
import { isMac, system } from '../platform.ts'

export const providerIds: ProviderId[] = ['codex', 'claude']
type Card = SetupState['providers'][ProviderId]
const about: Record<ProviderId, { title: string; maker: string; blurb: string; program: string; keyUrl: string; keySite: string; size: string }> = {
  codex: { title: 'OpenAI', maker: 'GPT models, including Astra', blurb: 'Works with a ChatGPT plan that includes Codex, or with an OpenAI API key.', program: 'Codex', keyUrl: 'https://platform.openai.com/api-keys', keySite: 'platform.openai.com', size: 'about 0.5 GB on disk' },
  claude: { title: 'Claude', maker: 'Claude models from Anthropic', blurb: 'Works with an Anthropic API key, or with a sign-in you make in Claude Code itself.', program: 'Claude Code', keyUrl: 'https://platform.claude.com/settings/keys', keySite: 'platform.claude.com', size: 'about 0.35 GB on disk' },
}
const phaseText: Record<InstallState['phase'], string> = { checking: 'Checking', downloading: 'Downloading', installing: 'Installing', verifying: 'Verifying', done: 'Installed', error: 'Failed' }
const busy = (i: InstallState | null) => !!i && !['done', 'error'].includes(i.phase)
const Ext = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer">{children}<ExternalLink size={12} /></a>

/** Shown wherever an account is missing, so nobody thinks their work went with it. */
export const keptText = 'Your account is disconnected. Your Tandem conversations and memory remain safely stored locally.'

/** Everything about one provider: install, account, sign out, repair. Used by the wizard and by Settings. */
export function ProviderCard({ id }: { id: ProviderId }) {
  const { setup, settings: s } = useStore(), c = setup!.providers[id], a = about[id], [key, setKey] = useState(''), [working, setWorking] = useState(false), [keyError, setKeyError] = useState(''), [leaving, setLeaving] = useState<Activity[] | null>(null)
  const act = async (fn: () => Promise<unknown>) => { setWorking(true); const ok = await attempt(fn); setWorking(false); return ok }
  const install = () => act(() => api.post(`/setup/install/${id}`))
  const saveKey = async () => { setWorking(true); setKeyError(''); try { await api.post(`/setup/key/${id}`, { key: key.trim() }) } catch (e) { setKeyError((e as Error).message) } setKey(''); setWorking(false) }
  const i = c.install, needsInstall = !c.installed || c.outdated, auth = id === 'codex' ? s!.codexAuth : s!.claudeAuth, on = c.connection === 'connected', known = on || c.connection === 'changed'
  const jobs = [s!.plannerProvider === id && ['Planning', s!.plannerModel], s!.coderProvider === id && ['Coding', s!.coderModel]].filter((j): j is string[] => !!j)
  const askSignOut = () => act(async () => setLeaving(await api.get(`/accounts/${id}/activity`)))
  const signOut = async (when?: 'wait' | 'interrupt') => { if (await act(() => api.post(`/accounts/${id}/signout`, { when }))) setLeaving(null); else await askSignOut() }
  return <section className={`provider ${id} ${c.ok ? 'ok' : ''}`} aria-label={a.title}>
    <header><div><h3>{a.title}</h3><p>{a.maker}</p></div><State status={busy(i) || c.signOut === 'signing-out' ? 'busy' : c.ok ? 'ready' : c.connection === 'changed' ? 'attention' : 'todo'} text={busy(i) ? 'Installing' : c.signOut === 'signing-out' ? 'Signing out' : c.ok ? 'Connected' : needsInstall ? c.outdated ? 'Needs updating' : 'Not installed' : c.connection === 'changed' ? 'Account changed' : auth === 'none' ? 'Disconnected' : 'Not connected'} /></header>
    {busy(i) ? <Progress i={i!} /> : needsInstall ? <>
      <p>{c.outdated ? c.problem : <>{a.title} is reached through its official program, {a.program}. Tandem can install it for you, just for your {system} account.</>}</p>
      {i?.phase === 'error' && <p className="problem" role="alert"><CircleAlert size={15} />{i.error}</p>}
      <div className="row"><button className="btn primary" disabled={working} onClick={install}>{i?.phase === 'error' ? <><RefreshCw size={15} />Try again</> : <><Download size={15} />{c.outdated ? 'Install a compatible version' : `Install ${a.program}`}</>}</button><span className="fine">From the publisher's official package, checked before use, {a.size}</span></div>
    </> : <>
      {on && <dl className="account"><dt>Account</dt><dd><b>{c.account}</b></dd><dt>Connection</dt><dd>{c.auth}{c.plan && `, ${c.plan} plan`}</dd>{jobs.map(([job, model]) => <Fragment key={job}><dt>{job} model</dt><dd>{model}</dd></Fragment>)}{!jobs.length && <><dt>Model</dt><dd>Not used for planning or coding right now</dd></>}</dl>}
      {c.connection === 'changed' && <p className="problem" role="alert"><CircleAlert size={15} />{c.problem}</p>}
      {!known && (auth === 'none' || s!.setupComplete) && <p>{keptText}</p>}
      {c.notice && (on || c.connection === 'disconnected') && <p className={c.notice.ok ? 'fine' : 'problem'} role="status">{!c.notice.ok && <CircleAlert size={15} />}{c.notice.text}</p>}
      {c.signOut === 'waiting' ? <div className="confirm" role="status"><State status="busy" text="Signs out as soon as the current work finishes" /><p className="fine">No new work starts with this account until then. If the work is waiting for your answer, answer it first.</p><div className="row"><button className="btn danger" disabled={working} onClick={() => signOut('interrupt')}>Stop the work and sign out</button><button className="btn" onClick={() => act(() => api.del(`/accounts/${id}/signout`))}>Stay signed in</button></div></div>
        : leaving ? <div className="confirm" role="alertdialog" aria-label={`Sign out of ${a.title}`}>
          <b>Sign out of {a.title}?</b>
          {leaving.length > 0 && <><p className="problem"><TriangleAlert size={15} />Signing out now would interrupt work:</p><ul>{leaving.map((w, k) => <li key={k}><b>{w.title}</b>: {w.what}</li>)}</ul></>}
          <p>Your conversations, project memory and settings stay on this computer.{auth === 'apikey' ? ' The saved key is removed from Tandem. It keeps working elsewhere until you delete it on the provider\'s website.' : ` ${a.program} has one sign-in for this whole ${system} account, so ${a.program} is signed out everywhere on this computer, including in other apps.`}</p>
          <div className="row">{leaving.length ? <><button className="btn primary" disabled={working} onClick={() => signOut('wait')}>Wait until it finishes</button><button className="btn danger" disabled={working} onClick={() => signOut('interrupt')}>Stop the work and sign out</button></> : <button className="btn primary" disabled={working} onClick={() => signOut()}>{working ? 'Signing out' : 'Sign Out'}</button>}<button className="btn" disabled={working} onClick={() => setLeaving(null)}>Cancel</button></div></div>
        : <>
          {c.found && <div className="confirm"><p>{a.program} on this computer is signed in as <b>{c.found}</b>. Only one account can be connected, so use this one, or sign out of it before signing in with another.</p><div className="row"><button className="btn" disabled={working} onClick={() => act(() => api.post(`/setup/login/${id}`, { use: c.found }))}>Use this account</button><button className="btn" disabled={working} onClick={askSignOut}><LogOut size={15} />Sign Out</button></div></div>}
          {on && <div className="row"><button className="btn" disabled={working || !!c.signOut} onClick={() => act(() => api.post(`/accounts/${id}/verify`))}><RefreshCw size={15} />Verify Connection</button><button className="btn" disabled={working || !!c.signOut} onClick={askSignOut}><LogOut size={15} />Sign Out</button></div>}
          {on && <p className="fine">To use another account, sign out first. Only one {a.title} account can be connected at a time.</p>}
          {!known && !c.signOut && <Connect {...{ id, c, a, typed: key, setKey, working, saveKey, act, keyError }} />}
        </>}
      {c.updateTo && <div className="row"><button className="link" onClick={install}>Update {a.program} to the tested version {c.updateTo}</button></div>}
      <details className="advanced"><summary>Technical details</summary><dl className="stack"><dt>Program</dt><dd>{a.program} {c.version}, {c.source === 'tandem' ? 'installed by Tandem' : 'already on this computer'}</dd><dt>Location</dt><dd><code>{c.executable}</code></dd></dl>
        <div className="row"><button className="link" disabled={working} onClick={() => act(async () => set({ setup: await api.get('/setup?refresh') }))}>Check again</button><button className="link" disabled={working} onClick={install}>{c.source === 'tandem' ? 'Repair by installing again' : 'Install Tandem\'s own copy'}</button>{c.hasKey && auth !== 'apikey' && <button className="link danger" disabled={working} onClick={() => act(() => api.del(`/setup/key/${id}`))}>Remove the unused saved key</button>}</div></details>
    </>}
  </section>
}
function Connect({ id, c, a, typed, setKey, working, saveKey, act, keyError }: { id: ProviderId; c: Card; a: typeof about['codex']; typed: string; setKey: (s: string) => void; working: boolean; saveKey: () => void; act: (f: () => Promise<unknown>) => Promise<boolean>; keyError: string }) {
  const { status } = useStore()
  const signIn = c.found ? null : <div className="way"><b>{id === 'codex' ? 'Sign in with ChatGPT' : 'Sign in through Claude Code'}</b>
    <p>{id === 'codex' ? 'Your browser opens OpenAI\'s own sign-in page. Tandem never sees your password. Your browser may still remember an earlier account, so check which one the page shows. Codex elsewhere on this computer will use the same account.' : 'Claude Code opens in its own window. Follow its steps there, then come back here. Tandem notices when you\'re done and never sees your password. If a browser page opens, check which account it shows.'}</p>
    {c.login?.error && <p className="problem" role="alert"><CircleAlert size={15} />{c.login.error}</p>}
    {c.login?.waiting ? <div className="row"><State status="busy" text={id === 'codex' ? 'Waiting for you to finish in the browser' : 'Waiting for you to finish in Claude Code'} />{c.login.url && <Ext href={c.login.url}>Open the page again</Ext>}<button className="link" onClick={() => act(() => api.del(`/setup/login/${id}`))}>Cancel</button></div>
      : <button className={`btn ${id === 'codex' ? 'primary' : ''}`} disabled={working} onClick={() => act(() => api.post(`/setup/login/${id}`))}><ExternalLink size={15} />{id === 'codex' ? 'Sign In with ChatGPT' : 'Sign In with Claude Code'}</button>}</div>
  const byKey = <div className="way"><b>Use an API key{id === 'claude' && <em>recommended</em>}</b>
    <p>A key is a long code that lets Tandem use your account, billed by use. Create one at <Ext href={a.keyUrl}>{a.keySite}</Ext> and paste it here. {isMac ? 'It is encrypted with a key in your Mac\'s Keychain,' : 'Windows encrypts it for your account on this computer,'} and it is only ever sent to {a.title === 'Claude' ? 'Anthropic' : 'OpenAI'}.</p>
    {status?.desktop ? <form className="path" onSubmit={e => { e.preventDefault(); saveKey() }}><input type="password" autoComplete="off" spellCheck={false} value={typed} onChange={e => setKey(e.target.value)} placeholder="Paste your key" aria-label={`${a.title} API key`} /><button className="btn" disabled={!typed.trim() || working}><KeyRound size={15} />{working ? 'Checking' : 'Save key'}</button></form> : <p className="fine">Available in the Tandem desktop app.</p>}
    {keyError && <p className="problem" role="alert"><CircleAlert size={15} />{keyError}</p>}
    </div>
  return <div className="ways">{id === 'codex' ? <>{signIn}{byKey}</> : <>{byKey}{signIn}</>}</div>
}
function Progress({ i }: { i: InstallState }) {
  const mb = (n: number) => `${Math.round(n / 1e6)} MB`, steps = ['checking', 'downloading', 'installing', 'verifying'] as const, at = steps.indexOf(i.phase as typeof steps[number])
  return <div className="installing" role="status"><ol>{steps.map((s, k) => <li key={s} className={k < at ? 'past' : k === at ? 'now' : ''}>{phaseText[s]}</li>)}</ol>
    <progress max={i.total || undefined} value={i.phase === 'downloading' && i.total ? i.received : i.phase === 'checking' ? 0 : undefined} aria-label={phaseText[i.phase]} />
    <p className="fine">{i.phase === 'downloading' ? `${mb(i.received)}${i.total ? ` of ${mb(i.total)}` : ''}` : i.phase === 'installing' ? 'Unpacking files' : i.phase === 'verifying' ? 'Checking the publisher\'s signature and starting it once' : 'Getting ready'}</p></div>
}
export function State({ status, text }: { status: 'ready' | 'busy' | 'todo' | 'attention' | 'missing' | 'failed'; text: string }) {
  return <span className={`state ${status}`}>{status === 'busy' ? <LoaderCircle size={15} className="spin" /> : status === 'ready' ? <CircleCheck size={15} /> : status === 'attention' ? <TriangleAlert size={15} /> : <CircleAlert size={15} />}{text}</span>
}

/** Real models from every connected provider, for one role. */
export function ModelPicker({ role, onSaved }: { role: 'planner' | 'coder'; onSaved?: () => void }) {
  const { setup, settings } = useStore(), [lists, setLists] = useState<Partial<Record<ProviderId, ModelChoice[] | string>>>({}), [all, setAll] = useState(false), [saving, setSaving] = useState('')
  const s = settings!, provider = role === 'planner' ? s.plannerProvider : s.coderProvider, model = role === 'planner' ? s.plannerModel : s.coderModel
  const load = (id: ProviderId, refresh = false) => { setLists(l => ({ ...l, [id]: undefined })); api.get<ModelChoice[]>(`/setup/models/${id}${refresh ? '?refresh' : ''}`).then(r => setLists(l => ({ ...l, [id]: r })), e => setLists(l => ({ ...l, [id]: (e as Error).message }))) }
  const ready = providerIds.filter(id => setup!.providers[id].ok).join()
  useEffect(() => { for (const id of providerIds) if (setup!.providers[id].ok) load(id) }, [ready])
  const choose = async (id: ProviderId, m: string) => { setSaving(`${id}/${m}`); if (await attempt(async () => set({ settings: await api.post(`/setup/model/${role}`, { provider: id, model: m }) }))) onSaved?.(); setSaving('') }
  return <div className="models" role="radiogroup" aria-label={role === 'planner' ? 'Planning model' : 'Coding model'}>{providerIds.map(id => {
    const c = setup!.providers[id], list = lists[id]
    return <section key={id} className={id}><h3>{providerNames[id]}<State status={c.ok ? 'ready' : 'todo'} text={c.ok ? 'Connected' : 'Not connected'} /></h3>
      {!c.ok ? <p className="fine">{c.problem} Connect it on the "Connect" step to use its models.</p>
        : typeof list === 'string' ? <p className="problem" role="alert"><CircleAlert size={15} />{list}<button className="link" onClick={() => load(id, true)}>Try again</button></p>
        : !list ? <State status="busy" text="Asking for the models your account can use" />
        : list.filter((m, k) => all || k < 5 || (id === provider && m.id === model)).map(m => { const on = id === provider && m.id === model
          return <button key={m.id} role="radio" aria-checked={on} className={`choice${on ? ' on' : ''}`} disabled={!!saving} onClick={() => choose(id, m.id)}><span className="dot" /><span><b>{m.name}</b>{m.recommended && <em>{providerNames[id]}'s default</em>}<small>{m.description}</small></span>{saving === `${id}/${m.id}` && <LoaderCircle size={15} className="spin" />}</button> })}
      {Array.isArray(list) && list.length > 5 && !all && <button className="link" onClick={() => setAll(true)}>Show {list.length - 5} more</button>}
    </section> })}</div>
}
/** Whether the saved model is really offered by a connected provider. */
const useChosen = (role: 'planner' | 'coder') => {
  const { settings: s, setup } = useStore(), id = role === 'planner' ? s!.plannerProvider : s!.coderProvider, model = role === 'planner' ? s!.plannerModel : s!.coderModel, ok = setup!.providers[id].ok, [found, setFound] = useState<ModelChoice | null>(null)
  useEffect(() => { let live = true; setFound(null); if (ok) api.get<ModelChoice[]>(`/setup/models/${id}`).then(l => { if (live) setFound(l.find(m => m.id === model) ?? null) }, () => {}); return () => { live = false } }, [id, model, ok])
  return { id, model, found }
}

export const styles: [Settings['defaultMode'], string, string][] = [
  ['autonomous', 'Fully autonomous', 'You describe what you want. The planning AI turns it into clear instructions and the coding AI starts right away.'],
  ['review', 'Review before forwarding', 'The same, but you read and can edit the instructions before any work starts.'],
  ['direct', 'Direct coding', 'Your exact words go straight to the coding AI.'],
]
export function Preferences() {
  const { settings } = useStore(), s = settings!, save = (p: Partial<Settings>) => attempt(async () => set({ settings: await api.patch('/settings', p) }))
  const pick = (k: 'maxAutoReplies' | 'contextFiles' | 'historyDays', label: string, hint: string, o: [number, string][]) => <label className="field"><span>{label}<small>{hint}</small></span><select value={s[k]} onChange={e => save({ [k]: Number(e.target.value) })}>{!o.some(x => x[0] === s[k]) && <option value={s[k]}>Custom ({s[k]})</option>}{o.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  const toggle = (k: 'showTokens' | 'trustNewProjects', label: string, hint: string) => <label className="field"><span>{label}<small>{hint}</small></span><input type="checkbox" checked={s[k]} onChange={e => save({ [k]: e.target.checked })} /></label>
  return <>
    <div className="models" role="radiogroup" aria-label="How new conversations start">{styles.map(([m, l, h]) => <button key={m} role="radio" aria-checked={s.defaultMode === m} className={`choice${s.defaultMode === m ? ' on' : ''}`} onClick={() => save({ defaultMode: m })}><span className="dot" /><span><b>{l}</b><small>{h}</small></span></button>)}</div>
    {pick('maxAutoReplies', 'Routine questions', 'When the coding AI asks something small, the planning AI can answer. Decisions that matter always come to you.', [[6, 'Answer for me'], [2, 'Answer a couple, then ask me'], [0, 'Always ask me']])}
    {pick('contextFiles', 'Project files the planning AI reads', 'More files can give better instructions and use more tokens.', [[2, 'Few'], [5, 'Balanced'], [10, 'Many'], [0, 'Overview only']])}
    {pick('historyDays', 'Conversation history', 'Older conversations are deleted from Tandem after this. Your project files are never touched.', [[0, 'Keep everything'], [365, 'Keep one year'], [90, 'Keep 90 days'], [30, 'Keep 30 days']])}
    {toggle('showTokens', 'Show token use', 'How much of your plan or credit each conversation uses')}
    {toggle('trustNewProjects', 'Trust new project folders', 'Lets the coding AI run a project\'s own test and build scripts without asking. Those can run any code, so leave this off if you open projects from other people.')}
  </>
}

const steps = ['Welcome', 'Your computer', 'Connect', 'Planning AI', 'Coding AI', 'Test', 'Preferences', 'Ready'], TEST = 5
export function Wizard({ close, skip }: { close: () => void; skip: () => void }) {
  const { settings, setup, toast } = useStore(), again = settings!.setupComplete, tested = !!setup?.test?.ok
  const [at, setAt] = useState(() => again ? 0 : Math.min(settings!.setupStep, tested ? 7 : TEST)), step = at > TEST && !tested ? TEST : at
  const go = (n: number) => { setAt(n); void attempt(() => api.patch('/settings', { setupStep: n })) }
  const connected = providerIds.some(id => setup!.providers[id].ok), planner = useChosen('planner'), coder = useChosen('coder')
  const [checks, setChecks] = useState<SystemCheck[] | null>(null), check = () => { setChecks(null); void attempt(async () => setChecks(await api.get('/setup/system'))) }
  useEffect(() => { if (step === 1) check(); if (step === 2) void attempt(async () => set({ setup: await api.get('/setup?refresh') })) }, [step])
  const canNext = [true, !!checks && !checks.some(c => c.status === 'missing'), connected && !providerIds.some(id => busy(setup!.providers[id].install)), !!planner.found, !!coder.found, tested, true, true][step]
  const why = ['', checks ? 'Something above has to be fixed first' : 'Checking your computer', 'Connect at least one provider to continue', 'Choose a model to continue', 'Choose a model to continue', 'The test has to pass first', '', ''][step]
  const launch = () => attempt(async () => { await api.post('/setup/finish'); set({ settings: { ...settings!, setupComplete: true, setupStep: 0 } }); close() })
  const t = setup!.test
  return <div className="wizard">
    <header><span className="brand"><span className="rings"><i /><i /></span>Tandem</span>{step > 0 && <ol aria-label="Setup progress">{steps.map((s, i) => <li key={s} className={i < step ? 'past' : i === step ? 'now' : ''} aria-current={i === step ? 'step' : undefined}><button disabled={i >= step} onClick={() => go(i)}>{i < step ? <Check size={11} /> : i + 1}</button><span>{s}</span></li>)}</ol>}{again && <button className="btn" onClick={close}>Close setup</button>}</header>
    <div className="stage" key={step}><div className="page">
      {step === 0 && <div className="hello"><span className="rings big"><i /><i /></span><h1>Welcome to Tandem.</h1><p className="lead">Your two AI models. One intelligent development workspace.</p>
        <div className="roles"><p className="astra"><b>One plans</b>You say what you want in everyday words. The planning AI reads your project and writes clear instructions.</p><p className="claude"><b>One builds</b>The coding AI does the work in your project folder, and the planning AI checks the result.</p></div>
        <button className="btn primary large" onClick={() => go(1)}>Start Setup<ArrowRight size={16} /></button><p className="fine">Takes about ten minutes. You'll need your own OpenAI or Claude account. If you stop, Tandem picks up where you left off.</p></div>}
      {step === 1 && <><h1>Checking your computer</h1><p className="lead">Nothing is changed in this step.</p><ul className="checks">{checks ? checks.map(c => <li key={c.id}><b>{c.label}</b><span>{c.detail}</span><State status={c.status} text={c.status === 'ready' ? 'Ready' : c.status === 'attention' ? 'Needs attention' : 'Missing'} /></li>) : <li><State status="busy" text="Checking" /></li>}
        {checks && providerIds.map(id => { const c = setup!.providers[id]; return <li key={id}><b>{about[id].program}</b><span>{c.installed && !c.outdated ? `Version ${c.version} was found and will be used.` : 'Can be installed in the next step.'}</span><State status={busy(c.install) ? 'busy' : c.installed && !c.outdated ? 'ready' : 'attention'} text={busy(c.install) ? 'Installing' : c.outdated ? 'Needs attention' : c.installed ? 'Ready' : 'Missing'} /></li> })}</ul>
        <button className="btn" disabled={!checks} onClick={check}><RefreshCw size={15} />Check again</button></>}
      {step === 2 && <><h1>Connect your AI accounts</h1><p className="lead">Use your own accounts. Connect both for the full pairing, or just one and let it do both jobs.</p>{providerIds.map(id => <ProviderCard key={id} id={id} />)}
        <p className="fine">Tandem sends your messages and the relevant parts of your project to the providers you connect, and to nobody else. It has no analytics or tracking.</p></>}
      {step === 3 && <><h1>Which AI should understand and improve your instructions?</h1><p className="lead">It reads your request, writes the instructions, answers routine questions and checks results. It can't change files. A quick model works well here.</p><ModelPicker role="planner" /></>}
      {step === 4 && <><h1>Which AI should perform your actual coding and development work?</h1><p className="lead">It edits files and runs commands in your project, and asks you before anything risky. Pick the strongest model you're comfortable using often.</p><ModelPicker role="coder" /></>}
      {step === 5 && <><h1>Let's try it for real</h1><p className="lead">Tandem sends a few short messages to {planner.found?.name ?? planner.model} and {coder.found?.name ?? coder.model}, then has them make one small file together in a temporary folder. Your projects aren't touched. This uses a small amount of your plan or credit.</p>
        {t && <ul className="checks" aria-live="polite">{t.stages.map(s => <li key={s.id}><b>{s.label}</b><span>{s.detail}</span><State status={s.status === 'ok' ? 'ready' : s.status === 'running' ? 'busy' : s.status === 'failed' ? 'failed' : 'todo'} text={{ ok: 'Passed', running: 'Testing', failed: 'Failed', waiting: 'Not run' }[s.status]} /></li>)}</ul>}
        <div className="row"><button className={`btn${tested ? '' : ' primary'}`} disabled={t?.running} onClick={() => attempt(() => api.post('/setup/test'))}>{t?.running ? <><LoaderCircle size={15} className="spin" />Testing</> : t ? 'Run the test again' : 'Run the test'}</button>
          {t && !t.running && !t.ok && <><button className="btn" onClick={() => go(2)}>Back to Connect</button><button className="link" onClick={skip}>Open Tandem without finishing setup</button></>}</div></>}
      {step === 6 && <><h1>How do you like to work?</h1><p className="lead">These are good defaults. You can change all of them later in Settings.</p><Preferences /></>}
      {step === 7 && <div className="hello"><CircleCheck size={44} className="good" /><h1>Tandem is ready.</h1><dl className="summary">
        <dt>Plans and checks</dt><dd><b>{planner.found?.name ?? planner.model}</b>{providerNames[planner.id]}</dd><dt>Writes the code</dt><dd><b>{coder.found?.name ?? coder.model}</b>{providerNames[coder.id]}</dd>
        <dt>Installation</dt><dd><b>Verified</b>Both AIs answered and finished a task together</dd><dt>Working style</dt><dd><b>{styles.find(x => x[0] === settings!.defaultMode)![1]}</b></dd></dl>
        <button className="btn primary large" onClick={launch}>Launch Tandem</button><p className="fine">Next, choose a project folder and say what you'd like to build.</p></div>}
    </div></div>
    {step > 0 && <footer><button className="btn" onClick={() => go(step - 1)}><ArrowLeft size={15} />Back</button><span className="fine" role="status">{canNext ? '' : why}</span>{step < 7 && <button className="btn primary" disabled={!canNext} onClick={() => go(step + 1)}>Next<ArrowRight size={15} /></button>}</footer>}
    {toast && <div className="toast" role="alert" onClick={() => set({ toast: null })}>{toast}</div>}
  </div>
}
