"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Loader2Icon, SparklesIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { send } from "@/lib/client"
import { formatUTC, shortHash } from "@/lib/format"
import type { AiStatus, AiSummary } from "@/lib/types"

/** Renders the plain-text summary: "Heading:" lines become headings, "- " lines become bullets. */
function SummaryText({ text }: { text: string }) {
  const blocks: React.ReactNode[] = []
  let bullets: string[] = []
  const flush = () => {
    if (bullets.length) {
      blocks.push(
        <ul key={`ul-${blocks.length}`} className="ml-4 list-disc space-y-1 marker:text-muted-foreground">
          {bullets.map((b, i) => (
            <li key={i}>{b}</li>
          ))}
        </ul>,
      )
      bullets = []
    }
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim().replace(/^#+\s*/, "").replace(/\*\*/g, "")
    if (!line) continue
    if (/^[-*•]\s+/.test(line)) {
      bullets.push(line.replace(/^[-*•]\s+/, ""))
    } else if (/^[A-Z][A-Za-z ]{2,40}:$/.test(line)) {
      flush()
      blocks.push(
        <h3 key={`h-${blocks.length}`} className="pt-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase first:pt-0">
          {line.slice(0, -1)}
        </h3>,
      )
    } else {
      flush()
      blocks.push(<p key={`p-${blocks.length}`}>{line}</p>)
    }
  }
  flush()
  return <div className="space-y-2 text-sm leading-relaxed">{blocks}</div>
}

function Meta({ s }: { s: AiSummary }) {
  return (
    <p className="text-xs text-muted-foreground">
      <span className="font-mono">{s.model}</span> via Melious · {formatUTC(s.created_at)} · {s.input_chars.toLocaleString("en-US")} characters
      sent
      {s.prompt_tokens > 0 && ` · ${(s.prompt_tokens + s.completion_tokens).toLocaleString("en-US")} tokens`} · input SHA-256{" "}
      <span className="font-mono" title={s.input_sha256}>
        {shortHash(s.input_sha256, 12)}
      </span>
    </p>
  )
}

/** AI-generated summary of an exhibit. Generated only on request, and every request is recorded in the chain of custody. */
export function AiSummaryCard({ evidenceId, status, initial }: { evidenceId: string; status: AiStatus; initial: AiSummary[] }) {
  const router = useRouter()
  const [items, setItems] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [showOlder, setShowOlder] = useState(false)
  const ready = status.configured && !!status.model
  const [latest, ...older] = items

  async function generate() {
    setBusy(true)
    try {
      const s = await send<AiSummary>("POST", `/api/evidence/${evidenceId}/summary`)
      setItems([s, ...items])
      router.refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparklesIcon className="size-4 text-violet-600 dark:text-violet-400" /> AI summary
        </CardTitle>
        <CardDescription>
          {ready
            ? "Sends this exhibit's text and metadata to Melious (EU-hosted, no training) and records what was sent in the chain of custody."
            : "Get a summary of what this exhibit contains: people, accounts, places, dates and leads."}
        </CardDescription>
        {ready && (
          <CardAction>
            <Button variant={latest ? "outline" : "default"} onClick={generate} disabled={busy}>
              {busy ? <Loader2Icon className="animate-spin" /> : <SparklesIcon />}
              {latest ? "Summarise again" : "Summarise"}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {!ready && (
          <p className="text-sm text-muted-foreground">
            {status.configured ? "Choose a model" : "Add a Melious API key and choose a model"} in{" "}
            <Link href="/settings" className="text-primary hover:underline">
              Settings
            </Link>{" "}
            to enable summaries.
          </p>
        )}
        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" /> Reading the exhibit and asking {status.model}. This can take up to a minute.
          </p>
        )}
        {latest && (
          <div className="flex flex-col gap-3 rounded-lg border bg-violet-500/[0.03] p-4">
            <SummaryText text={latest.summary} />
            <div className="border-t pt-3">
              <Meta s={latest} />
              <p className="mt-1 text-xs text-muted-foreground">AI-generated and not evidence itself. Check every statement against the exhibit.</p>
            </div>
          </div>
        )}
        {older.length > 0 && (
          <div className="flex flex-col gap-3">
            <Button variant="ghost" size="sm" className="self-start" onClick={() => setShowOlder(!showOlder)}>
              {showOlder ? "Hide" : "Show"} {older.length} earlier {older.length === 1 ? "summary" : "summaries"}
            </Button>
            {showOlder &&
              older.map((s) => (
                <div key={s.id} className="flex flex-col gap-3 rounded-lg border p-4 opacity-90">
                  <SummaryText text={s.summary} />
                  <div className="border-t pt-3">
                    <Meta s={s} />
                  </div>
                </div>
              ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
