"use client"

import { Fragment, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { AtSignIcon, DatabaseZapIcon, GlobeIcon, Loader2Icon, ShieldCheckIcon } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { get, send } from "@/lib/client"
import { formatUTC } from "@/lib/format"
import type { BreachCheck, BreachRecord, Selector } from "@/lib/types"

const num = (n: number) => n.toLocaleString("en-US")
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`
export const SENSITIVE = new Set(["password", "hashed_password"])

// Who the record is about first, then how to reach them, then the rest.
const FIELD_ORDER = ["email", "username", "name", "dob", "phone", "address", "company", "social", "url", "ip_address"]
const fieldRank = (f: string) => (FIELD_ORDER.indexOf(f) + 1 || FIELD_ORDER.length + 1)
export const fieldLabel = (f: string) => (({ dob: "date of birth", ip_address: "IP address", url: "URL", vin: "VIN" }) as Record<string, string>)[f] ?? f.replaceAll("_", " ")
const PAGE = 25

/** The leaked records of a check, or of one source in it, fetched from the vault when opened. */
export function BreachRecords({ checkId, source }: { checkId: string; source?: string }) {
  const [items, setItems] = useState<BreachRecord[] | null>(null)
  const [error, setError] = useState("")
  const [filter, setFilter] = useState("")
  const [limit, setLimit] = useState(PAGE)

  useEffect(() => {
    const abort = new AbortController()
    get<{ items: BreachRecord[] }>(`/api/breach-checks/${checkId}/records`, abort.signal)
      .then((r) => setItems(source === undefined ? r.items : r.items.filter((i) => i.source === source)))
      .catch((e: Error) => {
        if (!abort.signal.aborted) setError(e.message)
      })
    return () => abort.abort()
  }, [checkId, source])

  if (error) return <p className="text-sm text-destructive">{error}</p>
  if (!items)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2Icon className="size-4 animate-spin" /> Decrypting the records
      </p>
    )
  const q = filter.trim().toLowerCase()
  const matches = q ? items.filter((r) => [r.source, ...Object.values(r.fields).flat()].some((v) => v.toLowerCase().includes(q))) : items
  return (
    <div className="flex flex-col gap-3">
      {items.length > 5 && (
        <Input
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value)
            setLimit(PAGE)
          }}
          placeholder="Filter by email, name, source…"
          aria-label="Filter records"
        />
      )}
      {matches.slice(0, limit).map((r, i) => (
        <div key={i} className="rounded-md bg-muted/40 p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {source === undefined && <span className="min-w-0 break-words">{r.source}</span>}
            {r.withheld?.map((f) => (
              <Badge key={f} variant={SENSITIVE.has(f) ? "destructive" : "outline"} className="font-normal" title="Leaked, but not kept by Lumen">
                {fieldLabel(f)} leaked, not kept
              </Badge>
            ))}
          </div>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[110px_1fr]">
            {Object.entries(r.fields)
              .sort(([a], [b]) => fieldRank(a) - fieldRank(b) || a.localeCompare(b))
              .map(([f, values]) => (
                <Fragment key={f}>
                  <dt className="text-xs text-muted-foreground first-letter:uppercase sm:pt-0.5">{fieldLabel(f)}</dt>
                  <dd className="min-w-0 break-words">
                    {values.map((v, j) => (
                      <div key={j}>{v}</div>
                    ))}
                  </dd>
                </Fragment>
              ))}
          </dl>
        </div>
      ))}
      {matches.length === 0 && <p className="text-sm text-muted-foreground">No records match this filter.</p>}
      {matches.length > limit && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setLimit(limit + 100)}>
          Show more ({num(matches.length - limit)} left)
        </Button>
      )}
    </div>
  )
}

function Result({ check: c }: { check: BreachCheck }) {
  const [all, setAll] = useState(false)
  const [open, setOpen] = useState(false)
  const shown = all ? c.sources : c.sources.slice(0, 8)
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm break-all">{c.selector}</span>
        {c.total > 0 ? (
          <Badge variant="destructive">Found in {plural(c.sources.length, "source")}</Badge>
        ) : (
          <Badge variant="secondary">
            <ShieldCheckIcon /> No records
          </Badge>
        )}
      </div>
      {shown.length > 0 && (
        <ul className="divide-y text-sm">
          {shown.map((s) => (
            <li key={s.name} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
              <span className="min-w-0 flex-1 font-medium break-words">{s.name}</span>
              <span className="text-xs text-muted-foreground">{plural(s.records, "record")}</span>
              <span className="flex w-full flex-wrap gap-1">
                {s.exposed.map((f) => (
                  <Badge key={f} variant={SENSITIVE.has(f) ? "destructive" : "outline"} className="font-normal">
                    {fieldLabel(f)}
                  </Badge>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {c.sources.length > 8 && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${c.sources.length} sources`}
        </Button>
      )}
      {c.records_sha256 && (
        <Button variant="outline" size="sm" className="self-start" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide records" : `Show ${plural(c.records_read, "record")}`}
        </Button>
      )}
      {open && <BreachRecords checkId={c.id} />}
      {c.records_read > 0 && !c.records_sha256 && (
        <p className="text-sm text-muted-foreground">This check did not keep its records. Check again to see the emails, names and other details.</p>
      )}
      <p className="border-t pt-3 text-xs text-muted-foreground">
        DeHashed · {formatUTC(c.created_at)} · {plural(c.total, "record")}
        {c.selector_type === "domain" && c.accounts > 0 && ` · ${plural(c.accounts, "different address", "different addresses")} at this domain`}
        {c.records_read < c.total && ` · only the first ${num(c.records_read)} records were read, so sources may be missing`}
      </p>
    </div>
  )
}

