/**
 * Recognises social media and messaging platforms from a URL, so evidence can show where it came from.
 * Pure string parsing: nothing is fetched.
 */

export type PlatformId =
  | "x"
  | "facebook"
  | "instagram"
  | "tiktok"
  | "youtube"
  | "linkedin"
  | "telegram"
  | "reddit"
  | "threads"
  | "bluesky"
  | "mastodon"
  | "snapchat"
  | "pinterest"
  | "twitch"
  | "discord"
  | "whatsapp"
  | "signal"
  | "vimeo"
  | "tumblr"
  | "vk"
  | "github"
  | "medium"
  | "substack"
  | "rumble"
  | "kick"
  | "onlyfans"

export interface PlatformMatch {
  id: PlatformId
  name: string
  /** Account, channel or community the URL points at, formatted the way the platform shows it. */
  handle: string | null
}

type Handle = (segments: string[], host: string) => string | null

interface PlatformDef {
  id: PlatformId
  name: string
  domains: string[]
  handle?: Handle
}

/** First path segment, unless it is a route of the platform itself rather than an account. */
function firstSegment(reserved: string[], prefix = "@"): Handle {
  return (s) => {
    const first = s[0]?.replace(/^@/, "")
    if (!first || reserved.includes(first.toLowerCase())) return null
    return `${prefix}${first}`
  }
}

/** The segment after one of the given markers, e.g. /in/<name> or /profile/<name>. */
function after(markers: Record<string, string>): Handle {
  return (s) => {
    for (let i = 0; i < s.length - 1; i++) {
      const prefix = markers[s[i].toLowerCase()]
      if (prefix !== undefined) return `${prefix}${s[i + 1].replace(/^@/, "")}`
    }
    return null
  }
}

