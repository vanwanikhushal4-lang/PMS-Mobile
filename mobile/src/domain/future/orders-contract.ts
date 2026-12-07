import { validKickoffFilename } from '../projects/kickoff-contract.ts';
import { decodeSalesKey, isQuote, salesAmount, salesDate, salesQuantity, salesRecord, type SalesKey, type SalesPicked } from './sales-contract.ts';
import type { FormC } from '../projects/publishing-contract.ts';

export const orderQueues = ['mine', 'review', 'returned', 'approved', 'collections'] as const;
export const orderQueueLabels = ['Mine', 'Review', 'Returned', 'Approved', 'Collections'];
export type OrderQueue = typeof orderQueues[number];
export const orderRoles = ['author', 'sales-manager', 'implementor', 'support-manager', 'collections', 'account'] as const;
export type OrderRole = typeof orderRoles[number];
export const orderRoleLabels = ['Sales initiator', 'Sales manager', 'Implementor', 'Support manager', 'Collection manager', 'Accounts'];
export type OrderKind = 'standard' | 'manual';
export const orderTypes = [{ id: 'product', label: 'Product order' }, { id: 'amc', label: 'AMC order' }] as const;
export const orderRead = 'orders.read';
export const orderCreate = 'orders.create';
export const orderExport = 'orders.export';

export const orderActions = {
  'reject-sales': 'Return to initiator', 'repair-sales': 'Edit and resend', 'manual-edit': 'Edit manual order',
  'submit-ab': 'Submit Forms A/B', 'submit-c': 'Submit Form C', 'edit-c': 'Revise Form C', 'remove-c': 'Archive Form C',
  'reject-collections': 'Return to sales', 'resubmit-collections': 'Resend to collections', 'approve-order': 'Approve order',
  'add-invoice': 'Add invoice', 'record-payment': 'Record payment', 'approve-payment': 'Approve payment',
  'return-payment': 'Return payment', 'change-tenure': 'Update commercial dates',
} as const;
export type OrderAction = keyof typeof orderActions;
export type OrderOperation = 'create' | OrderAction;

export const orderFields = [
  ['number', 'Purchase order number'], ['date', 'Purchase date'], ['customerEmail', 'Customer email'],
  ['endCustomer', 'End customer'], ['suite', 'Product suite'], ['tool', 'Product tool'], ['productLicense', 'Product license'],
  ['description', 'Order description'], ['paymentTerms', 'Payment terms'], ['currency', 'Currency'],
  ['amount', 'Order amount'], ['advanceInvoice', 'Advance invoice reference'], ['note', 'Initiator note'],
] as const;
export const tenureFields = [
  ['tenureStart', 'Tenure starts'], ['tenureEnd', 'Tenure ends'], ['tenureMonths', 'Tenure months'],
  ['warrantyStart', 'Warranty starts'], ['warrantyEnd', 'Warranty ends'], ['warrantyMonths', 'Warranty months'],
  ['amcStart', 'AMC starts'], ['amcEnd', 'AMC ends'], ['amcMonths', 'AMC months'],
  ['term', 'Commercial term'],
] as const;
export const orderFileSlots = {
  'original-po': 'Original purchase order', 'masked-po': 'Masked purchase order', 'product-features': 'Product feature list',
  attendance: 'Attendance sheet', 'calculation-file': 'Calculation sheet', 'advance-invoice': 'Advance invoice',
  'commercial-invoice': 'Order invoice file', invoice: 'Invoice document', 'payment-proof': 'Payment evidence',
} as const;
export type OrderFileSlot = keyof typeof orderFileSlots;
export const orderPoSlots = ['original-po', 'masked-po', 'product-features', 'attendance', 'calculation-file', 'advance-invoice', 'commercial-invoice'] as const;
export const parties = [
  ['customer', 'Customer'], ['end-customer', 'End customer'], ['distributor', 'Distributor'], ['partner', 'Partner'], ['implementor', 'Implementor'],
] as const;
export const formBFields = [
  ['projectName', 'Project name'], ['paymentTerms', 'Payment terms'], ['start', 'Target start'], ['due', 'Target finish'],
  ['implementation', 'Implementation instructions'], ['note', 'Sales Manager note'],
] as const;
export const formCFields = [
  ['projectName', 'Project name'], ['customerContact', 'Customer implementor'], ['implementorPhone', 'Implementor phone'],
  ['implementorEmail', 'Implementor email'], ['endCustomer', 'End customer'], ['endCustomerPhone', 'End customer phone'],
  ['license', 'Product license'], ['note', 'Implementation note'],
] as const;
export const milestoneNames = ['Server availability', 'Demo live', 'Install Velox license', 'UAT testing',
  'Product go-live', 'Rollout', 'Sign-off', 'Payment terms'] as const;
