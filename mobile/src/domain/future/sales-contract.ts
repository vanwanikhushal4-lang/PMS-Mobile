import { validKickoffFilename } from '../projects/kickoff-contract.ts';
import { taskDay } from '../projects/project-schedule.ts';

export const salesKinds = ['registration', 'standard', 'manual', 'revision', 'manual-revision', 'license'] as const;
export type SalesKind = typeof salesKinds[number];
export const salesLabels: Record<SalesKind, string> = {
  registration: 'Registration', standard: 'Standard quotes', manual: 'Manual quotes', revision: 'Quote revisions',
  'manual-revision': 'Manual revisions', license: 'Licenses',
};
export const salesQueues = ['review', 'mine', 'approved', 'returned'] as const;
export type SalesQueue = typeof salesQueues[number];
export const salesQueueLabels = ['Review', 'Mine', 'Approved', 'Returned'];
export const salesRoles = ['author', 'sales-manager', 'md', 'business-head', 'collections', 'account'] as const;
export type SalesRole = typeof salesRoles[number];
export const salesRoleLabels = ['Sales initiator', 'Sales manager', 'MD', 'Business head', 'Collection manager', 'Account manager'];
export const salesActions = {
  approve: 'Approve', reject: 'Return for changes', repair: 'Edit and resend', revise: 'Create formal revision',
  'create-license': 'Create license', deliver: 'Send license', 'retry-delivery': 'Retry delivery',
} as const;
export type SalesAction = keyof typeof salesActions;
export type SalesDecision = Extract<SalesAction, 'approve' | 'reject' | 'deliver' | 'retry-delivery'>;
export type SalesKey = { kind: SalesKind; id: number };
export type SalesChoice = { id: string; label: string };
export type SalesOptionGroup = { key: string; label: string; required: boolean; options: SalesChoice[] };
export type SalesLine = { description: string; quantity: string; rate: string; section: 'primary' | 'secondary' };
export type SalesDirector = { name: string; designation: string; identification: string; email: string };
export type SalesInputs = { fields: Record<string, string>; choices: Record<string, string>; lines: SalesLine[]; directors: SalesDirector[] };
export type SalesDraft = SalesInputs & { kind: SalesKind; operation: 'create' | 'repair' | 'revise'; source?: SalesKey;
  target?: SalesKey; revision?: string; pricingToken?: string; removeFiles: string[]; requestKey: string };
export type SalesWrite = { target: SalesKey; revision: string; action: SalesDecision; note?: string; requestKey: string };
export type SalesMoney = { currency: string; net: string; tax: string; total: string };
export type SalesTotals = SalesMoney & { pricingToken: string };
export type SalesAsset = { id: number; slot: string; name: string; mimeType: string; active: boolean };
export type SalesPicked = { name: string; uri: string; mimeType: string };
export type SalesFileMap = Partial<Record<string, SalesPicked>>;
export type SalesRow = SalesKey & { reference: string; title: string; customer: string; status: string; updatedAt: string };
export type SalesRelated = SalesKey & { reference: string; status: string };
export type SalesDelivery = { id: number; state: 'queued' | 'sent' | 'failed'; to: string; at: string; note: string };
export type SalesDetail = SalesRow & {
  revision: string; inputs: SalesInputs; choiceLabels: Record<string, string>; source: SalesRelated | null; versions: SalesRelated[]; files: SalesAsset[];
  money: SalesMoney | null; actions: SalesAction[]; eligibleForOrder: boolean;
  deliveryTo: string; deliveries: SalesDelivery[];
  history: { id: number; action: string; at: string; actor: string; note: string; status: string }[];
};
export type SalesOptions = { groups: SalesOptionGroup[]; sources: (SalesRelated & { title: string; customer: string })[] };

export const salesCapability = (kind: SalesKind, action: 'read' | 'create') => 'sales.' + kind + '.' + action;
export const canOpenSales = (caps: readonly string[]) => salesKinds.some((kind) => caps.includes(salesCapability(kind, 'read')));
export const isRevision = (kind: SalesKind) => kind === 'revision' || kind === 'manual-revision';
export const isQuote = (kind: SalesKind) => kind !== 'registration' && kind !== 'license';
export const isManual = (kind: SalesKind) => kind === 'manual' || kind === 'manual-revision';
export const revisedKind = (kind: SalesKind) => isManual(kind) ? 'manual-revision' : 'revision';
export const isGeneratedQuote = (kind: SalesKind) => kind === 'standard' || kind === 'revision';