const PLATFORMS: PlatformDef[] = [
  {
    id: "x",
    name: "X",
    domains: ["x.com", "twitter.com"],
    handle: firstSegment(["i", "home", "explore", "search", "hashtag", "intent", "share", "settings", "notifications", "messages"]),
  },
  {
    id: "facebook",
    name: "Facebook",
    domains: ["facebook.com", "fb.com", "fb.me", "fb.watch"],
    handle: (s) => {
      if (s[0] === "groups" && s[1]) return `groups/${s[1]}`
      return firstSegment(["profile.php", "watch", "share", "story.php", "photo", "photo.php", "events", "marketplace", "reel", "login"], "")(s, "")
    },
  },
  {
    id: "instagram",
    name: "Instagram",
    domains: ["instagram.com", "instagr.am"],
    handle: firstSegment(["p", "reel", "reels", "tv", "stories", "explore", "accounts", "direct"]),
  },
  {
    id: "tiktok",
    name: "TikTok",
    domains: ["tiktok.com"],
    handle: (s) => (s[0]?.startsWith("@") ? s[0] : null),
  },
  {
    id: "youtube",
    name: "YouTube",
    domains: ["youtube.com", "youtu.be"],
    handle: (s) => (s[0]?.startsWith("@") ? s[0] : after({ c: "", user: "", channel: "" })(s, "")),
  },
  { id: "linkedin", name: "LinkedIn", domains: ["linkedin.com", "lnkd.in"], handle: after({ in: "", company: "", school: "" }) },
  {
    id: "telegram",
    name: "Telegram",
    domains: ["t.me", "telegram.me", "telegram.dog", "telegram.org"],
    handle: (s) => firstSegment(["s", "joinchat", "addstickers", "share", "proxy"])(s[0] === "s" ? s.slice(1) : s, ""),
  },
  { id: "reddit", name: "Reddit", domains: ["reddit.com", "redd.it"], handle: after({ r: "r/", u: "u/", user: "u/" }) },
  { id: "threads", name: "Threads", domains: ["threads.net", "threads.com"], handle: (s) => (s[0]?.startsWith("@") ? s[0] : null) },
  { id: "bluesky", name: "Bluesky", domains: ["bsky.app"], handle: after({ profile: "@" }) },
  {
    id: "mastodon",
    name: "Mastodon",
    domains: ["mastodon.social", "mastodon.online", "mstdn.social", "infosec.exchange", "mastodon.world", "fosstodon.org"],
    handle: (s, host) => (s[0]?.startsWith("@") ? `${s[0]}@${host}` : null),
  },
  { id: "snapchat", name: "Snapchat", domains: ["snapchat.com"], handle: after({ add: "@" }) },
  { id: "pinterest", name: "Pinterest", domains: ["pinterest.com", "pin.it"], handle: firstSegment(["pin", "search", "ideas"], "") },
  { id: "twitch", name: "Twitch", domains: ["twitch.tv"], handle: firstSegment(["directory", "videos", "search", "settings"], "") },
  { id: "discord", name: "Discord", domains: ["discord.com", "discord.gg", "discordapp.com"], handle: (s, host) => (host === "discord.gg" && s[0] ? `invite ${s[0]}` : after({ invite: "invite " })(s, host)) },
  { id: "whatsapp", name: "WhatsApp", domains: ["whatsapp.com", "wa.me"], handle: (s, host) => (host === "wa.me" && s[0] ? `+${s[0].replace(/^\+/, "")}` : null) },
  { id: "signal", name: "Signal", domains: ["signal.me", "signal.group"] },
  { id: "vimeo", name: "Vimeo", domains: ["vimeo.com"], handle: (s) => (s[0] && !/^\d+$/.test(s[0]) && s[0] !== "channels" ? s[0] : null) },
  { id: "tumblr", name: "Tumblr", domains: ["tumblr.com"], handle: (s, host) => (host !== "tumblr.com" && host !== "www.tumblr.com" ? host.replace(/\.tumblr\.com$/, "") : (s[0] ?? null)) },
  { id: "vk", name: "VK", domains: ["vk.com", "vk.ru"], handle: firstSegment(["feed", "im", "search", "video", "wall"], "") },
  { id: "github", name: "GitHub", domains: ["github.com"], handle: firstSegment(["orgs", "topics", "search", "settings", "explore", "marketplace"], "") },
  { id: "medium", name: "Medium", domains: ["medium.com"], handle: (s) => (s[0]?.startsWith("@") ? s[0] : null) },
  { id: "substack", name: "Substack", domains: ["substack.com"], handle: (s, host) => (host.endsWith(".substack.com") ? host.replace(/\.substack\.com$/, "") : (s[0]?.startsWith("@") ? s[0] : null)) },
  { id: "rumble", name: "Rumble", domains: ["rumble.com"], handle: after({ c: "", user: "" }) },
  { id: "kick", name: "Kick", domains: ["kick.com"], handle: firstSegment(["categories", "browse", "search"], "") },
  { id: "onlyfans", name: "OnlyFans", domains: ["onlyfans.com"], handle: firstSegment(["my", "search"]) },
]

function parseUrl(input: string): URL | null {
  const v = input.trim()
  if (!v || /\s/.test(v)) return null
  // Accept "instagram.com/name" as well as full URLs.
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? v : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(v) ? `https://${v}` : null
  if (!withScheme) return null
  try {
    const u = new URL(withScheme)
    return u.protocol === "http:" || u.protocol === "https:" ? u : null
  } catch {
    return null
  }
}

/** A readable name for where evidence came from. Older exhibits have the address as their source; show its site instead. */
export function sourceName(source: string, address: string): string {
  const isUrl = /^https?:\/\//i.test(source)
  const host = parseUrl(address || source)?.hostname.replace(/^www\./, "")
  // Captures default to the host name: say "X" rather than "x.com".
  if (source && !isUrl && source !== host) return source
  return detectPlatform(address || source)?.name ?? host ?? source
}

/** The platform a URL belongs to, or null for anything else (including text that is not a URL). */
export function detectPlatform(input: string | null | undefined): PlatformMatch | null {
  if (!input) return null
  const url = parseUrl(input)
  if (!url) return null
  const host = url.hostname.toLowerCase().replace(/\.$/, "")
  const def = PLATFORMS.find((p) => p.domains.some((d) => host === d || host.endsWith(`.${d}`)))
  if (!def) return null
  const segments = url.pathname
    .split("/")
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s)
      } catch {
        return s
      }
    })
  const bare = host.replace(/^(www|m|mobile|old|new)\./, "")
  return { id: def.id, name: def.name, handle: def.handle?.(segments, bare) ?? null }
}
