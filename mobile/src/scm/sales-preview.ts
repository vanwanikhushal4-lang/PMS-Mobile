import { decodeSalesInputs, decodeSalesKey, isGeneratedQuote, isManual, isQuote, isRevision, requiredFile, revisedKind,
  saleQuoteTypes, salesActions, salesAmount, salesQueues, salesRecord, salesRoles, uploadSlots, validSalesFilename, validSalesKind, validateSalesInputs,
  type SalesAction, type SalesAsset, type SalesDetail, type SalesInputs, type SalesKey, type SalesKind, type SalesMoney,
  type SalesOptionGroup, type SalesPicked, type SalesRole, type SalesRow } from './sales-contract.ts';

type Stage = 'finance' | 'sales' | 'management' | 'business' | 'approved' | 'returned' | 'quick' | 'failed' | 'sent';
type RecordState = Omit<SalesDetail, 'actions' | 'versions' | 'source' | 'eligibleForOrder' | 'deliveryTo' | 'choiceLabels'> & {
  stage: Stage; returnedFrom?: Stage; sourceKey: SalesKey | null; rootId: number;
};
type PreviewAsset = SalesPicked | { pages: string[][] };
const byRole: Record<SalesRole, string> = {
  author: 'Rohan Mehta', 'sales-manager': 'Anika Bose', md: 'Aditi Shah', 'business-head': 'Priya Menon',
  collections: 'Kabir Shah', account: 'Samira Roy',
};
const reviewRole: Partial<Record<Stage, SalesRole>> = { finance: 'collections', sales: 'sales-manager', management: 'md', business: 'business-head' };
const date = '2026-11-20T09:00:00Z';
const approvedStages = ['approved', 'quick', 'sent', 'failed'];

const keyOf = ({ kind, id }: SalesKey) => ({ kind, id });
const activeStatus = (stage: Stage, kind: SalesKind) => {
  switch (stage) {
    case 'finance': return 'Awaiting finance review';
    case 'sales': return 'Awaiting sales review';
    case 'management': return 'Awaiting MD review';
    case 'business': return 'Awaiting business head review';
    case 'approved': return kind === 'license' ? 'Approved for delivery' : 'Approved';
    case 'returned': return 'Returned for changes';
    case 'quick': return 'Quick customer';
    case 'failed': return 'Delivery failed';
    case 'sent': return 'License sent';
  }
};

const scale = (value: string, places: number) => {
  const [whole, decimal = ''] = value.split('.');
  return BigInt(whole + decimal.padEnd(places, '0'));
};
const amount = (minor: bigint) => {
  const digits = String(minor).padStart(3, '0');
  return digits.slice(0, -2) + '.' + digits.slice(-2);
};

function price(kind: SalesKind, inputs: SalesInputs): SalesMoney | null {
  const { fields, lines } = inputs;
  const cents = (key: string) => scale(fields[key] || '0', 2);
  const charges = ['deployment', 'cloud', 'integration'];
  if (fields.quoteType === 'combined') charges.push('secondaryDeployment', 'secondaryCloud', 'secondaryIntegration');
  const net = isManual(kind) ? cents('manualNet')
    : lines.reduce((sum, line) => sum + (scale(line.rate, 2) * scale(line.quantity, 3) + BigInt(500)) / BigInt(1000), BigInt(0))
      + charges.reduce((sum, key) => sum + cents(key), BigInt(0));
  const tax = isManual(kind) ? cents('manualTax') : (net * cents('taxRate') + BigInt(5000)) / BigInt(10000);
  const result = { currency: 'INR', net: amount(net), tax: amount(tax), total: amount(net + tax) };
  return salesAmount(result.total) ? result : null;
}

function visible(item: RecordState, role: SalesRole) {
  if (role === 'author' || role === 'sales-manager' || role === 'md') return true;
  if (role === 'business-head') return item.kind === 'license';
  if (role === 'collections') return item.kind === 'registration' || item.kind === 'license';
  return item.kind === 'registration' || item.kind === 'license';
}

