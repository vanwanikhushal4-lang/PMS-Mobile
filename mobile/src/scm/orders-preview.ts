import { validKickoffFilename } from './kickoff-contract.ts';
import { salesDate, salesRecord, type SalesPicked } from './sales-contract.ts';
import {
  decodeInvoiceInput, decodeOrderAB, decodeOrderC, decodeOrderDraft, decodePaymentInput, isOrderAction, orderABError, orderActions,
  orderCError, orderDraftError, orderFileSlots, orderPoSlots, orderQueues, orderRoles, tenureFields, validateDates,
  type OrderABRecord, type OrderAction, type OrderAsset, type OrderBalance, type OrderDetail, type OrderDraft, type OrderExportSpec, type OrderFileSlot,
  type OrderHistory, type OrderKind, type OrderOptions, type OrderProject, type OrderProposal,
  type OrderQueue, type OrderRole, type OrderRow,
} from './orders-contract.ts';
import type { FormC, PurchaseOrderDetail } from './publishing-contract.ts';

type Stage = 'sales' | 'implementation' | 'collections' | 'returned-sales' | 'returned-collections' | 'approved' | 'manual';
type Item = Omit<OrderDetail, 'actions' | 'totals' | 'purchaseAmount' | 'balance' | 'canInspectRecords' | 'canInspectTasks' | 'formCStatus'> & {
  stage: Stage;
};
type PreviewSource = { proposals: () => OrderProposal[]; projects: () => OrderProject[] };
const actor: Record<OrderRole, string> = {
  author: 'Rohan Mehta', 'sales-manager': 'Anika Bose', implementor: 'Dev Singh', 'support-manager': 'Noor Paul',
  collections: 'Kabir Shah', account: 'Samira Roy',
};
const sales = [{ id: 'sales-manager', label: actor['sales-manager'] }];
const collections = [{ id: 'collections', label: actor.collections }];
const implementors = [{ id: 'implementor', label: actor.implementor }, { id: 'support-manager', label: actor['support-manager'] }];
const when = '2026-11-20T09:00:00Z';
const statusText: Record<Stage, string> = {
  sales: 'Awaiting Forms A/B', implementation: 'Awaiting Form C', collections: 'Awaiting collection review',
  'returned-sales': 'Returned by sales', 'returned-collections': 'Returned by collections', approved: 'Approved', manual: 'Manual order recorded',
};
const fixed = (value: string) => {
  const [whole, cents = ''] = value.split('.');
  return BigInt(whole + cents.padEnd(2, '0'));
};
const decimal = (value: bigint) => {
  const text = String(value).padStart(3, '0');
  return text.slice(0, -2) + '.' + text.slice(-2);
};
const sum = <T>(rows: T[], read: (entry: T) => string) => rows.reduce((total, entry) => total + fixed(read(entry)), BigInt(0));
const activeC = (item: Item) => item.formsC.find((form) => form.active);
const allowedFinance = (role: OrderRole) => role !== 'implementor' && role !== 'support-manager';
const visible = (item: Item, role: OrderRole) => allowedFinance(role) ||
  (item.formAB?.assignments.some(({ implementorId }) => implementorId === role) ?? false);
const canBill = (item: Item) => item.stage === 'approved' || item.stage === 'manual';

function balance(item: Item): OrderBalance {
  const invoiced = sum(item.invoices, ({ amount }) => amount);
  const received = sum(item.payments.filter(({ state }) => state === 'approved'), ({ amount }) => amount);
  return { currency: item.currency, invoiced: decimal(invoiced), received: decimal(received), balance: decimal(invoiced - received) };
}
function actions(item: Item, role: OrderRole): OrderAction[] {
  if (role === 'author' && item.stage === 'returned-sales') return ['repair-sales'];
  if (role === 'author' && item.stage === 'manual') return ['manual-edit'];
  if (role === 'sales-manager' && item.stage === 'sales') return ['submit-ab', 'reject-sales'];
  if (role === 'sales-manager' && item.stage === 'returned-collections') return ['resubmit-collections'];
  if ((role === 'implementor' || role === 'support-manager') && visible(item, role)) {
    if (item.stage === 'implementation') return ['submit-c'];
    if (item.stage === 'collections' && activeC(item)) return ['edit-c', 'remove-c'];
  }
  if (role === 'collections' && item.stage === 'collections') return ['approve-order', 'reject-collections'];
  if (canBill(item)) {
    if (role === 'account') return item.invoices.length ? ['add-invoice', 'record-payment'] : ['add-invoice'];
    if (role === 'collections') return item.payments.some(({ state }) => state === 'pending')
      ? ['approve-payment', 'return-payment', 'change-tenure'] : ['change-tenure'];
  }
  return [];
}