export const saleQuoteTypes = [
  { id: 'annual-maintenance', label: 'AMC' }, { id: 'fixed', label: 'Fixed' }, { id: 'resource', label: 'Resource' },
  { id: 'subscription', label: 'Subscription' }, { id: 'perpetual', label: 'Perpetual' },
  { id: 'combined', label: 'Subscription & perpetual' },
] as const;

export const registrationCategories = [
  { id: 'customer', label: 'Customer' }, { id: 'distributor', label: 'Distributor' },
  { id: 'partner', label: 'Partner' }, { id: 'quick', label: 'Quick customer' },
] as const;
export const licenseModes = [{ id: 'generated', label: 'Generate license' }, { id: 'upload', label: 'Upload license' }] as const;
export const yesNo = [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] as const;
export const registrationFields = [
  ['name', 'Legal name'], ['address', 'Address'], ['city', 'City'], ['district', 'District'], ['state', 'State'],
  ['country', 'Country'], ['postalCode', 'Postal code'], ['officeEmail', 'Office email'], ['website', 'Website'],
  ['officePhone', 'Office phone'], ['contact', 'Contact name'], ['contactEmail', 'Contact email'], ['mobile', 'Contact phone'],
  ['directorEmail', 'MD or CEO email'], ['supportEmail', 'Support email'], ['salesEmail', 'Sales email'],
  ['registrationNumber', 'Registration number'], ['commenced', 'Date business commenced'], ['ownership', 'Ownership type'],
  ['scale', 'Company scale'], ['pan', 'PAN'], ['gstin', 'GSTIN'], ['taxNumber', 'Other country tax number'],
  ['msmedType', 'MSMED registration type'], ['memorandum', 'Entrepreneur memorandum'], ['currency', 'Turnover currency'],
  ['year1', 'Turnover year 1'], ['turnover1', 'Turnover amount 1'], ['year2', 'Turnover year 2'],
  ['turnover2', 'Turnover amount 2'], ['year3', 'Turnover year 3'], ['turnover3', 'Turnover amount 3'],
] as const;
export const quoteFields = [
  ['title', 'Proposal title'], ['contact', 'Customer contact'], ['contactEmail', 'Customer contact email'],
  ['endCustomer', 'End customer'], ['partner', 'Partner'], ['purpose', 'Proposal purpose'],
  ['term', 'Term and billing schedule'], ['description', 'Scope and commercial terms'], ['startDate', 'Term starts'],
  ['endDate', 'Term ends'], ['productVersion', 'Product version'], ['purchaseReference', 'Customer PO reference'],
] as const;
export const quotePriceFields = [
  ['deployment', 'Deployment charge'], ['cloud', 'Cloud charge'], ['integration', 'Integration charge'],
  ['secondaryDeployment', 'Perpetual deployment charge'], ['secondaryCloud', 'Perpetual cloud charge'],
  ['secondaryIntegration', 'Perpetual integration charge'], ['taxRate', 'Tax rate (%)'], ['manualNet', 'Uploaded quote net amount'],
  ['manualTax', 'Uploaded quote tax amount'],
] as const;
export const licenseFields = [
  ['title', 'License title'], ['licenseFor', 'License for'], ['supplier', 'Supplier'], ['supplierAddress', 'Supplier address'],
  ['clientAddress', 'Client address'], ['endCustomer', 'End customer'], ['endCustomerEmail', 'End customer email'],
  ['environmentKey', 'Environment key number'], ['poReference', 'PO reference'], ['poDate', 'PO date'],
  ['partner1', 'Primary partner'], ['partner2', 'Secondary partner'], ['distributor', 'Distributor'],
  ['validFrom', 'Valid from'], ['validTo', 'Valid until'], ['notes', 'License notes'],
] as const;
const quickFields = ['name', 'address', 'city', 'district', 'postalCode', 'officeEmail'];

