"use client"

import { Field, FieldDescription, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { CREDIBILITY, RELIABILITY } from "@/lib/rating"
import type { Evidence } from "@/lib/types"

/** Select items cannot have an empty value, so "not rated" needs one of its own in the form. */
const UNRATED = "unrated"

/** The collection plan fields of a submitted evidence form. */
export function readPlanFields(f: FormData) {
  const text = (name: string) => String(f.get(name) ?? "")
  const rating = (name: string) => (text(name) === UNRATED ? "" : text(name))
  return {
    task: text("task"),
    source: text("source"),
    key_info: text("key_info"),
    source_reliability: rating("source_reliability"),
    info_credibility: rating("info_credibility"),
  }
}

function RatingSelect({ id, name, label, options, initial }: { id: string; name: string; label: string; options: typeof RELIABILITY; initial?: string }) {
  return (
    <Field className="min-w-0">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Select name={name} defaultValue={initial || UNRATED}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNRATED}>Not rated</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              <span className="font-mono">{o.value}</span> {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

export function TaskField({ idPrefix, initial }: { idPrefix: string; initial?: string }) {
  return (
    <Field>
      <FieldLabel htmlFor={`${idPrefix}-task`}>Task</FieldLabel>
      <Input id={`${idPrefix}-task`} name="task" defaultValue={initial} placeholder="The collection plan task this answers" />
    </Field>
  )
}

export function KeyInfoAndRating({ idPrefix, initial }: { idPrefix: string; initial?: Evidence }) {
  return (
    <>
      <Field>
        <FieldLabel htmlFor={`${idPrefix}-key-info`}>Key info</FieldLabel>
        <Textarea id={`${idPrefix}-key-info`} name="key_info" rows={2} defaultValue={initial?.key_info} placeholder="What does this tell you?" />
      </Field>
      <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        <RatingSelect id={`${idPrefix}-reliability`} name="source_reliability" label="Source reliability" options={RELIABILITY} initial={initial?.source_reliability} />
        <RatingSelect id={`${idPrefix}-credibility`} name="info_credibility" label="Information credibility" options={CREDIBILITY} initial={initial?.info_credibility} />
        <FieldDescription className="sm:col-span-2">Admiralty code, e.g. B2. You can rate or change it later.</FieldDescription>
      </div>
    </>
  )
}
