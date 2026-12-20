"use client"

import { useMemo, useState } from "react"
import { diffLines, type Change } from "diff"
import { EyeIcon, Loader2Icon } from "lucide-react"

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import type { Artifact } from "@/lib/types"
import { cn } from "@/lib/utils"

const MAX_TEXT_BYTES = 8 * 1024 * 1024

function LoadGate({ label, note, onLoad, busy }: { label: string; note: string; onLoad: () => void; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={onLoad}
      disabled={busy}
      className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 text-sm text-muted-foreground transition-colors hover:bg-muted/60"
    >
      {busy ? <Loader2Icon className="size-5 animate-spin" /> : <EyeIcon className="size-5" />}
      <span>{label}</span>
      <span className="text-xs">{note}</span>
    </button>
  )
}

const src = (a: Artifact) => `/api/artifacts/${a.id}/content?disposition=inline`

/** Two screenshots: side by side, as a difference overlay, or with a slider. */
export function ScreenshotCompare({ a, b, labelA, labelB }: { a: Artifact; b: Artifact; labelA: string; labelB: string }) {
  const [shown, setShown] = useState(false)
  const [mode, setMode] = useState("side")
  const [split, setSplit] = useState(50)

  if (a.sha256 === b.sha256) {
    return <p className="text-sm text-muted-foreground">Both screenshots have the same SHA-256, so they are identical, pixel for pixel.</p>
  }
  if (!shown) {
    return <LoadGate label="Show both screenshots" note="Viewing is recorded in the chain of custody of both exhibits" onLoad={() => setShown(true)} />
  }
  return (
    <div className="flex flex-col gap-3">
      <Tabs value={mode} onValueChange={setMode}>
        <TabsList>
          <TabsTrigger value="side">Side by side</TabsTrigger>
          <TabsTrigger value="diff">Difference</TabsTrigger>
          <TabsTrigger value="slider">Slider</TabsTrigger>
        </TabsList>
      </Tabs>
      {mode === "diff" && (
        <p className="text-xs text-muted-foreground">
          Unchanged pixels turn black; anything that moved or changed lights up. Content that shifted down the page shows as a large bright area.
        </p>
      )}
      {mode === "slider" && (
        <label className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="whitespace-nowrap">{labelA}</span>
          <input type="range" min={0} max={100} value={split} onChange={(e) => setSplit(Number(e.target.value))} className="flex-1 accent-primary" aria-label="Slide between the two snapshots" />
          <span className="whitespace-nowrap">{labelB}</span>
        </label>
      )}
      <div className="max-h-[75vh] overflow-auto rounded-lg border bg-muted/30">
        {mode === "side" ? (
          <div className="grid grid-cols-2 gap-px bg-border">
            {[
              [a, labelA],
              [b, labelB],
            ].map(([art, label]) => (
              <figure key={(art as Artifact).id} className="bg-background">
                <figcaption className="sticky top-0 border-b bg-background/95 px-3 py-1.5 text-xs font-medium backdrop-blur">{label as string}</figcaption>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src(art as Artifact)} alt={`Screenshot, ${label}`} className="w-full" />
              </figure>
            ))}
          </div>
        ) : (
          <div className={cn("relative", mode === "diff" && "bg-black")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src(a)} alt={`Screenshot, ${labelA}`} className="block w-full" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={src(b)}
              alt={`Screenshot, ${labelB}`}
              className="absolute inset-x-0 top-0 block w-full"
              style={mode === "diff" ? { mixBlendMode: "difference" } : { clipPath: `inset(0 0 0 ${split}%)` }}
            />
            {mode === "slider" && <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-primary" style={{ left: `${split}%` }} />}
          </div>
        )}
      </div>
    </div>
  )
}

const BLOCK = new Set(
  "address article aside blockquote br dd div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table td th tr ul option button label summary details".split(" "),
)

/** Visible text of an HTML document, one block per line. Nothing is executed or loaded. */
function visibleText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html")
  doc.querySelectorAll("script, style, noscript, template, svg, iframe, head").forEach((n) => n.remove())
  const out: string[] = []
  let line = ""
  const flush = () => {
    const t = line.replace(/\s+/g, " ").trim()
    if (t) out.push(t)
    line = ""
  }
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) {
      line += n.textContent ?? ""
      return
    }
    if (n.nodeType !== Node.ELEMENT_NODE) return
    const el = n as Element
    const block = BLOCK.has(el.tagName.toLowerCase())
    if (block) flush()
    if (el.tagName === "IMG" && el.getAttribute("alt")) line += ` [image: ${el.getAttribute("alt")}] `
    el.childNodes.forEach(walk)
    if (block) flush()
  }
  if (doc.body) walk(doc.body)
  flush()
  return out.join("\n") + "\n"
}