export const salesFiles = {
  incorporation: 'Incorporation certificate', pan: 'PAN card', gst: 'GST certificate', financials: 'Balance sheet and P&L',
  cheque: 'Cancelled cheque', msmed: 'MSMED certificate', 'msmed-document': 'MSMED supporting document',
  'registration-quote': 'Registration proposal', 'registration-po': 'Registration PO',
  proposal: 'Proposal PDF', 'license-document': 'License document', 'license-evidence': 'License supporting file',
} as const;
export type SalesFileSlot = keyof typeof salesFiles;

export function uploadSlots(kind: SalesKind, fields: Record<string, string>): SalesFileSlot[] {
  if (kind === 'registration') return fields.category === 'quick' ? []
    : ['incorporation', 'pan', 'gst', 'financials', 'cheque', 'msmed', 'msmed-document', 'registration-quote', 'registration-po'];
  if (isManual(kind)) return ['proposal'];
  if (kind === 'license') return fields.licenseMode === 'upload' ? ['license-document', 'license-evidence'] : ['license-evidence'];
  return [];
}
export function requiredFile(kind: SalesKind, fields: Record<string, string>): SalesFileSlot | null {
  return isManual(kind) ? 'proposal' : kind === 'license' && fields.licenseMode === 'upload' ? 'license-document' : null;
}
export function visibleSalesFields(kind: SalesKind, fields: Record<string, string>) {
  if (kind === 'registration') return fields.category === 'quick'
    ? registrationFields.filter(([key]) => quickFields.includes(key)) : registrationFields;
  if (kind === 'license') return licenseFields;
  return quoteFields;
}

const text = (value: unknown, max = 500): value is string => typeof value === 'string' && value.length <= max;
const named = (value: unknown): value is string => text(value) && !!value.trim();
const validId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
export const validSalesKind = (value: unknown): value is SalesKind => salesKinds.includes(value as SalesKind);
const validRevision = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
export const salesRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const validMap = (value: unknown, limit: number, max: number): value is Record<string, string> => {
  const record = salesRecord(value);
  return !!record && Object.keys(record).length <= limit &&
    Object.entries(record).every(([key, entry]) => /^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(key) && text(entry, max));
};
export const salesDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && taskDay(value) !== null;
export const salesAmount = (value: string) => /^\d{1,10}(?:\.\d{1,2})?$/.test(value);
export const salesQuantity = (value: string) => /^\d{1,6}(?:\.\d{1,3})?$/.test(value) && Number(value) > 0;
export const validSalesFilename = (slot: string, name: string) => validKickoffFilename(name) && (slot !== 'proposal' || /\.pdf$/i.test(name));

function rows<T>(input: unknown, cap: number, parse: (value: unknown) => T | null) {
  if (!Array.isArray(input) || input.length > cap) return null;
  const result: T[] = [];
  for (const raw of input) {
    const row = parse(raw);
    if (row === null) return null;
    result.push(row);
  }
  return result;
}

