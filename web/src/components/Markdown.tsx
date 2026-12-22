import { memo, useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { Check, Copy } from 'lucide-react'
import { toast } from '../store.ts'

export function CopyButton({ text, label = 'Copy' }: { text: string | (() => string); label?: string }) {
  const [done, setDone] = useState(false)
  return <button className="icon-btn copy" title={label} aria-label={label} onClick={async () => {
    try { await navigator.clipboard.writeText(typeof text === 'string' ? text : text()); setDone(true); setTimeout(() => setDone(false), 1400) } catch { toast('The clipboard is not available.') }
  }}>{done ? <Check size={14} /> : <Copy size={14} />}</button>
}
function Pre({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLPreElement>(null)
  return <div className="code"><CopyButton label="Copy code" text={() => ref.current?.innerText ?? ''} /><pre ref={ref}>{children}</pre></div>
}
/** Raw HTML is never rendered, and images are shown as links so a reply can't make the page load anything. */
export const Markdown = memo(({ text }: { text: string }) => <div className="md">
  <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: false }]]} components={{
    pre: ({ children }) => <Pre>{children}</Pre>,
    a: ({ href, children }) => /^https?:/.test(href ?? '') ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <code>{children}</code>,
    img: ({ src, alt }) => <a href={String(src)} target="_blank" rel="noreferrer noopener">{alt || 'image'}</a>,
    table: ({ children }) => <div className="table"><table>{children}</table></div>,
  }}>{text}</ReactMarkdown></div>)