export function createOrdersPreview(source: PreviewSource) {
  let sequence = 1500;
  const data = new Map<number, SalesPicked>();
  const receipts = new Map<string, { signature: string; snapshot: object }>();
  const entries: Item[] = [];
  const token = () => String(++sequence).padEnd(43, '_');
  function row(item: Item, role: OrderRole): OrderRow {
    const { id, kind, reference, number, customer, suite, tool, date, status, currency, fields } = item;
    return { id, kind, reference, number, customer, suite, tool, date, status, currency,
      purchaseAmount: allowedFinance(role) ? fields.amount : '', balance: allowedFinance(role) ? balance(item).balance : '' };
  }
  function snapshot(item: Item, role: OrderRole) {
    const finance = allowedFinance(role);
    const visibleFields = finance ? item.fields : Object.fromEntries(Object.entries(item.fields).filter(([key]) =>
      ['number', 'date', 'suite', 'tool', 'description', 'endCustomer', 'productLicense'].includes(key)));
    return { ...row(item, role), type: 'order-detail', revision: item.revision, orderType: item.orderType, fields: visibleFields,
      lines: finance ? item.lines : [],
      proposal: finance ? item.proposal : null, project: item.project, reviewerIds: item.reviewerIds, reviewerNames: item.reviewerNames,
      formAB: item.formAB && (finance ? item.formAB : { ...item.formAB, schedule: [], fields: { projectName: item.formAB.fields.projectName ?? '' } }),
      formCStatus: item.orderType === 'amc' && item.formAB ? 'AMC exemption' : activeC(item) ? 'Submitted' : item.kind === 'manual' ? 'Manual order' : 'Pending',
      formsC: item.formsC, files: finance ? item.files : item.files.filter((file) => ['masked-po', 'product-features'].includes(file.slot)),
      invoices: finance ? item.invoices : [], payments: finance ? item.payments : [], totals: finance ? balance(item) : null,
      history: finance ? item.history : item.history.filter(({ action }) => /Form/.test(action)), actions: actions(item, role),
      canInspectTasks: !!item.project && canBill(item), canInspectRecords: !!item.project && !!item.formAB };
  }

  function log(item: Item, role: OrderRole, action: string, note = '') {
    item.revision = token();
    item.status = statusText[item.stage];
    const event: OrderHistory = { id: sequence, action, at: when, actor: actor[role], status: item.status, note };
    item.history = [event, ...item.history].slice(0, 40);
  }
  function storeFile(item: Item, slot: OrderFileSlot, file: SalesPicked, replace: boolean) {
    const entry: OrderAsset = { id: ++sequence, slot, name: file.name, mimeType: file.mimeType, active: true };
    data.set(entry.id, file);
    item.files = [entry, ...item.files.map((asset) => replace && asset.slot === slot ? { ...asset, active: false } : asset)];
    return entry.id;
  }
  function seed(id: number, stage: Stage, projectId: number, kind: OrderKind = 'standard') {
    const link = source.projects().find((entry) => entry.id === projectId)!;
    const item: Item = { id, kind, reference: 'PO-' + id, number: id === 910 ? 'RW/2026/114' : 'HC/2026/' + id,
      customer: link.customer, suite: link.suite, tool: link.tool, date: '2026-11-16', currency: 'INR', status: statusText[stage], revision: token(),
      orderType: 'product', fields: { number: id === 910 ? 'RW/2026/114' : 'HC/2026/' + id, date: '2026-11-16',
        suite: link.suite, tool: link.tool, currency: 'INR', amount: '26000.00', productLicense: 'Pilot', paymentTerms: 'As agreed' },
      lines: [], proposal: null, project: link, reviewerIds: { sales: 'sales-manager', collections: 'collections' },
      reviewerNames: { sales: actor['sales-manager'], collections: actor.collections }, formAB: null, formsC: [], files: [],
      invoices: [], payments: [], history: [], stage };
    entries.unshift(item);
    return item;
  }

  const historic = seed(910, 'approved', 44);
  historic.formAB = {
    fields: { projectName: 'Riverside access rollout', paymentTerms: 'As agreed' },
    parties: [{ role: 'end-customer', organization: 'Riverside Works', name: 'Nina Patel', phone: '555-0114', email: 'pilot@example.test' }],
    assignments: [{ product: 'VPN Access', quantity: '10', implementorId: 'implementor', implementor: actor.implementor }],
    schedule: [{ label: 'At kickoff', due: '2026-11-25', amount: '26000.00' }], by: actor['sales-manager'], at: when,
  };
  historic.formsC = [{ id: ++sequence, active: true, by: actor.implementor, at: when, status: 'Submitted',
    fields: { projectName: historic.project!.label, customerContact: 'Nina Patel', implementorEmail: 'pilot@example.test' },
    assignments: historic.formAB.assignments,
    milestones: [{ name: 'Server availability', description: 'Verify pilot access', responsibility: 'Customer', start: '2026-11-17', due: '2026-11-19' }],
  }];
  log(historic, 'collections', 'Approve order');
  seed(911, 'sales', 43);
  seed(912, 'manual', 43, 'manual');

  function options(query: string): OrderOptions {
    const fits = (value: string) => value.toLowerCase().includes(query);
    return { proposals: source.proposals().filter((quote) => fits([quote.reference, quote.title, quote.customer].join(' '))).slice(0, 50),
      projects: source.projects().slice(0, 50), sales, collections, implementors };
  }
  function queueItems(role: OrderRole, query: string) {
    const matches = entries.filter((item) => visible(item, role) && [item.reference, item.number, item.customer, item.status].join(' ').toLowerCase().includes(query));
    return {
      mine: role === 'author' ? matches : matches.filter((item) => role === 'sales-manager' || role === 'collections' || !allowedFinance(role)),
      review: matches.filter((item) => actions(item, role).some((action) => ['submit-ab', 'submit-c', 'approve-order', 'approve-payment'].includes(action))),
      returned: matches.filter((item) => item.stage.startsWith('returned')), approved: matches.filter((item) => item.stage === 'approved'),
      collections: allowedFinance(role) ? matches.filter(canBill).filter((item) => role === 'account' || role === 'collections'
        || Number(balance(item).balance) > 0) : [],
    };
  }
  function exportRows(spec: OrderExportSpec, role: OrderRole) {
    if (role !== 'collections' && role !== 'account') return null;
    if (!orderQueues.includes(spec.queue) || (spec.from && !salesDate(spec.from)) || (spec.to && !salesDate(spec.to))
      || (spec.from && spec.to && spec.from > spec.to)) return null;
    const candidates = spec.id ? entries.filter((item) => item.id === spec.id && visible(item, role))
      : queueItems(role, (spec.query ?? '').trim().toLowerCase())[spec.queue];
    return candidates.filter((item) => (!spec.id || item.id === spec.id) && (!spec.from || item.date >= spec.from) && (!spec.to || item.date <= spec.to))
      .slice(0, 200).map((item) => row(item, role));
  }

  function handle<T>(path: string | undefined, input: Record<string, unknown>, respond: (body: object, status?: number) => T) {
    if (!path?.startsWith('orders/')) return null;
    const role = (input.previewRole ?? 'author') as OrderRole;
    const reject = (status = 400, reason = 'invalid-order') => respond({ kind: 'rejected', reason }, status);
    if (!orderRoles.includes(role)) return reject(403);
    const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
    if (path === 'orders/options') {
      const available = options(query);
      return respond({ type: 'order-options', ...available,
        proposals: role === 'author' ? available.proposals : [],
        projects: role === 'author' ? available.projects : [] });
    }
    if (path === 'orders/list') {
      const queue = input.queue as OrderQueue;
      if (!orderQueues.includes(queue)) return reject();
      const groups = queueItems(role, query);
      const selected = groups[queue].filter(({ id }) => input.before === undefined || id < Number(input.before));
      const items = selected.slice(0, 30).map((entry) => row(entry, role));
      return respond({ type: 'order-list', queue, items, counts: Object.fromEntries(orderQueues.map((key) => [key, groups[key].length])),
        next: selected.length > 30 ? items.at(-1)?.id : null });
    }
    const order = entries.find(({ id }) => id === input.id);
    if (path === 'orders/detail') return order && visible(order, role) ? respond(snapshot(order, role)) : reject(404, 'order-not-found');
    if (path !== 'orders/write') return reject(404, 'order-not-found');
    const operation = input.operation;
    if (operation !== 'create' && !isOrderAction(operation)) return reject();
    if (typeof input.requestKey !== 'string' || !input.requestKey || input.requestKey.length > 128) return reject();
    const key = role + ':' + input.requestKey, signature = JSON.stringify(input);
    const prior = receipts.get(key);
    if (prior) return prior.signature === signature ? respond(prior.snapshot) : reject(409, 'order-conflict');
    if (operation === 'create') {
      if (role !== 'author') return reject(403);
      if (input.id !== undefined || input.revision !== undefined) return reject();
    } else {
      if (!order || !visible(order, role)) return reject(404, 'order-not-found');
      if (input.revision !== order.revision) return reject(409, 'order-conflict');
      if (!actions(order, role).includes(operation)) return reject(403);
    }
    const picked = salesRecord(input.files) ?? {};
    const payload = salesRecord(input.payload);
    if (!payload || Object.entries(picked).some(([kind, value]) => {
      const file = salesRecord(value);
      return !Object.hasOwn(orderFileSlots, kind) || !file || typeof file.name !== 'string' || !validKickoffFilename(file.name)
        || typeof file.uri !== 'string' || !file.uri || typeof file.mimeType !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(file.mimeType);
    })) return reject();
    const uploads = Object.entries(picked) as [OrderFileSlot, SalesPicked][];
    const text = typeof payload.note === 'string' ? payload.note.trim() : '';
    if (text.length > 4096) return reject();
    const finish = (item: Item, note = text) => {
      log(item, role, operation === 'create' ? 'Order submitted' : orderActions[operation], note);
      const next = snapshot(item, role);
      receipts.set(key, { signature, snapshot: JSON.parse(JSON.stringify(next)) as object });
      return respond(next);
    };
    if (operation === 'create' || operation === 'repair-sales' || operation === 'manual-edit') {
      const draft = decodeOrderDraft(payload);
      if (!draft || orderDraftError(draft) || (order && order.kind !== draft.kind)
        || (order && order.orderType !== draft.orderType)) return reject();
      const pool = options('');
      const quote = pool.proposals.find(({ id, kind }) => kind === draft.proposal.kind && id === draft.proposal.id);
      const link = pool.projects.find(({ id }) => id === draft.projectId);
      if (!quote || (draft.projectId !== null && (!link || link.customer !== quote.customer || link.suite !== draft.fields.suite ||
        link.tool !== draft.fields.tool))) return reject(409, 'order-conflict');
      if (orderDraftError(draft, quote)) return reject();
      if (draft.kind === 'standard' && (!sales.some(({ id }) => id === draft.salesId) || !collections.some(({ id }) => id === draft.collectionsId))) return reject();
      if (entries.some(({ id, number }) => id !== order?.id && number.toLowerCase() === draft.fields.number.trim().toLowerCase())) return reject(409, 'order-duplicate');
      const removable = (kind: string) => orderPoSlots.some((slot) => slot === kind);
      if (draft.removeFiles.some((slot) => !removable(slot) || Object.hasOwn(picked, slot)) ||
        uploads.some(([slot]) => !removable(slot)) || (!picked['original-po'] && (!order?.files.some((asset) =>
          asset.active && asset.slot === 'original-po') || draft.removeFiles.includes('original-po')))) return reject();
      if ((order?.files.length ?? 0) + uploads.length > 60) return reject();
      const id = order?.id ?? ++sequence;
      const fields: OrderDraft['fields'] = { ...draft.fields, number: draft.fields.number.trim() };
      const item: Item = order ?? {
        id, kind: draft.kind, reference: 'PO-' + id, number: fields.number, customer: quote.customer, suite: fields.suite, tool: fields.tool,
        date: fields.date, status: '', currency: fields.currency, revision: '', orderType: draft.orderType, fields, lines: draft.lines, proposal: quote,
        project: link ?? null, reviewerIds: { sales: '', collections: '' }, reviewerNames: { sales: '', collections: '' }, formAB: null,
        formsC: [], files: [], invoices: [], payments: [], history: [], stage: 'sales',
      };
      if (item.invoices.length && item.currency !== fields.currency) return reject();
      Object.assign(item, { number: fields.number, date: fields.date, customer: quote.customer, suite: fields.suite, tool: fields.tool,
        fields, lines: draft.lines, currency: fields.currency, proposal: quote, project: link ?? null,
        reviewerIds: { sales: draft.salesId, collections: draft.collectionsId },
        reviewerNames: { sales: sales.find(({ id }) => id === draft.salesId)?.label ?? '', collections: collections.find(({ id }) => id === draft.collectionsId)?.label ?? '' },
        stage: draft.kind === 'manual' ? 'manual' : 'sales' });
      item.files = item.files.map((file) => draft.removeFiles.includes(file.slot) ? { ...file, active: false } : file);
      for (const [slot, file] of uploads) storeFile(item, slot, file, true);
      if (!order) entries.unshift(item);
      return finish(item, [fields.note, fields.varianceReason && 'Proposal variance: ' + fields.varianceReason.trim()].filter(Boolean).join('\n'));
    }
    if (!order) return reject(404, 'order-not-found');
    if (operation === 'add-invoice' ? (uploads.length !== 1 || uploads[0][0] !== 'invoice')
      : operation === 'record-payment' ? (uploads.length > 1 || uploads.some(([slot]) => slot !== 'payment-proof')) : uploads.length > 0) return reject();
    if (order.files.length + uploads.length > 60) return reject();
    switch (operation) {
      case 'reject-sales':
      case 'reject-collections':
        if (!text) return reject();
        order.stage = operation === 'reject-sales' ? 'returned-sales' : 'returned-collections';
        break;
      case 'submit-ab':
      case 'resubmit-collections': {
        const draft = decodeOrderAB(payload);
        if (!draft || orderABError(draft, order.orderType === 'amc') ||
          draft.assignments.some((entry) => !implementors.some(({ id }) => id === entry.implementorId))) return reject();
        const normalize = (assignments: OrderABRecord['assignments']) => assignments.map((entry) => ({
          ...entry, implementor: implementors.find(({ id }) => id === entry.implementorId)!.label,
        }));
        const assignments = normalize(draft.assignments);
        const handoffChanged = order.formAB && JSON.stringify([order.formAB.parties, order.formAB.assignments, order.formAB.fields.projectName])
          !== JSON.stringify([draft.parties, assignments, draft.fields.projectName]);
        if (handoffChanged) order.formsC = order.formsC.map((form) => form.active ? { ...form, active: false, status: 'Superseded' } : form);
        order.formAB = { ...draft, assignments, by: actor[role], at: when };
        order.stage = order.orderType === 'amc' || activeC(order) ? 'collections' : 'implementation';
        return finish(order, draft.fields.note);
      }
      case 'submit-c':
      case 'edit-c': {
        const draft = decodeOrderC(payload);
        if (!draft || orderCError(draft) ||
          draft.assignments.some((entry) => !order.formAB?.assignments.some((allowed) =>
            allowed.implementorId === entry.implementorId && allowed.product === entry.product))) return reject();
        const previous = order.formsC.map((form) => form.active ? { ...form, active: false, status: 'Superseded' } : form);
        order.formsC = [{ ...draft, id: ++sequence, by: actor[role], at: when, active: true, status: 'Submitted' }, ...previous].slice(0, 30);
        order.stage = 'collections';
        return finish(order, draft.fields.note);
      }
      case 'remove-c': {
        const selected = activeC(order);
        if (!selected || selected.id !== payload.versionId || !text) return reject();
        order.formsC = order.formsC.map((form) => form.id === selected.id ? { ...form, active: false, status: 'Archived' } : form);
        order.stage = 'implementation';
        break;
      }
      case 'approve-order':
        if (!order.formAB || (order.orderType !== 'amc' && !activeC(order))) return reject(409, 'order-conflict');
        order.stage = 'approved';
        break;
      case 'change-tenure': {
        const changed = salesRecord(payload.fields);
        if (!changed || !text || Object.entries(changed).some(([key, val]) => !tenureFields.some(([field]) => key === field)
          || typeof val !== 'string' || val.length > 500)) return reject();
        const fields = { ...order.fields, ...changed as Record<string, string> };
        if (!validateDates(fields)) return reject();
        order.fields = fields;
        break;
      }
      case 'add-invoice': {
        const invoice = decodeInvoiceInput(payload);
        if (!invoice || order.invoices.length >= 50 || order.invoices.some(({ number }) => number.toLowerCase() === invoice.number.toLowerCase())
          || sum(order.invoices, ({ amount }) => amount) + fixed(invoice.amount) >= BigInt('1000000000000')) return reject();
        const fileId = storeFile(order, 'invoice', uploads[0][1], false);
        order.invoices.unshift({ ...invoice, id: ++sequence, fileId });
        break;
      }
      case 'record-payment': {
        const payment = decodePaymentInput(payload);
        const invoice = order.invoices.find(({ id }) => id === payment?.invoiceId);
        if (!payment || !invoice || order.payments.length >= 60 || order.payments.some(({ reference, state }) =>
          reference.toLowerCase() === payment.reference.toLowerCase() && state !== 'returned')) return reject();
        const allocated = sum(order.payments.filter(({ invoiceId, state }) => invoiceId === invoice.id && state !== 'returned'), ({ amount }) => amount);
        if (allocated + fixed(payment.amount) > fixed(invoice.amount)) return reject();
        const fileId = uploads.length ? storeFile(order, 'payment-proof', uploads[0][1], false) : null;
        order.payments.unshift({ ...payment, id: ++sequence, state: 'pending', fileId });
        break;
      }
      case 'approve-payment':
      case 'return-payment': {
        const payment = order.payments.find(({ id, state }) => id === payload.paymentId && state === 'pending');
        if (!payment || (operation === 'return-payment' && !text)) return reject();
        payment.state = operation === 'approve-payment' ? 'approved' : 'returned';
        break;
      }
    }
    return finish(order);
  }

  function attachment(id: number, fileId: number, role: OrderRole) {
    const item = entries.find((entry) => entry.id === id);
    return item && visible(item, role) && snapshot(item, role).files.some((asset) => asset.id === fileId) ? data.get(fileId) : undefined;
  }
  function publishable(id: number) {
    return entries.find((item) => item.id === id && item.project && (item.stage === 'approved' || item.stage === 'manual'));
  }
  function publishList(input: Record<string, unknown>) {
    const filtered = entries.filter((entry) => publishable(entry.id) && entry.project?.phase === input.phase && entry.customer === input.customer
      && entry.suite === input.suite && entry.tool === input.tool && (input.before === undefined || entry.id < Number(input.before)));
    const items = filtered.slice(0, 30).map((item) => row(item, 'account'));
    return { kind: 'publish-orders', items, next: filtered.length > 30 ? items.at(-1)?.id : null };
  }
  function publishOrder(id: number) {
    const item = publishable(id);
    if (!item) return null;
    const current = activeC(item);
    const formC: FormC | null = current ? {
      project: current.fields.projectName || item.project!.label, date: current.at.slice(0, 10), status: current.status,
      license: current.fields.license || item.fields.productLicense || '', salesManager: item.reviewerNames.sales,
      implementor: current.fields.customerContact ?? '', implementorPhone: current.fields.implementorPhone ?? '',
      implementorEmail: current.fields.implementorEmail ?? '', endCustomer: current.fields.endCustomer ?? item.customer,
      endCustomerPhone: current.fields.endCustomerPhone ?? '', milestones: current.milestones,
      versionId: current.id, submittedBy: current.by, assignments: current.assignments,
    } : null;
    const detail: PurchaseOrderDetail = {
      item: { ...row(item, 'account'), formStatus: snapshot(item, 'account').formCStatus, paymentTerms: item.fields.paymentTerms ?? '',
        license: item.fields.productLicense ?? '', projectId: item.project!.id },
      formC,
    };
    return { kind: 'publish-order', ...detail };
  }
  function forDocuments(projectId: number) {
    return entries.filter((order) => order.project?.id === projectId && order.formAB).map((order) => ({
      id: order.id, orderId: order.id, reference: order.reference, purchaseOrder: order.reference, suite: order.suite, tool: order.tool,
      function: order.project!.phase, productManager: order.formAB?.assignments[0]?.implementor ?? '',
    }));
  }
  function publishAttachment(id: number, slot: 'masked-po' | 'product-features') {
    const order = slot === 'masked-po' ? entries.find((item) => item.id === id && item.project && (item.formAB || canBill(item))) : publishable(id);
    const file = order?.files.find((file) => file.slot === slot && file.active);
    return file ? data.get(file.id) : undefined;
  }

  return { handle, attachment, exportRows, publishList, publishOrder, publishable, forDocuments, publishAttachment };
}
