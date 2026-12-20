import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import type { IntegrityStatus } from "@/lib/types"
import { cn } from "@/lib/utils"

// Red to green, left to right: the share of evidence whose bytes still match their SHA-256.
const SEGMENTS = ["#e5605f", "#ee9c4c", "#f2d465", "#c4e45f", "#6fd39a"]
const CX = 60
const CY = 60
const R = 48
const GAP = 4 // degrees left open between segments

/** Point on the arc, θ in degrees from the left end (0) over the top to the right end (180). */
function point(theta: number) {
  const a = (theta * Math.PI) / 180
  return { x: CX - R * Math.cos(a), y: CY - R * Math.sin(a) }
}

function arc(from: number, to: number) {
  const a = point(from)
  const b = point(to)
  return `M${a.x.toFixed(2)} ${a.y.toFixed(2)}A${R} ${R} 0 0 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`
}

function verdict(score: number, failed: number, total: number) {
  if (total === 0) return "No evidence"
  if (failed > 0) return "Failed"
  if (score === 100) return "Fully verified"
  if (score >= 75) return "Mostly verified"
  if (score >= 40) return "Partly verified"
  return "Unverified"
}

/** Dashboard stat card: how much of the evidence passed its last integrity check, as a gauge. */
export function IntegrityMeter({ integrity, total }: { integrity: Record<IntegrityStatus, number>; total: number }) {
  const score = total ? Math.round((integrity.verified / total) * 100) : 0
  const step = 180 / SEGMENTS.length
  const knob = point(Math.min(176, Math.max(4, score * 1.8)))
  const label = verdict(score, integrity.failed, total)

  return (
    <Card className="gap-2">
      <CardHeader>
        <CardDescription>Integrity verified</CardDescription>
        <CardTitle className="text-2xl font-semibold tabular-nums">
          {integrity.verified}/{total}
        </CardTitle>
      </CardHeader>
      <CardContent className="relative">
        <div className={cn("truncate pr-24 text-xs text-muted-foreground", integrity.failed > 0 && "text-destructive")}>
          {integrity.failed ? `${integrity.failed} failed verification` : label}
        </div>
        <svg
          viewBox="0 0 120 66"
          className="absolute right-4 bottom-0 w-24"
          role="img"
          aria-label={`Integrity ${score}% verified: ${label}`}
        >
          <path d={arc(0, 180)} className="stroke-muted" strokeWidth="14" strokeLinecap="round" fill="none" />
          {SEGMENTS.map((color, i) => (
            <path
              key={color}
              d={arc(i * step + (i ? GAP / 2 : 0), (i + 1) * step - (i < SEGMENTS.length - 1 ? GAP / 2 : 0))}
              stroke={color}
              strokeWidth="9"
              strokeLinecap="round"
              fill="none"
              opacity={total === 0 ? 0.35 : 1}
            />
          ))}
          {total > 0 && <circle cx={knob.x} cy={knob.y} r="6.5" className="fill-white stroke-neutral-900 dark:stroke-card" strokeWidth="3" />}
          <text x={CX} y={CY - 2} textAnchor="middle" className="fill-foreground text-[26px] font-semibold tabular-nums">
            {total ? score : "–"}
          </text>
        </svg>
      </CardContent>
    </Card>
  )
}