function prettySource(html: string): string {
  return html.replace(/>\s*</g, ">\n<").replace(/\r\n?/g, "\n") + "\n"
}

async function fetchText(a: Artifact): Promise<string> {
  if (a.size_bytes > MAX_TEXT_BYTES) throw new Error(`${a.filename} is too large to compare in the browser`)
  const res = await fetch(`/api/artifacts/${a.id}/content`, { credentials: "same-origin" })
  if (!res.ok) throw new Error(`Could not load ${a.filename} (${res.status})`)
  return res.text()
}

function lines(part: Change): string[] {
  const l = part.value.split("\n")
  if (l[l.length - 1] === "") l.pop()
  return l
}

/** Line diff of the two captured pages, as visible text or as HTML source. */
export function PageTextDiff({ a, b }: { a: Artifact; b: Artifact }) {
  const [html, setHtml] = useState<[string, string] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState("text")
  const [expanded, setExpanded] = useState<Set<number>>(new Set())

  const parts = useMemo(() => {
    if (!html) return null
    const [x, y] = mode === "text" ? [visibleText(html[0]), visibleText(html[1])] : [prettySource(html[0]), prettySource(html[1])]
    return diffLines(x, y)
  }, [html, mode])

  if (a.sha256 === b.sha256) {
    return <p className="text-sm text-muted-foreground">Both HTML files have the same SHA-256, so the page source did not change.</p>
  }
  if (!html) {
    return (
      <div className="flex flex-col gap-2">
        <LoadGate
          label="Load both pages and compare"
          note="Both HTML files are downloaded from the vault; this is recorded in the chain of custody"
          busy={busy}
          onLoad={async () => {
            setBusy(true)
            setError(null)
            try {
              setHtml(await Promise.all([fetchText(a), fetchText(b)]))
            } catch (e) {
              setError((e as Error).message)
            } finally {
              setBusy(false)
            }
          }}
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    )
  }

  const added = parts!.filter((p) => p.added).reduce((n, p) => n + lines(p).length, 0)
  const removed = parts!.filter((p) => p.removed).reduce((n, p) => n + lines(p).length, 0)

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={mode}
          onValueChange={(v) => {
            setMode(v)
            setExpanded(new Set())
          }}
        >
          <TabsList>
            <TabsTrigger value="text">Visible text</TabsTrigger>
            <TabsTrigger value="source">HTML source</TabsTrigger>
          </TabsList>
        </Tabs>
        <span className="text-xs">
          <span className="text-emerald-700 dark:text-emerald-400">+{added} added</span>{" "}
          <span className="text-red-700 dark:text-red-400">−{removed} removed</span>
        </span>
      </div>
      {added + removed === 0 ? (
        <p className="text-sm text-muted-foreground">
          {mode === "text" ? "The visible text is identical; only markup, scripts or styling changed." : "No line-level differences."}
        </p>
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-lg border font-mono text-xs leading-relaxed">
          {parts!.map((p, i) => {
            const ls = lines(p)
            if (!p.added && !p.removed && ls.length > 8 && !expanded.has(i)) {
              return (
                <div key={i}>
                  {ls.slice(0, 3).map((l, j) => (
                    <div key={j} className="px-3 whitespace-pre-wrap text-muted-foreground">  {l}</div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setExpanded(new Set(expanded).add(i))}
                    className="w-full border-y bg-muted/50 px-3 py-1 text-left text-muted-foreground hover:bg-muted"
                  >
                    ⋯ {ls.length - 6} unchanged lines
                  </button>
                  {ls.slice(-3).map((l, j) => (
                    <div key={j} className="px-3 whitespace-pre-wrap text-muted-foreground">  {l}</div>
                  ))}
                </div>
              )
            }
            return ls.map((l, j) => (
              <div
                key={`${i}-${j}`}
                className={cn(
                  "px-3 whitespace-pre-wrap",
                  p.added && "bg-emerald-500/10 text-emerald-900 dark:text-emerald-200",
                  p.removed && "bg-red-500/10 text-red-900 line-through decoration-red-400/50 dark:text-red-200",
                  !p.added && !p.removed && "text-muted-foreground",
                )}
              >
                {p.added ? "+ " : p.removed ? "− " : "  "}
                {l}
              </div>
            ))
          })}
        </div>
      )}
    </div>
  )
}
