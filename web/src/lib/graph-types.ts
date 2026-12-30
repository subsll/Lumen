import {
  AtSignIcon,
  BanknoteIcon,
  BriefcaseIcon,
  BugIcon,
  Building2Icon,
  CalendarIcon,
  CarIcon,
  CircleDotIcon,
  CreditCardIcon,
  DatabaseZapIcon,
  FileIcon,
  FileTextIcon,
  FlagIcon,
  GlobeIcon,
  HashIcon,
  HouseIcon,
  ImageIcon,
  KeyRoundIcon,
  type LucideIcon,
  MailIcon,
  MapPinIcon,
  NetworkIcon,
  PhoneIcon,
  PlaneIcon,
  ServerIcon,
  ShipIcon,
  SmartphoneIcon,
  TagIcon,
  UserIcon,
  UsersIcon,
  WalletIcon,
} from "lucide-react"

import type { GraphType } from "@/lib/types"

/** How a node type looks. `value` is what the API calls the node's kind. */
export interface KindStyle {
  value: string
  label: string
  icon: LucideIcon
  /** Classes for the icon tile. */
  tile: string
}

const NEUTRAL = "bg-foreground text-background"

export const BUILT_IN_KINDS: KindStyle[] = [
  { value: "person", label: "Person", icon: UserIcon, tile: NEUTRAL },
  { value: "account", label: "Account", icon: AtSignIcon, tile: NEUTRAL },
  { value: "organization", label: "Organization", icon: Building2Icon, tile: NEUTRAL },
  { value: "domain", label: "Domain", icon: GlobeIcon, tile: NEUTRAL },
  { value: "email", label: "Email address", icon: MailIcon, tile: NEUTRAL },
  { value: "phone", label: "Phone number", icon: PhoneIcon, tile: NEUTRAL },
  { value: "location", label: "Location", icon: MapPinIcon, tile: NEUTRAL },
  { value: "other", label: "Other", icon: CircleDotIcon, tile: NEUTRAL },
]

/** Kinds Lumen adds itself; an investigator cannot pick these for an entity. */
export const EVIDENCE_KIND: KindStyle = { value: "evidence", label: "Evidence", icon: FileIcon, tile: "bg-muted/50" }
export const BREACH_KIND: KindStyle = { value: "breach", label: "Breach", icon: DatabaseZapIcon, tile: "bg-red-600 text-white" }

// Keys must match typeIcons and typeColors in backend/internal/api/graph_types.go.
export const TYPE_ICONS: Record<string, LucideIcon> = {
  tag: TagIcon,
  car: CarIcon,
  plane: PlaneIcon,
  ship: ShipIcon,
  wallet: WalletIcon,
  "credit-card": CreditCardIcon,
  banknote: BanknoteIcon,
  briefcase: BriefcaseIcon,
  users: UsersIcon,
  smartphone: SmartphoneIcon,
  server: ServerIcon,
  network: NetworkIcon,
  hash: HashIcon,
  key: KeyRoundIcon,
  file: FileTextIcon,
  image: ImageIcon,
  calendar: CalendarIcon,
  house: HouseIcon,
  flag: FlagIcon,
  bug: BugIcon,
}

export const TYPE_COLORS: Record<string, string> = {
  neutral: NEUTRAL,
  red: "bg-red-600 text-white",
  orange: "bg-orange-700 text-white",
  green: "bg-green-700 text-white",
  teal: "bg-teal-700 text-white",
  blue: "bg-blue-600 text-white",
  violet: "bg-violet-600 text-white",
  pink: "bg-pink-600 text-white",
}

export function customKind(t: GraphType): KindStyle {
  return { value: t.id, label: t.name, icon: TYPE_ICONS[t.icon] ?? TagIcon, tile: TYPE_COLORS[t.color] ?? NEUTRAL }
}
