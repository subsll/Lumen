/** Admiralty code: how reliable the source is (A–F) and how credible the information is (1–6), judged separately. */

export const RELIABILITY = [
  { value: "A", label: "Completely reliable" },
  { value: "B", label: "Usually reliable" },
  { value: "C", label: "Fairly reliable" },
  { value: "D", label: "Not usually reliable" },
  { value: "E", label: "Unreliable" },
  { value: "F", label: "Cannot be judged" },
]

export const CREDIBILITY = [
  { value: "1", label: "Confirmed by other sources" },
  { value: "2", label: "Probably true" },
  { value: "3", label: "Possibly true" },
  { value: "4", label: "Doubtful" },
  { value: "5", label: "Improbable" },
  { value: "6", label: "Cannot be judged" },
]

/** The rating in words, or null when nothing has been rated. */
export function ratingText(reliability: string, credibility: string): string | null {
  const r = RELIABILITY.find((x) => x.value === reliability)?.label
  const c = CREDIBILITY.find((x) => x.value === credibility)?.label
  return [r && `Source: ${r.toLowerCase()}`, c && `Information: ${c.toLowerCase()}`].filter(Boolean).join(" · ") || null
}
