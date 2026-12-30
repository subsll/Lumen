"use client"

import "@xyflow/react/dist/style.css"

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  ConnectionMode,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  getBezierPath,
  Handle,
  type InternalNode,
  MarkerType,
  type Node,
  type NodeProps,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useInternalNode,
  useNodesState,
  useReactFlow,
} from "@xyflow/react"
import {
  ArrowUpRightIcon,
  EyeIcon,
  EyeOffIcon,
  FileIcon,
  GlobeIcon,
  Loader2Icon,
  MaximizeIcon,
  MinimizeIcon,
  PlusIcon,
  LocateFixedIcon,
  Trash2Icon,
  XIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react"
import { toast } from "sonner"

import { IntegrityBadge } from "@/components/badges"
import { BreachRecords, fieldLabel, SENSITIVE } from "@/components/breach-check"
import { GraphTypeDialog } from "@/components/graph-type-dialog"
import { PlatformIcon } from "@/components/platform-icon"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { get, send } from "@/lib/client"
import { BREACH_KIND, BUILT_IN_KINDS, customKind, EVIDENCE_KIND, type KindStyle } from "@/lib/graph-types"
import { detectPlatform } from "@/lib/platforms"
import type { CaseGraph, GraphLink, GraphNode } from "@/lib/types"
import { cn } from "@/lib/utils"

/** Every type a node can have: the built-in ones, then the investigator's own. */
const KindsContext = createContext<KindStyle[]>(BUILT_IN_KINDS)
const OTHER = BUILT_IN_KINDS[BUILT_IN_KINDS.length - 1]
const findKind = (kinds: KindStyle[], k: string) =>
  k === "evidence" ? EVIDENCE_KIND : k === "breach" ? BREACH_KIND : (kinds.find((e) => e.value === k) ?? OTHER)

const hiddenTypesKey = (caseId: string) => `lumen.graph.hidden.${caseId}`

/** Hidden types are a view setting, so they stay in this browser. */
function loadHiddenTypes(caseId: string): Set<string> {
  if (typeof window === "undefined") return new Set()
  try {
    return new Set(JSON.parse(localStorage.getItem(hiddenTypesKey(caseId)) ?? "[]") as string[])
  } catch {
    return new Set()
  }
}

function saveHiddenTypes(caseId: string, types: Set<string>) {
  try {
    localStorage.setItem(hiddenTypesKey(caseId), JSON.stringify([...types]))
  } catch {
    // Storage blocked or full: the choice then lasts until the page is closed.
  }
}

type GNode = Node<{ node: GraphNode }, "item">
type GEdge = Edge<{ label: string; derived?: boolean }, "floating">
type Selection = { type: "node" | "link"; id: string } | null

function toFlowNode(n: GraphNode): GNode {
  return { id: n.id, type: "item", position: { x: n.x, y: n.y }, data: { node: n } }
}

function toFlowEdge(l: GraphLink): GEdge {
  return {
    id: l.id,
    source: l.source_id,
    target: l.target_id,
    type: "floating",
    data: { label: l.label, derived: l.derived },
    deletable: !l.derived,
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16, color: "#8a8a8a" },
  }
}

// ---- nodes ----

function NodeIcon({ node }: { node: GraphNode }) {
  const kinds = useContext(KindsContext)
  if (node.kind === "evidence") {
    const platform = node.evidence_kind === "web_capture" ? detectPlatform(node.source) : null
    if (platform) return <PlatformIcon platform={platform} className="size-5" />
    const Icon = node.evidence_kind === "web_capture" ? GlobeIcon : FileIcon
    return <Icon className="size-5" />
  }
  const Icon = findKind(kinds, node.kind).icon
  return <Icon className="size-5" />
}