export function decodeSalesKey(value: unknown): SalesKey | null {
  const { kind, id } = salesRecord(value) ?? {};
  return validSalesKind(kind) && validId(id) ? { kind, id } : null;
}
function row(value: unknown): SalesRow | null {
  const key = decodeSalesKey(value);
  const { reference, title, customer, status, updatedAt } = salesRecord(value) ?? {};
  return key && named(reference) && named(title) && named(customer) && named(status) && named(updatedAt)
    ? { ...key, reference, title, customer, status, updatedAt } : null;
}
function related(value: unknown): SalesRelated | null {
  const key = decodeSalesKey(value);
  const { reference, status } = salesRecord(value) ?? {};
  return key && named(reference) && named(status) ? { ...key, reference, status } : null;
}
function money(value: unknown): SalesMoney | null {
  const { currency, net, tax, total } = salesRecord(value) ?? {};
  return typeof currency === 'string' && /^[A-Z]{3}$/.test(currency)
    && [net, tax, total].every((amount) => typeof amount === 'string' && salesAmount(amount))
    ? { currency, net: net as string, tax: tax as string, total: total as string } : null;
}
export function decodeSalesTotals(value: unknown): SalesTotals | null {
  const data = money(value);
  const { type, pricingToken } = salesRecord(value) ?? {};
  return data && type === 'sales-totals' && validRevision(pricingToken) ? { ...data, pricingToken } : null;
}
export function decodeSalesInputs(value: unknown): SalesInputs | null {
  const { fields, choices, lines, directors } = salesRecord(value) ?? {};
  if (!validMap(fields, 64, 4096) || !validMap(choices, 20, 120)) return null;
  const items = rows<SalesLine>(lines, 50, (raw) => {
    const { description, quantity, rate, section } = salesRecord(raw) ?? {};
    return named(description) && text(quantity, 12) && text(rate, 14) && (section === 'primary' || section === 'secondary')
      ? { description, quantity, rate, section } : null;
  });
  const people = rows<SalesDirector>(directors, 20, (raw) => {
    const { name, designation, identification, email } = salesRecord(raw) ?? {};
    return named(name) && text(designation) && text(identification) && text(email) ? { name, designation, identification, email } : null;
  });
  return items && people ? { fields, choices, lines: items, directors: people } : null;
}
export function decodeSalesList(value: unknown, kind: SalesKind, queue: SalesQueue, before?: number) {
  const body = salesRecord(value);
  if (body?.type !== 'sales-list' || body.kind !== kind || body.queue !== queue) return null;
  const items = rows(body.items, 30, row);
  const counts = salesRecord(body.counts);
  if (!items || items.some((item, index) => item.kind !== kind || item.id >= (items[index - 1]?.id ?? before ?? 2_147_483_648))) return null;
  if (body.next !== null && (!validId(body.next) || items.length !== 30 || body.next !== items.at(-1)?.id)) return null;
  if (!counts || salesQueues.some((key) => !Number.isSafeInteger(counts[key]) || Number(counts[key]) < 0)) return null;
  return { items, counts: counts as Record<SalesQueue, number>, next: body.next };
}
export function decodeSalesOptions(value: unknown, kind: SalesKind): SalesOptions | null {
  const body = salesRecord(value);
  if (body?.type !== 'sales-options' || body.kind !== kind) return null;
  const groups = rows<SalesOptionGroup>(body.groups, 20, (raw) => {
    const { key, label, required, options } = salesRecord(raw) ?? {};
    const choices = rows<SalesChoice>(options, 100, (raw) => {
      const { id, label } = salesRecord(raw) ?? {};
      return text(id, 120) && !!id && named(label) ? { id, label } : null;
    });
    return typeof key === 'string' && /^[A-Za-z][A-Za-z0-9-]{0,39}$/.test(key) && named(label) && typeof required === 'boolean'
      && choices && new Set(choices.map(({ id }) => id)).size === choices.length ? { key, label, required, options: choices } : null;
  });
  const sources = rows(body.sources, 30, (raw) => {
    const key = related(raw);
    const { title, customer } = salesRecord(raw) ?? {};
    return key && isQuote(key.kind) && named(title) && named(customer) ? { ...key, title, customer } : null;
  });
  return groups && sources && new Set(groups.map(({ key }) => key)).size === groups.length ? { groups, sources } : null;
}
export function decodeSalesDetail(value: unknown, expected: { kind: SalesKind; id?: number }): SalesDetail | null {
  const body = salesRecord(value);
  const entry = row(value);
  if (body?.type !== 'sales-detail' || !entry || entry.kind !== expected.kind || (expected.id !== undefined && entry.id !== expected.id)) return null;
  const { revision, eligibleForOrder, deliveryTo, actions, choiceLabels } = body;
  const inputs = decodeSalesInputs(body.inputs);
  const source = related(body.source);
  const amounts = money(body.money);
  const versions = rows(body.versions, 30, related);
  const files = rows<SalesAsset>(body.files, 40, (raw) => {
    const { id, slot, name, mimeType, active } = salesRecord(raw) ?? {};
    return validId(id) && named(slot) && text(name, 160) && validKickoffFilename(name)
      && text(mimeType, 100) && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType) && typeof active === 'boolean'
      ? { id, slot, name, mimeType, active } : null;
  });
  const deliveries = rows<SalesDelivery>(body.deliveries, 30, (raw) => {
    const { id, state, to, at, note } = salesRecord(raw) ?? {};
    return validId(id) && (state === 'queued' || state === 'sent' || state === 'failed') && named(to) && named(at) && text(note, 4096)
      ? { id, state, to, at, note } : null;
  });
  const history = rows<SalesDetail['history'][number]>(body.history, 30, (raw) => {
    const { id, action, at, actor, note, status } = salesRecord(raw) ?? {};
    return validId(id) && named(action) && named(at) && named(actor) && text(note, 4096) && named(status)
      ? { id, action, at, actor, note, status } : null;
  });
  if (!inputs || !validMap(choiceLabels, 20, 500) || !validRevision(revision) || !versions || !files || !history || !deliveries || typeof eligibleForOrder !== 'boolean'
    || !text(deliveryTo) || (body.source !== null && !source) || (body.money !== null && !amounts) || !Array.isArray(actions)
    || new Set(actions).size !== actions.length || actions.some((action) => typeof action !== 'string' || !Object.hasOwn(salesActions, action))) return null;
  if ([files, deliveries, history].some((list) => new Set(list.map(({ id }) => id)).size !== list.length)) return null;
  return { ...entry, revision, inputs, choiceLabels, source, versions, files, money: amounts, actions: actions as SalesAction[], eligibleForOrder, deliveryTo, deliveries, history };
}

