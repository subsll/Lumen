import { cn } from "@/lib/utils"

/** Lumen mark: a single rounded "L" stroke with a dark blue gradient. */
export function LumenMark({ className }: { className?: string }) {
  // Every copy defines the same gradient, so a shared id is harmless.
  return (
    <svg viewBox="0 0 512 512" fill="none" className={cn("size-8", className)} aria-hidden>
      <defs>
        <linearGradient id="lumen-mark-gradient" x1="145" y1="37" x2="366" y2="474" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3b6fe0" />
          <stop offset="1" stopColor="#1e3a8a" />
        </linearGradient>
      </defs>
      <path
        d="M145 37V390a84 84 0 0 0 84 84H366"
        stroke="url(#lumen-mark-gradient)"
        strokeWidth="72"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