function ItemNode({ data, selected }: NodeProps<GNode>) {
  const n = data.node
  const k = findKind(useContext(KindsContext), n.kind)
  const subtitle = n.kind === "evidence" ? n.exhibit_ref : k.label
  return (
    <div
      className={cn(
        "flex w-64 items-center gap-3 rounded-xl border bg-card p-3 text-card-foreground shadow-xs transition-shadow",
        selected ? "border-foreground shadow-md ring-1 ring-foreground" : "hover:shadow-sm",
      )}
    >
      <Handle type="target" position={Position.Top} className="size-2.5! border-muted-foreground/60! bg-background!" />
      <div
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-lg border",
          k.tile,
        )}
      >
        <NodeIcon node={n} />
      </div>
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{n.label}</div>
        <div className={cn("truncate text-xs text-muted-foreground", n.kind === "evidence" && "font-mono")}>{subtitle}</div>
      </div>
      <Handle type="source" position={Position.Bottom} className="size-2.5! border-muted-foreground/60! bg-background!" />
    </div>
  )
}

// ---- edges: drawn between the nearest sides of two nodes, wherever they are ----

function center(n: InternalNode) {
  const w = n.measured.width ?? 0
  const h = n.measured.height ?? 0
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + h / 2, w, h }
}

/** Where the line from a's centre to b's centre leaves a's box, and on which side. */
function anchor(a: InternalNode, b: InternalNode): { x: number; y: number; pos: Position } {
  const ca = center(a)
  const cb = center(b)
  const dx = cb.x - ca.x
  const dy = cb.y - ca.y
  if (Math.abs(dy) * ca.w > Math.abs(dx) * ca.h) {
    return dy > 0 ? { x: ca.x, y: ca.y + ca.h / 2, pos: Position.Bottom } : { x: ca.x, y: ca.y - ca.h / 2, pos: Position.Top }
  }
  return dx > 0 ? { x: ca.x + ca.w / 2, y: ca.y, pos: Position.Right } : { x: ca.x - ca.w / 2, y: ca.y, pos: Position.Left }
}

