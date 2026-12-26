export type Severity = 'HIGH' | 'MEDIUM' | 'LOW'
export type CaseStatus = 'open' | 'in_review' | 'pending_approval' | 'resolved' | 'dismissed'
export type CaseSource = 'spend_audit' | 'reconciliation' | 'control' | 'anomaly'
export type Role = 'analyst' | 'approver' | 'admin'
export type ActionName = 'start' | 'propose' | 'approve' | 'reject' | 'dismiss' | 'reopen'

export interface Page<T> {
  items: T[]
  total: number
  page: number
  page_size: number
}

export interface User {
  id: number
  full_name: string
  email: string
  role: Role
  open_cases?: number
}

export interface Case {
  id: number
  case_number: string
  finding_key: string
  source: CaseSource
  source_ref: string
  category: string
  title: string
  description: string | null
  severity: Severity
  amount: number | null
  currency: string | null
  entity_name: string | null
  status: CaseStatus
  assignee_id: number | null
  assignee_name: string | null
  resolution_code: string | null
  resolution_note: string | null
  proposed_by: number | null
  proposed_by_name: string | null
  created_at: string
  updated_at: string
  due_at: string
  resolved_at: string | null
  version: number
  overdue: boolean
  allowed_actions: ActionName[]
  can_assign: boolean
}

/** Outcome of one action on many cases: some may have been left unchanged. */
export interface BulkResult {
  done: number[]
  failed: { id: number; case_number: string; reason: string }[]
}

export interface CaseEvent {
  id: number
  event_type: 'created' | 'assigned' | 'transition' | 'comment'
  action: ActionName | 'withdraw' | null
  from_status: CaseStatus | null
  to_status: CaseStatus | null
  comment: string | null
  payload: Record<string, unknown> | null
  created_at: string
  actor_id: number | null
  actor_name: string | null
  actor_role: Role | null
}

export interface CaseDetail extends Case {
  events: CaseEvent[]
  context: Record<string, any>
}

export interface WorkflowMeta {
  statuses: CaseStatus[]
  resolution_codes: Record<string, string>
  dismiss_codes: string[]
  actions: Record<
    ActionName,
    { label: string; needs_note: boolean; needs_resolution: boolean; to_status: CaseStatus }
  >
}

export interface CaseStats {
  by_status: Partial<Record<CaseStatus, number>>
  open_by_source: { source: CaseSource; severity: Severity; count: number; amount: number; currency: string }[]
  overdue: number
  unassigned: number
  mine: number
  awaiting_approval: number
  closed_30d: number
  avg_hours_to_close: number | null
  activity: { day: string; closed: number; actions: number }[]
}

export interface Finding {
  id: number
  finding_key: string
  rule_id: string
  rule_name: string
  severity: Severity
  vendor_name: string
  vendor_key: string
  department_name: string | null
  contract_number: string | null
  exposure: number
  currency: string
  payment_count: number
  first_date: string
  last_date: string
  reason: string
  recommended_action: string | null
  case_id: number | null
  case_status: CaseStatus | null
}

export interface PublicPayment {
  payment_id: string
  voucher_number: string | null
  amount: number
  check_date: string
  department_name: string | null
  contract_number: string | null
  is_direct_voucher: boolean
  vendor_name: string
  vendor_key?: string
}

export interface SpendSummary {
  payments: number
  total_spend: number
  vendors: number
  departments: number
  direct_voucher_spend: number
  first_date: string
  last_date: string
  loaded_at: string
  excluded_placeholder: number
  findings: {
    rule_id: string
    rule_name: string
    count: number
    high: number
    medium: number
    low: number
    exposure: number
  }[]
  total_findings: number
  total_exposure: number
  duplicate_exposure: number
  monthly: { month: string; amount: number; payments: number; direct_voucher: number | null }[]
  top_departments: { name: string; amount: number; payments: number }[]
  top_vendors: { vendor_key: string; name: string; amount: number; payments: number }[]
}

export type ReconciliationSummary = { status: string; count: number }[]

export interface ReconciledInvoice {
  invoice_id: string
  vendor_name: string
  vendor_key: string
  invoice_date: string
  due_date: string | null
  currency: string
  total_amount: number
  status: string
  amount_diff: number | null
  notes: string | null
  /** bank_amount is what the bank paid out for the reference, also for other invoices. */
  payments: {
    payment_id: string
    payment_date: string | null
    amount: number
    currency: string
    bank_reference: string | null
    bank_amount: number | null
    bank_currency: string | null
    bank_counterparty?: string | null
  }[]
  case_id: number | null
}

export interface Overview {
  cases: CaseStats
  reconciliation: ReconciliationSummary
  spend: Pick<
    SpendSummary,
    | 'payments'
    | 'total_spend'
    | 'vendors'
    | 'departments'
    | 'first_date'
    | 'last_date'
    | 'total_findings'
    | 'total_exposure'
    | 'duplicate_exposure'
    | 'findings'
    | 'monthly'
    | 'loaded_at'
  >
}

export interface AITurn {
  question: string
  answer: string
}

export interface AIQuestionsLeft {
  limit: number
  /** Null when questions are not counted, because no AI model is connected. */
  left: number | null
}

export interface AIAnswer {
  question: string
  sql: string | null
  columns: string[]
  rows: Record<string, unknown>[]
  explanation: string | null
  error: string | null
  mode: 'llm' | 'rule_based'
}