function actions(item: RecordState, role: SalesRole, alreadyHasLicense: boolean): SalesAction[] {
  if (role === reviewRole[item.stage]) return ['approve', 'reject'];
  if (role === 'author') {
    if (item.stage === 'returned') return ['repair'];
    if (item.stage === 'approved' && isQuote(item.kind)) return alreadyHasLicense ? ['revise'] : ['revise', 'create-license'];
  }
  if (role === 'collections' && item.kind === 'license') {
    if (item.stage === 'approved') return ['deliver'];
    if (item.stage === 'failed') return ['retry-delivery'];
  }
  return [];
}

export function createSalesPreview() {
  let sequence = 900;
  const assets = new Map<number, PreviewAsset>();
  const quotes = new Map<string, { binding: string; money: SalesMoney }>();
  const receipts = new Map<string, { payload: string; data: object }>();
  const items: RecordState[] = [];

  const token = () => String(++sequence).padEnd(43, '_');
  const locate = (key: SalesKey | null) => key ? items.find((item) => item.kind === key.kind && item.id === key.id) : undefined;
  const licenseFor = (key: SalesKey) => items.some((item) => item.kind === 'license' && item.sourceKey?.kind === key.kind && item.sourceKey?.id === key.id);
  const row = ({ id, kind, reference, title, customer, status, updatedAt }: RecordState): SalesRow => (
    { id, kind, reference, title, customer, status, updatedAt }
  );
  const related = (item: RecordState) => ({ ...keyOf(item), reference: item.reference, status: item.status });
  const eligible = (item: RecordState) => isQuote(item.kind) && item.stage === 'approved' || item.kind === 'license' && item.stage === 'sent';
  const snapshot = (item: RecordState, role: SalesRole) => {
    const source = locate(item.sourceKey);
    return { ...row(item), type: 'sales-detail', revision: item.revision, inputs: item.inputs,
      source: source && visible(source, role) ? related(source) : null,
      versions: isQuote(item.kind) ? items.filter((other) => other.rootId === item.rootId && other.id !== item.id && isQuote(other.kind) && visible(other, role))
        .slice(0, 30).map(related) : [],
      files: item.files, money: item.money, actions: actions(item, role, licenseFor(item)), eligibleForOrder: eligible(item),
      choiceLabels: Object.fromEntries(options(item.kind, '').groups.flatMap((group) => {
        const choice = group.options.find(({ id }) => id === item.inputs.choices[group.key]);
        return choice ? [[group.key, choice.label]] : [];
      })),
      deliveryTo: item.kind === 'license' && ['approved', 'failed', 'sent'].includes(item.stage) ? item.inputs.fields.endCustomerEmail : '',
      deliveries: item.deliveries, history: item.history };
  };

  function addFile(item: RecordState, slot: string, name: string, mimeType: string, source: PreviewAsset) {
    const file: SalesAsset = { id: ++sequence, slot, name, mimeType, active: true };
    assets.set(file.id, source);
    item.files = [file, ...item.files.map((entry) => entry.slot === slot ? { ...entry, active: false } : entry)].slice(0, 40);
  }

  function generate(item: RecordState, slot: 'proposal' | 'license-document') {
    const headings = ['PMS sample document', item.reference + ' / ' + item.title, item.customer, ''];
    const fields = item.money ? [
      'Net ' + item.money.currency + ' ' + item.money.net,
      'Tax ' + item.money.currency + ' ' + item.money.tax,
      'Total ' + item.money.currency + ' ' + item.money.total,
    ] : ['Environment ' + (item.inputs.fields.environmentKey || 'Preview'), 'For ' + (item.inputs.fields.licenseFor || item.customer)];
    const content = headings.concat(item.inputs.lines.map((line) => line.description + ' x ' + line.quantity
      + (isQuote(item.kind) ? ' @ ' + line.rate : '')), [''], fields);
    const pages: string[][] = [];
    for (let start = 0; start < content.length; start += 35) pages.push(content.slice(start, start + 35));
    addFile(item, slot, item.reference + '.pdf', 'application/pdf', { pages });
  }

  function log(item: RecordState, role: SalesRole, action: string, note = '') {
    item.status = activeStatus(item.stage, item.kind);
    item.revision = token();
    item.history = [{ id: sequence, action, at: date, actor: byRole[role], note, status: item.status }, ...item.history].slice(0, 30);
  }

  const sampleCustomer = 'Riverside Works';
  function sample(kind: SalesKind, id: number, title: string, reference: string, stage: Stage, inputs: SalesInputs, sourceKey: SalesKey | null = null) {
    const item: RecordState = { kind, id, title, customer: kind === 'registration' ? title : sampleCustomer, reference, stage,
      status: activeStatus(stage, kind), updatedAt: date, inputs, sourceKey, rootId: id, revision: token(), files: [], deliveries: [], history: [],
      money: isQuote(kind) ? price(kind, inputs) : null };
    items.unshift(item);
    if (isQuote(kind)) generate(item, 'proposal');
    if (kind === 'license') generate(item, 'license-document');
    return item;
  }
  sample('registration', 701, 'Harbor Clinic', 'RF-701', 'finance', {
    fields: { name: 'Harbor Clinic', category: 'customer', address: '12 Harbor Road', city: 'Mumbai', officeEmail: 'admin@example.test',
      registrationNumber: 'HC-42', msmed: 'yes', msmedType: 'Small' }, choices: { reviewer1: 'collections' }, lines: [],
    directors: [{ name: 'Nina Patel', designation: 'Director', identification: 'HC-D1', email: 'nina@example.test' }],
  });
  const standard = sample('standard', 702, 'Riverside access rollout', 'VP-702', 'sales', {
    fields: { title: 'Riverside access rollout', quoteType: 'subscription', term: '12 months', taxRate: '18', cloud: '1000' },
    choices: { customer: '44', product: 'vpn', reviewer1: 'sales-manager', reviewer2: 'md' }, directors: [],
    lines: [{ description: 'VPN access seat', quantity: '10', rate: '2500', section: 'primary' }],
  });
  const manual = sample('manual', 703, 'Riverside onsite training', 'VP-703', 'approved', {
    fields: { title: 'Riverside onsite training', quoteType: 'fixed', term: 'One workshop', manualNet: '12000', manualTax: '2160' },
    choices: { customer: '44', reviewer1: 'sales-manager', reviewer2: 'md' }, lines: [], directors: [],
  });
  sample('license', 704, 'Riverside pilot license', 'VL-704', 'approved', {
    fields: { title: 'Riverside pilot license', environmentKey: 'PILOT', licenseMode: 'generated', endCustomerEmail: 'pilot@example.test', poReference: 'PO-PILOT' },
    choices: { reviewer1: 'sales-manager', reviewer2: 'business-head' }, directors: [],
    lines: [{ description: 'Pilot seat', quantity: '10', rate: '', section: 'primary' }],
  }, keyOf(manual));
  log(standard, 'author', 'Submitted');

  function options(kind: SalesKind, query: string) {
    const customers = [{ id: '44', label: sampleCustomer }, ...items.filter((item) => item.kind === 'registration'
      && (item.stage === 'quick' || (item.stage === 'approved' && item.inputs.fields.category === 'customer')))
      .map(({ id, title }) => ({ id: String(id), label: title }))];
    const reviewer = (key: string, role: SalesRole): SalesOptionGroup => ({
      key, label: role === 'collections' ? 'Finance authorizer' : key === 'reviewer1' ? 'First approver' : 'Second approver',
      required: true, options: [{ id: role, label: byRole[role] }],
    });
    const groups = kind === 'registration' ? [reviewer('reviewer1', 'collections')]
      : [reviewer('reviewer1', 'sales-manager'), reviewer('reviewer2', kind === 'license' ? 'business-head' : 'md')];
    if (isQuote(kind)) {
      groups.unshift({ key: 'customer', label: 'Customer', required: true, options: customers
        .filter(({ label }) => !query || label.toLowerCase().includes(query)).slice(0, 100) });
      groups.push({ key: 'product', label: 'Product', required: false, options: [{ id: 'vpn', label: 'Service Operations · VPN Access' },
        { id: 'asset', label: 'Endpoint Management · Asset Inventory' }] });
    }
    const sources = kind === 'license' ? items.filter((item) => eligible(item) && isQuote(item.kind) && !licenseFor(item)
      && (!query || [item.reference, item.title, item.customer].join(' ').toLowerCase().includes(query))).slice(0, 30)
      .map((item) => ({ ...related(item), title: item.title, customer: item.customer })) : [];
    return { groups, sources, customers };
  }

  function handle<T>(path: string | undefined, input: Record<string, unknown>, respond: (body: object, status?: number) => T) {
    if (!path?.startsWith('sales/')) return null;
    const role = (input.previewRole ?? 'author') as SalesRole;
    const reject = (status: number, reason = 'invalid-sales') => respond({ kind: 'rejected', reason }, status);
    if (!salesRoles.includes(role)) return reject(403);
    const target = decodeSalesKey(input.target);
    const current = locate(target);
    const kind = input.kind ?? target?.kind;
    if (!validSalesKind(kind)) return reject(400);
    const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
    if (path === 'sales/list') {
      const queue = input.queue as typeof salesQueues[number];
      if (!salesQueues.includes(queue)) return reject(400);
      const scoped = items.filter((item) => item.kind === kind && visible(item, role) &&
        [item.reference, item.customer, item.title, item.status].join(' ').toLowerCase().includes(query));
      const groups = {
        review: scoped.filter((item) => actions(item, role, licenseFor(item)).some((action) =>
          action === 'approve' || action === 'deliver' || action === 'retry-delivery')),
        mine: role === 'author' ? scoped : [],
        approved: scoped.filter((item) => approvedStages.includes(item.stage)),
        returned: scoped.filter((item) => item.stage === 'returned'),
      };
      const page = groups[queue].filter(({ id }) => input.before === undefined || id < Number(input.before));
      const list = page.slice(0, 30).map(row);
      return respond({ type: 'sales-list', kind, queue, items: list, next: page.length > 30 ? list.at(-1)?.id : null,
        counts: Object.fromEntries(salesQueues.map((key) => [key, groups[key].length])) });
    }
    if (path === 'sales/options') {
      if (role !== 'author') return reject(403);
      const { groups, sources } = options(kind, query);
      return respond({ type: 'sales-options', kind, groups, sources });
    }
    if (path === 'sales/detail') {
      return current && visible(current, role) ? respond(snapshot(current, role)) : reject(404, 'sales-not-found');
    }
    const inputs = decodeSalesInputs(input);
    const quoteBinding = inputs && JSON.stringify([kind, inputs]);
    if (path === 'sales/price') {
      if (role !== 'author') return reject(403);
      if (!inputs || !quoteBinding || !isQuote(kind) || validateSalesInputs(kind, inputs)) return reject(400);
      const totals = price(kind, inputs);
      if (!totals) return reject(400);
      const pricingToken = token();
      quotes.set(pricingToken, { binding: quoteBinding, money: totals });
      return respond({ ...totals, pricingToken, type: 'sales-totals' });
    }
    const requestKey = typeof input.requestKey === 'string' && input.requestKey ? [role, path, input.requestKey].join(':') : '';
    if (!requestKey) return reject(400);
    const payload = JSON.stringify(input);
    const existing = receipts.get(requestKey);
    if (existing) return existing.payload === payload ? respond(existing.data) : reject(409, 'sales-conflict');
    const save = (item: RecordState) => {
      const data = snapshot(item, role);
      receipts.set(requestKey, { payload, data: JSON.parse(JSON.stringify(data)) as object });
      return respond(data);
    };
    if (path === 'sales/decision') {
      if (!current || !visible(current, role)) return reject(404, 'sales-not-found');
      if (input.revision !== current.revision) return reject(409, 'sales-conflict');
      const note = typeof input.note === 'string' ? input.note.trim() : '';
      const action = input.action as SalesAction;
      if (!actions(current, role, licenseFor(current)).includes(action)) return reject(403);
      if (note.length > 4096 || (action === 'reject' && !note)) return reject(400);
      if (action === 'approve') {
        current.stage = current.stage === 'sales' ? (current.kind === 'license' ? 'business' : 'management') : 'approved';
      } else if (action === 'reject') {
        current.returnedFrom = current.stage;
        current.stage = 'returned';
      } else if (action === 'deliver' || action === 'retry-delivery') {
        if (!current.inputs.fields.endCustomerEmail || !current.files.some((file) => file.slot === 'license-document' && file.active)) return reject(400);
        const failed = current.id === 704 && action === 'deliver';
        current.stage = failed ? 'failed' : 'sent';
        current.deliveries = [{ id: ++sequence, state: current.stage, to: current.inputs.fields.endCustomerEmail, at: date,
          note: failed ? 'Preview delivery failed. Retry is available.' : 'Preview delivery recorded.' }, ...current.deliveries].slice(0, 30);
      } else return reject(403);
      log(current, role, salesActions[action], note);
      return save(current);
    }
    if (path !== 'sales/submit') return reject(404, 'sales-not-found');
    if (role !== 'author') return reject(403);
    if (!inputs || validateSalesInputs(kind, inputs)) return reject(400);
    const { fields, choices } = inputs;
    const operation = input.operation;
    const repair = operation === 'repair';
    const revision = operation === 'revise';
    if (repair) {
      if (!current || current.kind !== kind) return reject(404, 'sales-not-found');
      if (input.revision !== current.revision) return reject(409, 'sales-conflict');
      const originalCategory = current.inputs.fields.category;
      if (current.stage !== 'returned' || (kind === 'registration' && (originalCategory
        ? originalCategory !== fields.category : fields.category === 'quick'))) return reject(403);
    } else if (operation === 'create' ? isRevision(kind) || !!target : !revision || !isRevision(kind)) return reject(400);

    const source = locate(decodeSalesKey(input.source));
    if (revision && (!source || !isQuote(source.kind) || source.stage !== 'approved' || revisedKind(source.kind) !== kind
      || input.revision !== source.revision || source.inputs.choices.customer !== choices.customer)) return reject(409, 'sales-conflict');
    if (kind === 'license' && !repair && (!source || !isQuote(source.kind) || !eligible(source) || licenseFor(source))) return reject(409, 'sales-conflict');
    if (isQuote(kind) && !saleQuoteTypes.some(({ id }) => id === fields.quoteType)) return reject(400);
    const eligibleOptions = options(kind, '');
    if (fields.category !== 'quick' && eligibleOptions.groups.some(({ key, required, options: choicesForKey }) =>
      (required || choices[key]) && !choicesForKey.some(({ id }) => id === choices[key]))) return reject(400);
    const priced = typeof input.pricingToken === 'string' ? quotes.get(input.pricingToken) : undefined;
    if (isQuote(kind) && (!priced || priced.binding !== quoteBinding)) return reject(409, 'sales-price-expired');
    const picked = salesRecord(input.files) ?? {};
    const removeFiles = Array.isArray(input.removeFiles) ? input.removeFiles : [];
    const slots = uploadSlots(kind, fields);
    const required = requiredFile(kind, fields);
    const allowedSlot = (slot: unknown): slot is typeof slots[number] => typeof slot === 'string' && slots.some((value) => value === slot);
    if (removeFiles.some((slot) => !allowedSlot(slot) || Object.hasOwn(picked, String(slot)))
      || Object.entries(picked).some(([slot, raw]) => {
        const file = salesRecord(raw);
        return !allowedSlot(slot) || !file || typeof file.uri !== 'string' || !file.uri || typeof file.name !== 'string'
          || !validSalesFilename(slot, file.name) || typeof file.mimeType !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(file.mimeType);
      })) return reject(400);
    if (required && !picked[required] && (!repair || removeFiles.includes(required) ||
      (kind === 'license' && current?.inputs.fields.licenseMode !== 'upload') ||
      !current?.files.some((file) => file.slot === required && file.active))) return reject(400);
    if (kind === 'registration' && items.some((item) => item.kind === 'registration' && item.id !== current?.id
      && item.title.toLowerCase() === fields.name.toLowerCase())) return reject(409, 'sales-duplicate');
    const nextId = ++sequence;
    const root = revision && source ? items.find((item) => item.id === source.rootId) : undefined;
    const version = root ? items.filter((item) => item.rootId === root.id && isRevision(item.kind)).length + 1 : 0;
    const title = kind === 'registration' ? fields.name : fields.title;
    const customer = kind === 'registration' ? title : kind === 'license' ? (repair ? current?.customer : source?.customer)
      : eligibleOptions.customers.find(({ id }) => id === choices.customer)?.label;
    if (!customer) return reject(400);
    const initial = kind === 'registration' ? (fields.category === 'quick' ? 'quick' : 'finance') : 'sales';
    const item: RecordState = repair && current ? current : {
      id: nextId, kind, title, customer, reference: root ? root.reference + '.' + version
        : (kind === 'registration' ? 'RF-' : kind === 'license' ? 'VL-' : 'VP-') + nextId,
      updatedAt: date, status: '', inputs, stage: initial, sourceKey: source ? keyOf(source) : null,
      rootId: root?.id ?? nextId, revision: '', files: [], money: null, deliveries: [], history: [],
    };
    item.title = title;
    item.customer = customer;
    item.stage = repair ? item.returnedFrom ?? initial : initial;
    item.inputs = inputs;
    item.money = priced?.money ?? null;
    item.files = item.files.map((file) => removeFiles.includes(file.slot) ? { ...file, active: false } : file);
    for (const [slot, file] of Object.entries(picked) as [string, SalesPicked][]) addFile(item, slot, file.name, file.mimeType, file);
    if (isGeneratedQuote(kind)) generate(item, 'proposal');
    if (kind === 'license' && fields.licenseMode === 'generated') generate(item, 'license-document');
    log(item, role, repair ? 'Edited and resent' : revision ? 'Formal revision submitted' : 'Submitted');
    if (!repair) items.unshift(item);
    return save(item);
  }

  function attachment(target: SalesKey, fileId: number, role: SalesRole) {
    const item = locate(target);
    return item && visible(item, role) && item.files.some(({ id }) => id === fileId) ? assets.get(fileId) : undefined;
  }
  function purchaseSources() {
    return items.flatMap((item) => {
      if (!isQuote(item.kind) || !eligible(item) || !item.money) return [];
      const license = items.find((entry) => entry.kind === 'license' && eligible(entry)
        && entry.sourceKey?.id === item.id && entry.sourceKey?.kind === item.kind);
      const choice = item.inputs.choices.product;
      const product = choice === 'vpn' ? { suite: 'Service Operations', tool: 'VPN Access' }
        : choice === 'asset' ? { suite: 'Endpoint Management', tool: 'Asset Inventory' } : undefined;
      return [{ ...keyOf(item), reference: item.reference, title: item.title, customer: item.customer, ...(product ? { product } : {}),
        term: item.inputs.fields.term ?? '', amount: item.money.total, currency: item.money.currency, license: license?.reference ?? '' }];
    });
  }
  function importRegistration(code: string, fields: Record<string, string>, apply: boolean) {
    if (items.some((item) => item.kind === 'registration' && item.inputs.fields.name?.toLowerCase() === fields.name.toLowerCase())) return false;
    if (!apply) return true;
    const item = sample('registration', ++sequence, fields.name, 'RF-' + sequence, 'finance',
      { fields: { name: fields.name, category: 'customer', officeEmail: fields.email, city: fields.city, country: fields.country, registrationNumber: code },
        choices: { reviewer1: 'collections' }, lines: [], directors: [] });
    log(item, 'author', 'Imported for review');
    return true;
  }
  return { handle, attachment, purchaseSources, importRegistration };
}