/** Checks email addresses and domains from an exhibit against breach data. Runs only on request, because it costs credits. */
export function BreachCheckCard({ evidenceId, connected, initial }: { evidenceId: string; connected: boolean; initial: BreachCheck[] }) {
  const router = useRouter()
  const [items, setItems] = useState(initial)
  const [found, setFound] = useState<Selector[] | null>(null)
  const [typed, setTyped] = useState("")
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    if (!connected) return
    const abort = new AbortController()
    get<{ items: Selector[] }>(`/api/evidence/${evidenceId}/selectors`, abort.signal)
      .then((r) => setFound(r.items))
      .catch((e: Error) => {
        if (abort.signal.aborted) return
        setFound([])
        toast.error(e.message)
      })
    return () => abort.abort()
  }, [connected, evidenceId])

  if (!connected && items.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <DatabaseZapIcon className="size-4 text-violet-600 dark:text-violet-400" /> Breach check
          </CardTitle>
          <CardDescription>
            Check email addresses and domains in this exhibit against known breaches.{" "}
            <Link href="/integrations" className="text-primary hover:underline">
              Connect DeHashed
            </Link>{" "}
            to enable this.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }

  async function check(selector: string) {
    setBusy(selector)
    try {
      const r = await send<{ check: BreachCheck; credits: number }>("POST", `/api/evidence/${evidenceId}/breach-checks`, { selector })
      setItems((list) => [r.check, ...list])
      setTyped("")
      toast.success(`Checked ${r.check.selector}`, { description: `${plural(r.credits, "DeHashed credit")} left` })
      router.refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const checked = new Set(items.map((i) => i.selector))
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <DatabaseZapIcon className="size-4 text-violet-600 dark:text-violet-400" /> Breach check
        </CardTitle>
        <CardDescription>
          Sends the address or domain you pick to DeHashed and records it in the chain of custody. Each check uses 1 credit. Results are
          kept encrypted in your vault, without leaked passwords.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {connected && (
          <>
            {found === null ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" /> Looking for addresses and domains in this exhibit
              </p>
            ) : found.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {found.map((s) => (
                  <Button key={s.value} variant="outline" size="sm" className="max-w-full" disabled={busy !== null} onClick={() => check(s.value)}>
                    {busy === s.value ? <Loader2Icon className="animate-spin" /> : s.type === "email" ? <AtSignIcon /> : <GlobeIcon />}
                    <span className="truncate">
                      {checked.has(s.value) ? "Check again: " : "Check "}
                      {s.value}
                    </span>
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No email addresses or domains found in this exhibit&apos;s details or text. You can enter one below.</p>
            )}
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                if (typed.trim()) check(typed.trim())
              }}
            >
              <Input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="name@example.com or example.com"
                aria-label="Email address or domain to check"
                autoComplete="off"
                maxLength={320}
              />
              <Button type="submit" variant="outline" disabled={!typed.trim() || busy !== null}>
                {busy !== null && busy === typed.trim() && <Loader2Icon className="animate-spin" />}
                Check
              </Button>
            </form>
          </>
        )}
        {items.map((c) => (
          <Result key={c.id} check={c} />
        ))}
      </CardContent>
    </Card>
  )
}