export function validateSalesInputs(kind: SalesKind, inputs: SalesInputs) {
  const { fields, lines, directors } = inputs;
  if (!(kind === 'registration' ? fields.name : fields.title)?.trim()) return 'Enter a name or title.';
  for (const key of ['commenced', 'startDate', 'endDate', 'poDate', 'validFrom', 'validTo']) {
    if (fields[key] && !salesDate(fields[key])) return 'Use YYYY-MM-DD for dates.';
  }
  if ((fields.startDate && fields.endDate && fields.startDate > fields.endDate)
    || (fields.validFrom && fields.validTo && fields.validFrom > fields.validTo)) return 'The end date must be on or after the start date.';
  if (kind === 'registration') {
    if (!registrationCategories.some(({ id }) => id === fields.category)) return 'Choose a registration category.';
    if (!fields.address || !fields.city || !fields.officeEmail) return 'Enter the address, city, and office email.';
    if (fields.category !== 'quick' && !fields.registrationNumber) return 'Enter the registration number.';
    if (directors.some(({ name }) => !name.trim())) return 'Enter a name for each director.';
  }
  if (isQuote(kind)) {
    if (!fields.quoteType || !fields.term) return 'Choose a quote type and enter the term.';
    if (isGeneratedQuote(kind) && !lines.length) return 'Add at least one priced item.';
    if (fields.quoteType === 'combined' && isGeneratedQuote(kind) &&
      (!lines.some(({ section }) => section === 'primary') || !lines.some(({ section }) => section === 'secondary'))) {
      return 'Add subscription and perpetual items for this quote.';
    }
    if (isManual(kind) && !salesAmount(fields.manualNet ?? '')) return 'Enter the net amount from the uploaded quote.';
  }
  if (kind === 'license') {
    if (!licenseModes.some(({ id }) => id === fields.licenseMode)) return 'Choose how to create the license.';
    if (!fields.endCustomerEmail) return 'Enter the delivery contact email.';
    if (fields.licenseMode === 'generated' && (!fields.environmentKey || !lines.length)) return 'Add an environment key and licensed products.';
  }
  if (lines.some(({ description, quantity, rate }) => !description.trim() || !salesQuantity(quantity)
    || (kind !== 'license' && !salesAmount(rate)))) return 'Check each item’s description, quantity, and rate.';
  if (quotePriceFields.some(([key]) => fields[key] && !salesAmount(fields[key]))) return 'Use nonnegative amounts with up to two decimal places.';
  if (fields.taxRate && Number(fields.taxRate) > 100) return 'Enter a tax rate from 0 to 100.';
  if (['officeEmail', 'contactEmail', 'directorEmail', 'supportEmail', 'salesEmail', 'endCustomerEmail']
    .map((key) => fields[key]).concat(directors.map(({ email }) => email))
    .some((email) => email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return 'Check the email addresses.';
  return '';
}
