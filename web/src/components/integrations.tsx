"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { ExternalLinkIcon, KeyRoundIcon, Loader2Icon, UnplugIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { get, send } from "@/lib/client"
import { PROVIDERS, type Provider } from "@/lib/integrations"
import type { Integration, IntegrationAccount } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Credits left, read live from the provider. Reading them is free. */
function AccountStatus({ provider }: { provider: string }) {
  const [text, setText] = useState("Checking the account…")
  useEffect(() => {
    const abort = new AbortController()
    get<IntegrationAccount>(`/api/integrations/${provider}/account`, abort.signal)
      .then((a) =>
        setText(
          `${a.search_credits.toLocaleString("en-US")} search credits left` +
            // Credits alone are not enough: DeHashed answers searches with a 401.
            (a.search_access ? "" : ". DeHashed also requires an active search subscription, which this account does not have."),
        ),
      )
      .catch((e: Error) => {
        if (!abort.signal.aborted) setText(e.message)
      })
    return () => abort.abort()
  }, [provider])
  return <p className="text-xs text-muted-foreground">{text}</p>
}

export function IntegrationsGrid({ connected }: { connected: Integration[] }) {
  const router = useRouter()
  const [editing, setEditing] = useState<Provider | null>(null)
  const [busy, setBusy] = useState(false)
  const byId = new Map(connected.map((c) => [c.provider, c]))

  async function disconnect(p: Provider) {
    setBusy(true)
    try {
      await send("DELETE", `/api/integrations/${p.id}`)
      toast.success(`${p.name} disconnected`)
      router.refresh()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PROVIDERS.map((p) => {
          const c = byId.get(p.id)
          return (
            <div key={p.id} className="flex flex-col gap-6 rounded-2xl bg-card p-5 ring-1 ring-border">
              <div className="flex items-start gap-4">
                <div className={cn("flex size-12 shrink-0 items-center justify-center rounded-xl text-white shadow-sm", p.tile)}>
                  <p.icon className="size-6" strokeWidth={1.8} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <h2 className="truncate font-medium">{p.name}</h2>
                  <p className="text-xs text-muted-foreground">{p.category}</p>
                  <p className="pt-1 text-sm leading-relaxed text-muted-foreground">{p.description}</p>
                </div>
              </div>

              {c && <AccountStatus key={c.updated_at} provider={p.id} />}

              <div className="mt-auto flex items-center gap-2">
                <Button variant={c ? "outline" : "default"} className="h-10 flex-1 rounded-full" onClick={() => setEditing(p)}>
                  {c ? (
                    <>
                      <span className="size-1.5 rounded-full bg-brand" /> Connected
                      <span className="font-mono text-xs text-muted-foreground">{c.key_hint}</span>
                    </>
                  ) : (
                    "Connect"
                  )}
                </Button>
                {c && (
                  <Button
                    variant="outline"
                    size="icon-lg"
                    className="rounded-full"
                    title="Disconnect"
                    aria-label={`Disconnect ${p.name}`}
                    disabled={busy}
                    onClick={() => disconnect(p)}
                  >
                    <UnplugIcon />
                  </Button>
                )}
                <Button variant="outline" size="icon-lg" className="rounded-full" asChild title="API documentation">
                  <a href={p.docs} target="_blank" rel="noreferrer noopener" aria-label={`${p.name} API documentation`}>
                    <ExternalLinkIcon />
                  </a>
                </Button>
              </div>
            </div>
          )
        })}
      </div>

      <KeyDialog
        provider={editing}
        replacing={!!editing && byId.has(editing.id)}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          router.refresh()
        }}
      />
    </>
  )
}

function KeyDialog({
  provider,
  replacing,
  onClose,
  onSaved,
}: {
  provider: Provider | null
  replacing: boolean
  onClose: () => void
  onSaved: () => void
}) {
  const [key, setKey] = useState("")
  const [busy, setBusy] = useState(false)

  async function save(p: Provider) {
    setBusy(true)
    try {
      await send<IntegrationAccount>("PUT", `/api/integrations/${p.id}`, { api_key: key })
      setKey("")
      toast.success(`${p.name} connected`)
      onSaved()
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={!!provider}
      onOpenChange={(o) => {
        if (!o) {
          setKey("")
          onClose()
        }
      }}
    >
      {provider && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <div className={cn("mb-2 flex size-10 items-center justify-center rounded-xl text-white", provider.tile)}>
              <provider.icon className="size-5" />
            </div>
            <DialogTitle>{replacing ? `Replace ${provider.name} key` : `Connect ${provider.name}`}</DialogTitle>
            <DialogDescription>{provider.description}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              save(provider)
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="api-key" className="flex items-center gap-2">
                <KeyRoundIcon className="size-4 text-muted-foreground" /> {provider.keyLabel}
              </Label>
              <Input
                id="api-key"
                type="password"
                autoComplete="off"
                autoFocus
                placeholder="Paste your API key"
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Tested with {provider.name} first (free), then encrypted in your vault. It is never sent back to the browser.
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={key.trim().length < 16 || busy}>
                {busy && <Loader2Icon className="animate-spin" />}
                {replacing ? "Replace key" : "Connect"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  )
}
