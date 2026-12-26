import { useState } from 'react'
import type { ActionName, WorkflowMeta } from '../lib/types'
import { Button, Dialog, Field, Select, Textarea } from './ui'

/** Collects the note and resolution an action needs, for one case or for many. */
export function ActionDialog({
  action,
  meta,
  title,
  loading,
  error,
  onClose,
  onSubmit,
}: {
  action: ActionName
  meta: WorkflowMeta
  title?: string
  loading: boolean
  /** Shown inside the dialog: the page behind it is covered. */
  error?: string
  onClose: () => void
  onSubmit: (note: string, code?: string) => void
}) {
  const spec = meta.actions[action]
  const codes = Object.entries(meta.resolution_codes).filter(([k]) => action !== 'dismiss' || meta.dismiss_codes.includes(k))
  const [code, setCode] = useState(spec.needs_resolution ? codes[0][0] : '')
  const [note, setNote] = useState('')
  const valid = note.trim().length > 0
  return (
    <Dialog
      open
      onClose={onClose}
      title={title ?? spec.label}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant={action === 'dismiss' ? 'danger' : 'primary'} disabled={!valid} loading={loading} onClick={() => onSubmit(note, code || undefined)}>
            {spec.label}
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" className="rounded-lg border border-critical/30 bg-critical-soft px-3 py-2 text-sm text-critical-ink">{error}</p>
      )}
      {spec.needs_resolution && (
        <Field label="Resolution">
          <Select label="Resolution" value={code} onChange={setCode} options={codes.map(([k, v]) => ({ value: k, label: v }))} className="w-full" />
        </Field>
      )}
      <Field
        label="Note"
        hint={action === 'propose' ? 'Explain the evidence. An approver other than you will review it.' : 'Recorded permanently in the audit trail.'}
      >
        <Textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} data-autofocus placeholder="What did you find?" />
      </Field>
    </Dialog>
  )
}
