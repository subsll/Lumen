"use client"

import { useEffect, useState } from "react"
import { ExternalLinkIcon, KeyRoundIcon, UnplugIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { type ConnectionState, loadConnections, PROVIDERS, type Provider, saveConnections } from "@/lib/connections"
import { cn } from "@/lib/utils"

export function ConnectionsGrid() {
  const [state, setState] = useState<Record<string, ConnectionState>>({})
  const [editing, setEditing] = useState<Provider | null>(null)

  // localStorage only exists in the browser, so read it after mount.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setState(loadConnections()), [])

  const update = (next: Record<string, ConnectionState>) => {
    setState(next)
    saveConnections(next)
  }

  const connected = Object.keys(state).length

  return (
    <>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span className="size-2 rounded-full bg-brand" />
        {connected} of {PROVIDERS.length} connected
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {PROVIDERS.map((p) => {
          const c = state[p.id]
          return (
            <div
              key={p.id}
              className="flex flex-col gap-6 rounded-2xl bg-card p-5 ring-1 ring-border transition-colors hover:ring-foreground/15"
            >
              <div className="flex items-start gap-4">
                <div className={cn("flex size-12 shrink-0 items-center justify-center rounded-xl text-white shadow-sm", p.tile)}>
                  <p.icon className="size-6" strokeWidth={1.8} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="truncate font-medium">{p.name}</h2>
                    <Switch
                      checked={!!c?.enabled}
                      disabled={!c}
                      aria-label={`Use ${p.name} in lookups`}
                      onCheckedChange={(enabled) => update({ ...state, [p.id]: { ...c!, enabled } })}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">{p.category}</p>
                  <p className="pt-1 text-sm leading-relaxed text-muted-foreground">{p.description}</p>
                </div>
              </div>

              <div className="mt-auto flex items-center gap-2">
                <Button
                  variant={c ? "outline" : "default"}
                  className="h-10 flex-1 rounded-full"
                  onClick={() => setEditing(p)}
                >
                  {c ? (
                    <>
                      <span className="size-1.5 rounded-full bg-brand" /> Connected
                      <span className="font-mono text-xs text-muted-foreground">••••{c.hint}</span>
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
                    onClick={() => {
                      const next = { ...state }
                      delete next[p.id]
                      update(next)
                      toast.success(`${p.name} disconnected`)
                    }}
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
        current={editing ? state[editing.id] : undefined}
        onClose={() => setEditing(null)}
        onSave={(p, key) => {
          update({
            ...state,
            [p.id]: { hint: key.slice(-4), enabled: state[p.id]?.enabled ?? true, connectedAt: new Date().toISOString() },
          })
          toast.success(`${p.name} connected`)
          setEditing(null)
        }}
      />
    </>
  )
}

function KeyDialog({
  provider,
  current,
  onClose,
  onSave,
}: {
  provider: Provider | null
  current?: ConnectionState
  onClose: () => void
  onSave: (p: Provider, key: string) => void
}) {
  const [key, setKey] = useState("")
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
            <DialogTitle>{current ? `Replace ${provider.name} key` : `Connect ${provider.name}`}</DialogTitle>
            <DialogDescription>{provider.description}</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (key.trim().length < 8) return
              onSave(provider, key.trim())
              setKey("")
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
                Lookups are not wired to the backend yet: only the last four characters are kept, in this browser.
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={key.trim().length < 8}>
                {current ? "Replace key" : "Connect"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      )}
    </Dialog>
  )
}