export const requiredMilestones = milestoneNames.filter((milestone) => milestone !== 'Payment terms');

export type OrderChoice = { id: string; label: string };
export type OrderProposal = SalesKey & { reference: string; title: string; customer: string; term: string; amount: string; currency: string; license: string;
  product?: { suite: string; tool: string } };
export type OrderProject = { id: number; label: string; customer: string; suite: string; tool: string; phase: string };
export type OrderOptions = { proposals: OrderProposal[]; projects: OrderProject[]; sales: OrderChoice[]; collections: OrderChoice[]; implementors: OrderChoice[] };
export type OrderAsset = { id: number; slot: OrderFileSlot; name: string; mimeType: string; active: boolean };
export type OrderUploads = Partial<Record<OrderFileSlot, SalesPicked>>;
export type OrderFormFields = Record<string, string>;
export type OrderLine = { product: string; quantity: string; rate: string };
export type OrderDraft = { kind: OrderKind; orderType: 'product' | 'amc'; proposal: SalesKey; projectId: number | null;
  salesId: string; collectionsId: string; fields: OrderFormFields; lines: OrderLine[]; removeFiles: OrderFileSlot[] };
export type OrderParty = { role: typeof parties[number][0]; organization: string; name: string; phone: string; email: string };
export type OrderAssignment = { product: string; quantity: string; implementorId: string; implementor: string };
export type OrderSchedule = { label: string; due: string; amount: string };
export type OrderMilestone = FormC['milestones'][number];
export type OrderAB = { fields: OrderFormFields; parties: OrderParty[]; assignments: OrderAssignment[]; schedule: OrderSchedule[] };
export type OrderABRecord = OrderAB & { by: string; at: string };
export type OrderC = { fields: OrderFormFields; assignments: OrderAssignment[]; milestones: OrderMilestone[] };
export type OrderCVersion = OrderC & { id: number; by: string; at: string; active: boolean; status: string };
export type OrderInvoice = { id: number; number: string; date: string; due: string; amount: string; fileId: number; note: string };
export type OrderPayment = { id: number; invoiceId: number; date: string; amount: string; method: string; reference: string;
  state: 'pending' | 'approved' | 'returned'; note: string; fileId: number | null };
export type OrderBalance = { currency: string; invoiced: string; received: string; balance: string };
export type OrderRow = { id: number; kind: OrderKind; reference: string; number: string; customer: string; suite: string; tool: string;
  date: string; status: string; purchaseAmount: string; currency: string; balance: string };
export type OrderHistory = { id: number; actor: string; at: string; action: string; note: string; status: string };
export type OrderDetail = OrderRow & {
  revision: string; orderType: OrderDraft['orderType']; fields: OrderFormFields; proposal: OrderProposal | null;
  lines: OrderLine[];
  project: OrderProject | null; reviewerIds: { sales: string; collections: string }; reviewerNames: { sales: string; collections: string };
  formAB: OrderABRecord | null; formCStatus: string; formsC: OrderCVersion[]; files: OrderAsset[];
  invoices: OrderInvoice[]; payments: OrderPayment[]; totals: OrderBalance | null;
  history: OrderHistory[]; actions: OrderAction[]; canInspectTasks: boolean; canInspectRecords: boolean;
};
export type OrderPayload = OrderDraft | OrderAB | OrderC | { note?: string; versionId?: number; paymentId?: number }
  | Omit<OrderInvoice, 'id' | 'fileId'> | Omit<OrderPayment, 'id' | 'state' | 'fileId'> | { fields: OrderFormFields; note: string };