function FloatingEdge({ id, source, target, markerEnd, data, selected }: EdgeProps<GEdge>) {
  const s = useInternalNode(source)
  const t = useInternalNode(target)
  const { setNodes, setEdges } = useReactFlow()
  if (!s || !t) return null
  const a = anchor(s, t)
  const b = anchor(t, s)
  const [path, lx, ly] = getBezierPath({
    sourceX: a.x,
    sourceY: a.y,
    sourcePosition: a.pos,
    targetX: b.x,
    targetY: b.y,
    targetPosition: b.pos,
  })
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={20}
        style={{ stroke: selected ? "var(--foreground)" : "var(--muted-foreground)", strokeWidth: selected ? 2 : 1.25, strokeDasharray: data?.derived ? "5 4" : undefined }}
      />
      {data?.label && (
        <EdgeLabelRenderer>
          <div
            className={cn(
              "nodrag nopan pointer-events-auto absolute max-w-48 cursor-pointer truncate rounded-full border bg-background px-2.5 py-0.5 text-xs shadow-xs",
              selected && "border-foreground",
            )}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            onClick={() => {
              setNodes((ns) => ns.map((n) => (n.selected ? { ...n, selected: false } : n)))
              setEdges((es) => es.map((e) => ({ ...e, selected: e.id === id })))
            }}
          >
            {data.label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

const nodeTypes = { item: ItemNode }
const edgeTypes = { floating: FloatingEdge }

// ---- side panel ----

function BreachInspector({
  node,
  readOnly,
  onRemove,
  onClose,
}: {
  node: GraphNode
  readOnly: boolean
  onRemove: () => void
  onClose: () => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const b = node.breach
  return (
    <InspectorShell eyebrow="DeHashed" title="Breach" onClose={onClose}>
      <div className="flex items-center gap-3">
        <div className={cn("flex size-12 shrink-0 items-center justify-center rounded-xl border", BREACH_KIND.tile)}>
          <NodeIcon node={node} />
        </div>
        <div className="min-w-0 font-semibold break-words">{node.label}</div>
      </div>
      {b && (
        <div className="flex flex-wrap gap-1">
          {b.exposed.map((f) => (
            <Badge key={f} variant={SENSITIVE.has(f) ? "destructive" : "outline"} className="font-normal">
              {fieldLabel(f)}
            </Badge>
          ))}
        </div>
      )}
      <div className="border-dotted-rule" />
      {b?.checks.map((c) => (
        <div key={c.check_id} className="flex flex-col gap-2 text-sm">
          <div className="font-mono text-xs break-all">{c.selector}</div>
          <div className="text-xs text-muted-foreground">
            {c.records.toLocaleString("en-US")} {c.records === 1 ? "record" : "records"} · found through{" "}
            <Link href={`/evidence/${c.evidence_id}`} className="font-mono text-foreground underline underline-offset-4">
              {c.exhibit_ref}
            </Link>
          </div>
          {c.has_records ? (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              aria-expanded={open === c.check_id}
              onClick={() => setOpen(open === c.check_id ? null : c.check_id)}
            >
              {open === c.check_id ? "Hide records" : "Show records"}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">This check did not keep its records. Check again on the exhibit to see them.</p>
          )}
          {open === c.check_id && <BreachRecords checkId={c.check_id} source={node.label} />}
        </div>
      ))}
      {!readOnly && (
        <Button variant="outline" onClick={onRemove}>
          Remove from graph
        </Button>
      )}
    </InspectorShell>
  )
}

function NodeInspector({
  node,
  readOnly,
  onSaved,
  onRemove,
  onClose,
}: {
  node: GraphNode
  readOnly: boolean
  onSaved: (n: GraphNode) => void
  onRemove: () => void
  onClose: () => void
}) {
  const kinds = useContext(KindsContext)
  const [kind, setKind] = useState(node.kind)
  const [label, setLabel] = useState(node.label)
  const [notes, setNotes] = useState(node.notes)
  const [saving, setSaving] = useState(false)
  const dirty = kind !== node.kind || label !== node.label || notes !== node.notes
  const isEvidence = node.kind === "evidence"

  async function save() {
    setSaving(true)
    try {
      await send("PATCH", `/api/graph/nodes/${node.id}`, { kind, label, notes })
      onSaved({ ...node, kind, label: label.trim(), notes: notes.trim() })
      toast.success("Entity updated")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <InspectorShell
      eyebrow={isEvidence ? node.exhibit_ref : findKind(kinds, node.kind).label}
      title={isEvidence ? "Evidence" : "Entity"}
      onClose={onClose}
    >
      <div className="flex items-center gap-3">
        <div
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-xl border",
            findKind(kinds, kind).tile,
          )}
        >
          <NodeIcon node={{ ...node, kind }} />
        </div>
        <div className="min-w-0">
          <div className="truncate font-semibold">{node.label}</div>
          {isEvidence && node.source && <div className="truncate text-xs text-muted-foreground">{node.source}</div>}
        </div>
      </div>
      <div className="border-dotted-rule" />
      {isEvidence ? (
        <div className="space-y-4 text-sm">
          {node.integrity_status && <IntegrityBadge status={node.integrity_status} />}
          <p className="text-muted-foreground">
            The exhibit itself cannot be changed here. Draw links from this node to connect it to people, accounts and other exhibits.
          </p>
          <div className="flex flex-col gap-2">
            <Button asChild>
              <Link href={`/evidence/${node.evidence_id}`}>
                Open exhibit <ArrowUpRightIcon />
              </Link>
            </Button>
            {!readOnly && (
              <Button variant="outline" onClick={onRemove}>
                Remove from graph
              </Button>
            )}
          </div>
        </div>
      ) : (
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel>Type</FieldLabel>
            <Select value={kind} onValueChange={setKind} disabled={readOnly}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {kinds.map((k) => (
                  <SelectItem key={k.value} value={k.value}>
                    {k.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="entity-label">Name</FieldLabel>
            <Input id="entity-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} disabled={readOnly} />
          </Field>
          <Field>
            <FieldLabel htmlFor="entity-notes">Notes</FieldLabel>
            <Textarea id="entity-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={4000} disabled={readOnly} />
          </Field>
          {!readOnly && (
            <div className="flex items-center justify-between gap-2">
              <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={onRemove}>
                <Trash2Icon /> Delete
              </Button>
              <Button onClick={save} disabled={!dirty || !label.trim() || saving}>
                {saving && <Loader2Icon className="animate-spin" />}
                Save changes
              </Button>
            </div>
          )}
        </FieldGroup>
      )}
    </InspectorShell>
  )
}

function LinkInspector({
  link,
  from,
  to,
  readOnly,
  onSaved,
  onRemove,
  onClose,
}: {
  link: GraphLink
  from?: GraphNode
  to?: GraphNode
  readOnly: boolean
  onSaved: (label: string) => void
  onRemove: () => void
  onClose: () => void
}) {
  const [label, setLabel] = useState(link.label)
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      await send("PATCH", `/api/graph/links/${link.id}`, { label })
      onSaved(label.trim())
      toast.success("Link updated")
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <InspectorShell eyebrow="Link" title="Relationship" onClose={onClose}>
      <div className="space-y-2 text-sm">
        <div className="truncate rounded-lg border px-3 py-2 font-medium">{from?.label ?? "—"}</div>
        <div className="pl-3 text-xs text-muted-foreground">↓ {link.label || "linked to"}</div>
        <div className="truncate rounded-lg border px-3 py-2 font-medium">{to?.label ?? "—"}</div>
      </div>
      <div className="border-dotted-rule" />
      <form
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <FieldGroup className="gap-4">
          <Field>
            <FieldLabel htmlFor="link-label">Label</FieldLabel>
            <Input
              id="link-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. posted, owns, mentioned in"
              maxLength={200}
              disabled={readOnly}
              autoFocus={!readOnly && !link.label}
            />
            {link.derived && <p className="text-xs text-muted-foreground">Added by Lumen from a breach check, so it cannot be changed.</p>}
          </Field>
          {!readOnly && (
            <div className="flex items-center justify-between gap-2">
              <Button type="button" variant="ghost" className="text-destructive hover:text-destructive" onClick={onRemove}>
                <Trash2Icon /> Delete
              </Button>
              <Button type="submit" disabled={label.trim() === link.label || saving}>
                {saving && <Loader2Icon className="animate-spin" />}
                Save label
              </Button>
            </div>
          )}
        </FieldGroup>
      </form>
    </InspectorShell>
  )
}

function InspectorShell({
  eyebrow,
  title,
  onClose,
  children,
}: {
  eyebrow?: string
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <div className="absolute inset-y-3 right-3 z-10 flex w-80 max-w-[calc(100%-1.5rem)] flex-col gap-5 overflow-y-auto rounded-2xl border bg-background p-5 shadow-lg">
      <div className="flex items-center gap-2">
        {eyebrow && <span className="truncate rounded-full border px-2.5 py-0.5 font-mono text-xs">{eyebrow}</span>}
        <span className="text-sm font-semibold">{title}</span>
        <Button variant="ghost" size="icon-sm" className="ml-auto" onClick={onClose} aria-label="Close">
          <XIcon />
        </Button>
      </div>
      {children}
    </div>
  )
}

// ---- add entity ----

function AddEntityDialog({
  kind,
  onOpenChange,
  onCreate,
}: {
  kind: KindStyle | null
  onOpenChange: (open: boolean) => void
  onCreate: (kind: string, label: string, notes: string) => Promise<void>
}) {
  const [label, setLabel] = useState("")
  const [notes, setNotes] = useState("")
  const [busy, setBusy] = useState(false)

  return (
    <Dialog
      open={kind !== null}
      onOpenChange={(o) => {
        if (!o) {
          setLabel("")
          setNotes("")
        }
        onOpenChange(o)
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            if (!kind || !label.trim()) return
            setBusy(true)
            try {
              await onCreate(kind.value, label, notes)
              setLabel("")
              setNotes("")
            } finally {
              setBusy(false)
            }
          }}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>Add to the graph{kind && `: ${kind.label}`}</DialogTitle>
            <DialogDescription>Entities are your interpretation, not evidence. Adding one is recorded in the chain of custody.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="new-entity-label">Name</FieldLabel>
              <Input id="new-entity-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} autoFocus required />
            </Field>
            <Field>
              <FieldLabel htmlFor="new-entity-notes">Notes</FieldLabel>
              <Textarea id="new-entity-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={4000} />
            </Field>
          </FieldGroup>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!label.trim() || busy}>
              {busy && <Loader2Icon className="animate-spin" />}
              Add to graph
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

// ---- canvas ----

function ToolbarButton({ label, onClick, children }: { label: string; onClick?: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="outline" size="icon" onClick={onClick} aria-label={label}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function GraphCanvas({ caseId, readOnly }: { caseId: string; readOnly: boolean }) {
  const flow = useReactFlow<GNode, GEdge>()
  const [graph, setGraph] = useState<CaseGraph | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nodes, setNodes, onNodesChange] = useNodesState<GNode>([])
  const [edges, setEdges, onEdgesChange] = useEdgesState<GEdge>([])
  const [adding, setAdding] = useState<KindStyle | null>(null)
  const [typesOpen, setTypesOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [hiddenTypes, setHiddenTypes] = useState<Set<string>>(() => loadHiddenTypes(caseId))

  const load = useCallback(async () => {
    try {
      const g = await get<CaseGraph>(`/api/cases/${caseId}/graph`)
      setGraph(g)
      setNodes(g.nodes.filter((n) => !n.hidden).map(toFlowNode))
      setEdges(g.links.map(toFlowEdge))
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [caseId, setNodes, setEdges])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch of client-only data
    load()
  }, [load])

  useEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setFullscreen(false)
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [fullscreen])

  const kinds = useMemo(() => [...BUILT_IN_KINDS, ...(graph?.types ?? []).map(customKind)], [graph?.types])
  const byId = useMemo(() => new Map(graph?.nodes.map((n) => [n.id, n])), [graph])
  // Types on the canvas, for the show/hide menu: Lumen's own first, then as in the add menu.
  const typeCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of nodes) counts.set(n.data.node.kind, (counts.get(n.data.node.kind) ?? 0) + 1)
    return [EVIDENCE_KIND, BREACH_KIND, ...kinds].filter((k) => counts.has(k.value)).map((k) => ({ ...k, count: counts.get(k.value)! }))
  }, [nodes, kinds])
  const shownNodes = useMemo(
    () => (hiddenTypes.size ? nodes.map((n) => (hiddenTypes.has(n.data.node.kind) ? { ...n, hidden: true } : n)) : nodes),
    [nodes, hiddenTypes],
  )
  // A link needs both its ends on the canvas.
  const shownEdges = useMemo(() => {
    const visible = new Set(shownNodes.filter((n) => !n.hidden).map((n) => n.id))
    return edges.filter((e) => visible.has(e.source) && visible.has(e.target))
  }, [edges, shownNodes])
  const hiddenCount = shownNodes.filter((n) => n.hidden).length
  const hidden = useMemo(() => graph?.nodes.filter((n) => n.hidden) ?? [], [graph])
  // The side panel follows React Flow's own selection: exactly one node or one link.
  const selection: Selection = useMemo(() => {
    const ns = nodes.filter((n) => n.selected)
    const es = edges.filter((e) => e.selected)
    if (ns.length === 1 && es.length === 0) return { type: "node", id: ns[0].id }
    if (es.length === 1 && ns.length === 0) return { type: "link", id: es[0].id }
    return null
  }, [nodes, edges])
  const selectedNode = selection?.type === "node" ? byId.get(selection.id) : undefined
  const selectedLink = selection?.type === "link" ? graph?.links.find((l) => l.id === selection.id) : undefined

  function changeHiddenTypes(next: Set<string>) {
    setHiddenTypes(next)
    saveHiddenTypes(caseId, next)
    // Nothing invisible may stay selected: Delete would remove it.
    setNodes((ns) => ns.map((n) => (n.selected && next.has(n.data.node.kind) ? { ...n, selected: false } : n)))
    setEdges((es) => es.map((e) => (e.selected ? { ...e, selected: false } : e)))
  }

  function toggleType(kind: string, show: boolean) {
    const next = new Set(hiddenTypes)
    if (show) next.delete(kind)
    else next.add(kind)
    changeHiddenTypes(next)
  }

  /** A node that was just added must be visible. */
  function showType(kind: string) {
    if (hiddenTypes.has(kind)) toggleType(kind, true)
  }

  const fail = (e: unknown) => {
    toast.error((e as Error).message)
    load()
  }

  /** Free spot near the middle of what the investigator is looking at. */
  function viewportCenter() {
    const el = document.querySelector<HTMLElement>(`[data-graph="${caseId}"]`)
    const r = el?.getBoundingClientRect()
    const p = r ? flow.screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 }) : { x: 0, y: 0 }
    // Step each new node down and right so several additions do not stack exactly.
    const step = (nodes.length % 5) * 24
    return { x: Math.round(p.x - 128 + step), y: Math.round(p.y - 32 + step) }
  }

  async function createEntity(kind: string, label: string, notes: string) {
    try {
      const pos = viewportCenter()
      const n = await send<GraphNode>("POST", `/api/cases/${caseId}/graph/nodes`, { kind, label, notes, ...pos })
      setGraph((g) => g && { ...g, nodes: [...g.nodes, n] })
      setNodes((ns) => [...ns.map((x) => ({ ...x, selected: false })), { ...toFlowNode(n), selected: true }])
      setAdding(null)
      showType(kind)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function restore(n: GraphNode) {
    try {
      const pos = viewportCenter()
      await send("PATCH", `/api/graph/nodes/${n.id}`, { hidden: false, ...pos })
      const back = { ...n, hidden: false, ...pos }
      setGraph((g) => g && { ...g, nodes: g.nodes.map((x) => (x.id === n.id ? back : x)) })
      setNodes((ns) => [...ns, toFlowNode(back)])
      setEdges((es) => [
        ...es,
        ...(graph?.links ?? []).filter((l) => l.derived && (l.source_id === n.id || l.target_id === n.id) && !es.some((e) => e.id === l.id)).map(toFlowEdge),
      ])
      showType(n.kind)
    } catch (e) {
      fail(e)
    }
  }

  async function removeNode(id: string) {
    const n = byId.get(id)
    if (!n) return
    try {
      await send("DELETE", `/api/graph/nodes/${id}`)
      setGraph(
        (g) =>
          g && {
            ...g,
            nodes: n.evidence_id || n.kind === "breach" ? g.nodes.map((x) => (x.id === id ? { ...x, hidden: true } : x)) : g.nodes.filter((x) => x.id !== id),
            // Links Lumen derived come back with the node; the others were deleted.
            links: g.links.filter((l) => l.derived || (l.source_id !== id && l.target_id !== id)),
          },
      )
      setNodes((ns) => ns.filter((x) => x.id !== id))
      setEdges((es) => es.filter((e) => e.source !== id && e.target !== id))
    } catch (e) {
      fail(e)
    }
  }

  async function removeLink(id: string) {
    try {
      await send("DELETE", `/api/graph/links/${id}`)
      setGraph((g) => g && { ...g, links: g.links.filter((l) => l.id !== id) })
      setEdges((es) => es.filter((e) => e.id !== id))
    } catch (e) {
      fail(e)
    }
  }

  if (error && !graph) {
    return (
      <div className="flex h-[620px] flex-col items-center justify-center gap-3 rounded-2xl border bg-muted/30 text-sm text-muted-foreground">
        {error}
        <Button variant="outline" onClick={load}>
          Try again
        </Button>
      </div>
    )
  }

  return (
    <KindsContext.Provider value={kinds}>
    <div
      data-graph={caseId}
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-muted/30",
        fullscreen ? "fixed inset-4 z-50 shadow-2xl" : "h-[620px]",
      )}
    >
      {fullscreen && <div className="fixed inset-0 -z-10 bg-background/80 backdrop-blur-sm" />}
      {!graph ? (
        <div className="flex h-full items-center justify-center text-muted-foreground">
          <Loader2Icon className="size-5 animate-spin" />
        </div>
      ) : (
        <ReactFlow<GNode, GEdge>
          nodes={shownNodes}
          edges={shownEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          connectionMode={ConnectionMode.Loose}
          connectionRadius={40}
          nodesDraggable={!readOnly}
          nodesConnectable={!readOnly}
          deleteKeyCode={readOnly ? null : ["Backspace", "Delete"]}
          fitView
          fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
          minZoom={0.2}
          maxZoom={2}
          onConnect={async (c) => {
            if (!c.source || !c.target || c.source === c.target) return
            try {
              const l = await send<GraphLink>("POST", `/api/cases/${caseId}/graph/links`, { source_id: c.source, target_id: c.target, label: "" })
              setGraph((g) => g && { ...g, links: [...g.links, l] })
              setNodes((ns) => ns.map((x) => ({ ...x, selected: false })))
              setEdges((es) => [...es.map((x) => ({ ...x, selected: false })), { ...toFlowEdge(l), selected: true }])
            } catch (e) {
              toast.error((e as Error).message)
            }
          }}
          onNodeDragStop={async (_, __, moved) => {
            try {
              await send("PUT", `/api/cases/${caseId}/graph/layout`, moved.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y })))
              const pos = new Map(moved.map((n) => [n.id, n.position]))
              setGraph((g) => g && { ...g, nodes: g.nodes.map((n) => (pos.has(n.id) ? { ...n, ...pos.get(n.id)! } : n)) })
            } catch (e) {
              fail(e)
            }
          }}
          onBeforeDelete={async ({ nodes: ns, edges: es }) => {
            // Each removal is its own recorded action; let the API do them and update state from there.
            for (const n of ns) await removeNode(n.id)
            const gone = new Set(ns.map((n) => n.id))
            for (const e of es) if (!gone.has(e.source) && !gone.has(e.target)) await removeLink(e.id)
            return false
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} color="var(--muted-foreground)" className="opacity-40" />

          {nodes.length === 0 && (
            <Panel position="top-center" className="mt-24! text-center text-sm text-muted-foreground">
              Nothing on the graph yet. Add evidence to the case, or add a person, account or domain below.
            </Panel>
          )}

          {nodes.length > 0 && hiddenCount === nodes.length && (
            <Panel position="top-center" className="mt-24! text-center text-sm text-muted-foreground">
              Every type is hidden. Use the eye button below to show them again.
            </Panel>
          )}

          <Panel position="top-left" className="flex items-center gap-2 rounded-xl border bg-background/90 px-3 py-1.5 text-xs text-muted-foreground shadow-xs backdrop-blur">
            {readOnly
              ? "Archived case: the graph is read-only"
              : "Drag from a dot to another node to link them. Select a link to label it."}
            {graph.breaches_omitted > 0 && ` ${graph.breaches_omitted} smaller breaches are not shown; see the exhibits.`}
          </Panel>

          <Panel position="bottom-center" className="mb-4!">
            <div className="flex items-center gap-1.5 rounded-2xl border bg-background p-1.5 shadow-lg">
              {!readOnly && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button>
                      <PlusIcon /> Add entity
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="top" align="start" className="max-h-(--radix-dropdown-menu-content-available-height) w-52 overflow-y-auto">
                    <DropdownMenuLabel>Add to the graph</DropdownMenuLabel>
                    {kinds.map((k) => (
                      <DropdownMenuItem key={k.value} onSelect={() => setAdding(k)}>
                        <k.icon /> <span className="truncate">{k.label}</span>
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={() => setTypesOpen(true)}>
                      <PlusIcon /> New type…
                    </DropdownMenuItem>
                    {hidden.length > 0 && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Removed from the graph</DropdownMenuLabel>
                        {hidden.map((n) => (
                          <DropdownMenuItem key={n.id} onSelect={() => restore(n)}>
                            <EyeIcon />
                            <span className="truncate">
                              <span className="font-mono text-xs text-muted-foreground">{n.exhibit_ref ?? "Breach"}</span> {n.label}
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {typeCounts.length > 0 && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" aria-label="Show or hide types">
                      {hiddenCount > 0 ? <EyeOffIcon /> : <EyeIcon />}
                      {hiddenCount > 0 ? `${hiddenCount} hidden` : "Show"}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="top" align="start" className="max-h-(--radix-dropdown-menu-content-available-height) w-56 overflow-y-auto">
                    <DropdownMenuLabel>Show on the graph</DropdownMenuLabel>
                    {typeCounts.map((k) => (
                      <DropdownMenuCheckboxItem
                        key={k.value}
                        checked={!hiddenTypes.has(k.value)}
                        onCheckedChange={(v) => toggleType(k.value, v)}
                        // Stay open, so several can be switched in one go.
                        onSelect={(e) => e.preventDefault()}
                      >
                        <k.icon />
                        <span className="min-w-0 flex-1 truncate">{k.label}</span>
                        <span className="text-xs text-muted-foreground">{k.count}</span>
                      </DropdownMenuCheckboxItem>
                    ))}
                    {hiddenCount > 0 && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={() => changeHiddenTypes(new Set())}>
                          <EyeIcon /> Show everything
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <div className="mx-1 h-6 w-px bg-border" />
              <ToolbarButton label="Zoom out" onClick={() => flow.zoomOut()}>
                <ZoomOutIcon />
              </ToolbarButton>
              <ToolbarButton label="Zoom in" onClick={() => flow.zoomIn()}>
                <ZoomInIcon />
              </ToolbarButton>
              <ToolbarButton label="Fit to screen" onClick={() => flow.fitView({ padding: 0.25, maxZoom: 1, duration: 300 })}>
                <LocateFixedIcon />
              </ToolbarButton>
              <ToolbarButton label={fullscreen ? "Exit full screen" : "Full screen"} onClick={() => setFullscreen((f) => !f)}>
                {fullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
              </ToolbarButton>
            </div>
          </Panel>
        </ReactFlow>
      )}

      {selectedNode?.kind === "breach" && (
        <BreachInspector
          key={selectedNode.id}
          node={selectedNode}
          readOnly={readOnly}
          onClose={() => setNodes((ns) => ns.map((x) => ({ ...x, selected: false })))}
          onRemove={() => removeNode(selectedNode.id)}
        />
      )}
      {selectedNode && selectedNode.kind !== "breach" && (
        <NodeInspector
          key={selectedNode.id}
          node={selectedNode}
          readOnly={readOnly}
          onClose={() => {
            setNodes((ns) => ns.map((x) => ({ ...x, selected: false })))
          }}
          onRemove={() => removeNode(selectedNode.id)}
          onSaved={(n) => {
            setGraph((g) => g && { ...g, nodes: g.nodes.map((x) => (x.id === n.id ? n : x)) })
            setNodes((ns) => ns.map((x) => (x.id === n.id ? { ...x, data: { node: n } } : x)))
          }}
        />
      )}
      {selectedLink && (
        <LinkInspector
          key={selectedLink.id}
          link={selectedLink}
          from={byId.get(selectedLink.source_id)}
          to={byId.get(selectedLink.target_id)}
          readOnly={readOnly || !!selectedLink.derived}
          onClose={() => {
            setEdges((es) => es.map((x) => ({ ...x, selected: false })))
          }}
          onRemove={() => removeLink(selectedLink.id)}
          onSaved={(label) => {
            setGraph((g) => g && { ...g, links: g.links.map((l) => (l.id === selectedLink.id ? { ...l, label } : l)) })
            setEdges((es) => es.map((e) => (e.id === selectedLink.id ? { ...e, data: { label } } : e)))
          }}
        />
      )}

      <AddEntityDialog kind={adding} onOpenChange={(o) => !o && setAdding(null)} onCreate={createEntity} />
      <GraphTypeDialog
        open={typesOpen}
        types={graph?.types ?? []}
        onOpenChange={setTypesOpen}
        onCreated={(t) => {
          setGraph((g) => g && { ...g, types: [...g.types, t].sort((a, b) => a.name.localeCompare(b.name)) })
          setTypesOpen(false)
          // Straight on to adding the first node of the new type.
          setAdding(customKind(t))
        }}
        onDeleted={(id) => setGraph((g) => g && { ...g, types: g.types.filter((t) => t.id !== id) })}
      />
    </div>
    </KindsContext.Provider>
  )
}

/** Link analysis for a case: its evidence plus the people, accounts and places the investigator connects it to. */
export function EvidenceGraph({ caseId, readOnly = false }: { caseId: string; readOnly?: boolean }) {
  return (
    <ReactFlowProvider>
      <GraphCanvas caseId={caseId} readOnly={readOnly} />
    </ReactFlowProvider>
  )
}
