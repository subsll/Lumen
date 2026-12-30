"use client"

import { useState } from "react"
import { Loader2Icon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { send } from "@/lib/client"
import { customKind, TYPE_COLORS, TYPE_ICONS } from "@/lib/graph-types"
import type { GraphType } from "@/lib/types"
import { cn } from "@/lib/utils"

const RING = "outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** Create a node type, or delete one that no graph uses. */
export function GraphTypeDialog({
  open,
  types,
  onOpenChange,
  onCreated,
  onDeleted,
}: {
  open: boolean
  types: GraphType[]
  onOpenChange: (open: boolean) => void
  onCreated: (t: GraphType) => void
  onDeleted: (id: string) => void
}) {
  const [name, setName] = useState("")
  const [icon, setIcon] = useState("tag")
  const [color, setColor] = useState("blue")
  const [busy, setBusy] = useState(false)

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const t = await send<GraphType>("POST", "/api/graph/types", { name, icon, color })
      setName("")
      setIcon("tag")
      setColor("blue")
      onCreated(t)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove(t: GraphType) {
    setBusy(true)
    try {
      await send("DELETE", `/api/graph/types/${t.id}`)
      onDeleted(t.id)
      toast.success(`Type “${t.name}” deleted`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <form onSubmit={create} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>New node type</DialogTitle>
            <DialogDescription>Types can be used in every case. Creating or deleting one is recorded in the chain of custody.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="type-name">Name</FieldLabel>
              <Input id="type-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Vehicle" autoFocus required />
            </Field>
            <Field>
              <FieldLabel>Icon</FieldLabel>
              <div className="grid grid-cols-10 gap-1.5" role="group" aria-label="Icon">
                {Object.entries(TYPE_ICONS).map(([key, Icon]) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={key.replace("-", " ")}
                    aria-pressed={icon === key}
                    title={key.replace("-", " ")}
                    onClick={() => setIcon(key)}
                    className={cn(
                      "flex aspect-square items-center justify-center rounded-md border",
                      RING,
                      icon === key ? TYPE_COLORS[color] : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Icon className="size-4" />
                  </button>
                ))}
              </div>
            </Field>
            <Field>
              <FieldLabel>Colour</FieldLabel>
              <div className="flex gap-2.5" role="group" aria-label="Colour">
                {Object.entries(TYPE_COLORS).map(([key, tile]) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={key}
                    aria-pressed={color === key}
                    title={key}
                    onClick={() => setColor(key)}
                    className={cn("size-7 rounded-full", RING, tile, color === key && "ring-2 ring-foreground ring-offset-2 ring-offset-background")}
                  />
                ))}
              </div>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              Create type
            </Button>
          </DialogFooter>
        </form>
        {types.length > 0 && (
          <div className="grid gap-1 border-t pt-4">
            <div className="text-sm font-medium">Your types</div>
            {types.map((t) => {
              const k = customKind(t)
              return (
                <div key={t.id} className="flex items-center gap-3 text-sm">
                  <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-md", k.tile)}>
                    <k.icon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{t.name}</span>
                  <Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={`Delete type ${t.name}`} onClick={() => remove(t)}>
                    <Trash2Icon />
                  </Button>
                </div>
              )
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