export type OrderWrite = { operation: OrderOperation; id?: number; revision?: string; requestKey: string; payload: OrderPayload };
export type OrderExportSpec = { format: 'xlsx' | 'zip'; from?: string; to?: string; query?: string; queue: OrderQueue; id?: number };

export const orderExportFile = (format: OrderExportSpec['format']) => format === 'zip'
  ? { name: 'Purchase orders.zip', mimeType: 'application/zip' }
  : { name: 'Purchase orders.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
export const canOpenOrders = (caps: readonly string[]) => caps.includes(orderRead);

export const orderId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
const string = (value: unknown, maxlength = 500): value is string => typeof value === 'string' && value.length <= maxlength;
const name = (value: unknown): value is string => string(value) && !!value.trim();
const amount = (value: unknown): value is string => string(value, 15) && salesAmount(value);
const currency = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{3}$/.test(value);
const revision = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const shortDate = (value: unknown): value is string => string(value, 10) && salesDate(value);
const slot = (value: unknown): value is OrderFileSlot => typeof value === 'string' && Object.hasOwn(orderFileSlots, value);
export const isOrderAction = (value: unknown): value is OrderAction => typeof value === 'string' && Object.hasOwn(orderActions, value);
const note = (value: unknown): value is string => string(value, 4096);
const email = (value: string) => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const dateRange = (start?: string, end?: string) =>
  (!start || salesDate(start)) && (!end || salesDate(end)) && (!start || !end || start <= end);
const labels = (value: unknown, cap = 40): OrderFormFields | null => {
  const record = salesRecord(value);
  return record && Object.keys(record).length <= cap
    && Object.entries(record).every(([key, val]) => /^[a-zA-Z][a-zA-Z0-9-]{0,30}$/.test(key) && string(val, 4096)) ? record as OrderFormFields : null;
};
function list<T>(value: unknown, limit: number, decode: (raw: unknown) => T | null) {
  if (!Array.isArray(value) || value.length > limit) return null;
  const result: T[] = [];
  for (const raw of value) {
    const value = decode(raw);
    if (!value) return null;
    result.push(value);
  }
  return result;
}

function row(raw: unknown): OrderRow | null {
  const { id, kind, reference, number, customer, suite, tool, date, status, purchaseAmount, currency: code, balance } = salesRecord(raw) ?? {};
  return orderId(id) && (kind === 'standard' || kind === 'manual') && name(reference) && name(number) && name(customer) &&
    name(suite) && name(tool) && name(date) && name(status) && (purchaseAmount === '' || amount(purchaseAmount)) &&
    currency(code) && (balance === '' || amount(balance))
    ? { id, kind, reference, number, customer, suite, tool, date, status, purchaseAmount, currency: code, balance } : null;
}
function proposal(raw: unknown): OrderProposal | null {
  const key = decodeSalesKey(raw);
  const { reference, title, customer, term, amount: total, currency: code, license, product } = salesRecord(raw) ?? {};
  const { suite, tool } = salesRecord(product) ?? {};
  return key && isQuote(key.kind) && name(reference) && name(title) && name(customer) && string(term)
    && amount(total) && currency(code) && string(license) && (product === undefined || (name(suite) && name(tool)))
    ? { ...key, reference, title, customer, term, amount: total, currency: code, license,
      ...(name(suite) && name(tool) ? { product: { suite, tool } } : {}) } : null;
}
function project(raw: unknown): OrderProject | null {
  const { id, label, customer, suite, tool, phase } = salesRecord(raw) ?? {};
  return orderId(id) && name(label) && name(customer) && name(suite) && name(tool) && name(phase) ? { id, label, customer, suite, tool, phase } : null;
}
function choice(raw: unknown): OrderChoice | null {
  const { id, label } = salesRecord(raw) ?? {};
  return name(id) && name(label) ? { id, label } : null;
}
function party(raw: unknown): OrderParty | null {
  const { role, organization, name, phone, email } = salesRecord(raw) ?? {};
  return parties.some(([key]) => key === role) && string(organization) && string(name) && string(phone) && string(email)
    ? { role: role as OrderParty['role'], organization, name, phone, email } : null;
}
function assignment(raw: unknown): OrderAssignment | null {
  const { product, quantity, implementorId, implementor } = salesRecord(raw) ?? {};
  return name(product) && string(quantity, 13) && salesQuantity(quantity) && name(implementorId) && string(implementor)
    ? { product, quantity, implementorId, implementor } : null;
}
function schedule(raw: unknown): OrderSchedule | null {
  const { label, due, amount: value } = salesRecord(raw) ?? {};
  return name(label) && shortDate(due) && amount(value) ? { label, due, amount: value } : null;
}
function milestone(raw: unknown): OrderMilestone | null {
  const { name: title, description, responsibility, start, due } = salesRecord(raw) ?? {};
  return name(title) && note(description) && string(responsibility) && string(start, 10) && string(due, 10) && dateRange(start, due)
    ? { name: title, description, responsibility, start, due } : null;
}
function line(raw: unknown): OrderLine | null {
  const { product, quantity, rate } = salesRecord(raw) ?? {};
  return name(product) && string(quantity, 13) && salesQuantity(quantity) && amount(rate) ? { product, quantity, rate } : null;
}
export function decodeOrderDraft(raw: unknown): OrderDraft | null {
  const { kind, orderType, proposal, projectId, salesId, collectionsId, fields: values, lines: products, removeFiles } = salesRecord(raw) ?? {};
  const quote = decodeSalesKey(proposal);
  const fields = labels(values);
  const lines = list(products, 50, line);
  return (kind === 'standard' || kind === 'manual') && (orderType === 'product' || orderType === 'amc') &&
    quote && isQuote(quote.kind) && (projectId === null || orderId(projectId)) && string(salesId) && string(collectionsId)
    && fields && lines && Array.isArray(removeFiles) && removeFiles.every(slot) && new Set(removeFiles).size === removeFiles.length
    ? { kind, orderType, proposal: quote, projectId, salesId, collectionsId, fields, lines, removeFiles } : null;
}
export function decodeOrderAB(raw: unknown): OrderAB | null {
  const data = salesRecord(raw);
  if (!data) return null;
  const fields = labels(data.fields);
  const parties = list(data.parties, 20, party);
  const assignments = list(data.assignments, 50, assignment);
  const scheduleRows = list(data.schedule, 30, schedule);
  return fields && parties && assignments && scheduleRows ? { fields, parties, assignments, schedule: scheduleRows } : null;
}
export function decodeOrderC(raw: unknown): OrderC | null {
  const data = salesRecord(raw);
  if (!data) return null;
  const fields = labels(data.fields);
  const assignments = list(data.assignments, 50, assignment);
  const milestones = list(data.milestones, 8, milestone);
  return fields && assignments && milestones && new Set(milestones.map(({ name }) => name)).size === milestones.length
    ? { fields, assignments, milestones } : null;
}
export function decodeInvoiceInput(raw: unknown): Omit<OrderInvoice, 'id' | 'fileId'> | null {
  const { number, date, due, amount: value, note: text } = salesRecord(raw) ?? {};
  return name(number) && shortDate(date) && shortDate(due) && date <= due && amount(value) && Number(value) > 0 && note(text)
    ? { number, date, due, amount: value, note: text } : null;
}
export function decodePaymentInput(raw: unknown): Omit<OrderPayment, 'id' | 'state' | 'fileId'> | null {
  const { invoiceId, date, amount: value, method, reference, note: text } = salesRecord(raw) ?? {};
  return orderId(invoiceId) && shortDate(date) && amount(value) && Number(value) > 0 && name(method) && name(reference) && note(text)
    ? { invoiceId, date, amount: value, method, reference, note: text } : null;
}
export function decodeOrderOptions(raw: unknown): OrderOptions | null {
  const data = salesRecord(raw);
  if (data?.type !== 'order-options') return null;
  const proposals = list(data.proposals, 50, proposal);
  const projects = list(data.projects, 50, project);
  const sales = list(data.sales, 60, choice);
  const collections = list(data.collections, 60, choice);
  const implementors = list(data.implementors, 100, choice);
  return proposals && projects && sales && collections && implementors ? { proposals, projects, sales, collections, implementors } : null;
}
export function decodeOrderList(raw: unknown, queue: OrderQueue, before?: number) {
  const data = salesRecord(raw);
  if (data?.type !== 'order-list' || data.queue !== queue) return null;
  const items = list(data.items, 30, row);
  const counts = salesRecord(data.counts);
  if (!items || items.some(({ id }, index) => id >= (items[index - 1]?.id ?? before ?? 2_147_483_648))) return null;
  if (data.next !== null && (!orderId(data.next) || items.length !== 30 || data.next !== items.at(-1)?.id)) return null;
  if (!counts || orderQueues.some((key) => !Number.isSafeInteger(counts[key]) || Number(counts[key]) < 0)) return null;
  return { items, counts: counts as Record<OrderQueue, number>, next: data.next };
}
function reviewers(raw: unknown) {
  const { sales, collections } = salesRecord(raw) ?? {};
  return string(sales) && string(collections) ? { sales, collections } : null;
}
function asset(raw: unknown): OrderAsset | null {
  const { id, slot: kind, name, mimeType, active } = salesRecord(raw) ?? {};
  return orderId(id) && slot(kind) && string(name, 160) && validKickoffFilename(name) && string(mimeType, 100)
    && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType) && typeof active === 'boolean' ? { id, slot: kind, name, mimeType, active } : null;
}
export function decodeOrderDetail(raw: unknown, id?: number): OrderDetail | null {
  const data = salesRecord(raw);
  const summary = row(raw);
  if (data?.type !== 'order-detail' || !summary || (id !== undefined && id !== summary.id)) return null;
  const { revision: token, orderType, formCStatus, canInspectTasks, canInspectRecords } = data;
  const fields = labels(data.fields);
  const lines = list(data.lines, 50, line);
  const quote = proposal(data.proposal), link = project(data.project);
  const reviewerIds = reviewers(data.reviewerIds), reviewerNames = reviewers(data.reviewerNames);
  const ab = decodeOrderAB(data.formAB);
  const abMeta = salesRecord(data.formAB);
  const formAB = ab && abMeta && name(abMeta.by) && name(abMeta.at) ? { ...ab, by: abMeta.by, at: abMeta.at } : null;
  const formsC = list(data.formsC, 30, (value) => {
    const form = decodeOrderC(value);
    const { id, by, at, active, status } = salesRecord(value) ?? {};
    return form && orderId(id) && name(by) && name(at) && typeof active === 'boolean' && name(status) ? { ...form, id, by, at, active, status } : null;
  });
  const files = list(data.files, 60, asset);
  const invoices = list(data.invoices, 50, (value) => {
    const input = decodeInvoiceInput(value);
    const { id, fileId } = salesRecord(value) ?? {};
    return input && orderId(id) && orderId(fileId) ? { ...input, id, fileId } : null;
  });
  const payments = list<OrderPayment>(data.payments, 60, (value) => {
    const input = decodePaymentInput(value);
    const { id, state, fileId } = salesRecord(value) ?? {};
    return input && orderId(id) && (fileId === null || orderId(fileId)) && (state === 'pending' || state === 'approved' || state === 'returned')
      ? { ...input, id, state, fileId } : null;
  });
  const history = list<OrderHistory>(data.history, 40, (value) => {
    const { id, actor, at, action, note: text, status } = salesRecord(value) ?? {};
    return orderId(id) && name(actor) && name(at) && name(action) && note(text) && name(status) ? { id, actor, at, action, note: text, status } : null;
  });
  const { invoiced, received, balance, currency: code } = salesRecord(data.totals) ?? {};
  const totals = amount(invoiced) && amount(received) && amount(balance) && currency(code) ? { invoiced, received, balance, currency: code } : null;
  const actions = data.actions;
  if (!fields || !lines || !revision(token) || (orderType !== 'product' && orderType !== 'amc') || !name(formCStatus) || !reviewerIds || !reviewerNames
    || (data.proposal !== null && !quote) || (data.project !== null && !link) || (data.formAB !== null && !formAB)
    || !formsC || formsC.filter((form) => form.active).length > 1 || !files || !invoices || !payments || !history
    || (data.totals !== null && !totals)
    || !Array.isArray(actions) || !actions.every(isOrderAction) || new Set(actions).size !== actions.length
    || typeof canInspectTasks !== 'boolean' || typeof canInspectRecords !== 'boolean') return null;
  if ([formsC, files, invoices, payments, history].some((items) => new Set(items.map(({ id }) => id)).size !== items.length)) return null;
  return { ...summary, revision: token, fields, lines, orderType, proposal: quote, project: link, reviewerIds, reviewerNames,
    formAB, formCStatus, formsC, files, invoices, payments, totals,
    history, actions, canInspectTasks, canInspectRecords };
}

