import {
  siBluesky,
  siDiscord,
  siFacebook,
  siGithub,
  siInstagram,
  siKick,
  siMastodon,
  siMedium,
  siOnlyfans,
  siPinterest,
  siReddit,
  siRumble,
  siSignal,
  siSnapchat,
  siSubstack,
  siTelegram,
  siThreads,
  siTiktok,
  siTumblr,
  siTwitch,
  siVimeo,
  siVk,
  siWhatsapp,
  siX,
  siYoutube,
  type SimpleIcon,
} from "simple-icons"

import { detectPlatform, type PlatformId, type PlatformMatch } from "@/lib/platforms"
import { cn } from "@/lib/utils"

// Brand marks from Simple Icons (CC0). LinkedIn is not in Simple Icons, so it is drawn below.
const ICONS: Record<Exclude<PlatformId, "linkedin">, SimpleIcon> = {
  x: siX,
  facebook: siFacebook,
  instagram: siInstagram,
  tiktok: siTiktok,
  youtube: siYoutube,
  telegram: siTelegram,
  reddit: siReddit,
  threads: siThreads,
  bluesky: siBluesky,
  mastodon: siMastodon,
  snapchat: siSnapchat,
  pinterest: siPinterest,
  twitch: siTwitch,
  discord: siDiscord,
  whatsapp: siWhatsapp,
  signal: siSignal,
  vimeo: siVimeo,
  tumblr: siTumblr,
  vk: siVk,
  github: siGithub,
  medium: siMedium,
  substack: siSubstack,
  rumble: siRumble,
  kick: siKick,
  onlyfans: siOnlyfans,
}

/** Brand colour, or the text colour for marks that are black or too pale to read (X, TikTok, Snapchat…). */
function fillFor(hex: string): string {
  const n = parseInt(hex, 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return luminance < 0.2 || luminance > 0.75 ? "currentColor" : `#${hex}`
}

export function PlatformIcon({ platform, className }: { platform: PlatformMatch; className?: string }) {
  const label = platform.handle ? `${platform.name} · ${platform.handle}` : platform.name
  if (platform.id === "linkedin") {
    return (
      <svg viewBox="0 0 24 24" role="img" aria-label={label} className={cn("size-4 shrink-0", className)}>
        <title>{label}</title>
        <rect width="24" height="24" rx="4" fill="#0A66C2" />
        <path d="M5.5 9.5h3v9h-3zM7 5a1.75 1.75 0 1 1 0 3.5A1.75 1.75 0 0 1 7 5Zm3.5 4.5h2.9v1.3c.5-.9 1.6-1.5 3-1.5 2.6 0 3.1 1.7 3.1 3.9v4.8h-3v-4.2c0-1 0-2.3-1.4-2.3s-1.6 1.1-1.6 2.2v4.3h-3z" fill="#fff" />
      </svg>
    )
  }
  const icon = ICONS[platform.id]
  return (
    <svg viewBox="0 0 24 24" role="img" aria-label={label} className={cn("size-4 shrink-0", className)}>
      <title>{label}</title>
      <path d={icon.path} fill={fillFor(icon.hex)} />
    </svg>
  )
}

/** Shown under a URL field: which platform and account Lumen recognised in it. */
export function PlatformHint({ value }: { value: string }) {
  const platform = detectPlatform(value)
  if (!platform) return null
  return (
    <p className="flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
      <PlatformIcon platform={platform} className="size-3.5" />
      <span>
        Recognised as <span className="font-medium text-foreground">{platform.name}</span>
        {platform.handle && (
          <>
            {" · "}
            <span className="font-mono text-foreground">{platform.handle}</span>
          </>
        )}
      </span>
    </p>
  )
}