export function validateDates(fields: OrderFormFields) {
  return ['tenure', 'warranty', 'amc'].every((key) => dateRange(fields[key + 'Start'], fields[key + 'End']));
}
export function differsFromProposal(fields: OrderFormFields, proposal: OrderProposal) {
  return fields.currency !== proposal.currency || Number(fields.amount) !== Number(proposal.amount)
    || !!proposal.product && (fields.suite !== proposal.product.suite || fields.tool !== proposal.product.tool);
}

export function orderDraftError(draft: OrderDraft, proposal?: OrderProposal) {
  const { fields } = draft;
  if (!fields.number?.trim() || !shortDate(fields.date)) return 'Enter a purchase order number and a valid date.';
  if (!fields.suite?.trim() || !fields.tool?.trim()) return 'Enter the product suite and tool.';
  if (!email(fields.customerEmail ?? '')) return 'Enter a valid customer email.';
  if (!currency(fields.currency) || !amount(fields.amount) || Number(fields.amount) <= 0) return 'Enter a valid currency and positive order amount.';
  if (!validateDates(fields)) return 'Check the tenure, warranty and AMC dates.';
  if (draft.kind === 'standard' && (!draft.salesId || !draft.collectionsId)) return 'Select both order reviewers.';
  if (proposal && differsFromProposal(fields, proposal) && !fields.varianceReason?.trim()) return 'Explain the difference from the approved proposal.';
  return '';
}
export function orderABError(draft: OrderAB, amc: boolean) {
  if (!draft.fields.projectName?.trim() || !draft.parties.some((party) => party.role === 'end-customer' && party.name.trim())) {
    return 'Enter a project name and end-customer contact.';
  }
  if (!dateRange(draft.fields.start, draft.fields.due)) return 'Check the implementation date range.';
  if (!amc && !draft.assignments.length) return 'Add a product assignment before submitting Forms A/B.';
  if (draft.parties.some((party) => !email(party.email))) return 'Check the contact email addresses.';
  return '';
}
export function orderCError(draft: OrderC) {
  if (!draft.assignments.length) return 'Add a product assignment.';
  if (requiredMilestones.some((name) => !draft.milestones.some((row) => row.name === name))) return 'Complete all seven required implementation milestones.';
  if (new Set(draft.milestones.map(({ name }) => name)).size !== draft.milestones.length
    || draft.milestones.some(({ description, responsibility, start, due }) => !description.trim() || !responsibility.trim()
      || !shortDate(start) || !shortDate(due) || !dateRange(start, due))) {
    return 'Enter each milestone’s description, owner and valid dates.';
  }
  if (!email(draft.fields.implementorEmail ?? '')) return 'Check the implementor email address.';
  return '';
}
