import { getDocumentAsync } from 'expo-document-picker';
import { useCallback, useRef, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { selectedFile } from '../../../services/files/file-transfer';
import {
  decodeInvoiceInput, decodeOrderAB, decodeOrderC, decodeOrderDraft, decodePaymentInput, differsFromProposal, formBFields, formCFields,
  milestoneNames, orderABError, orderActions, orderCError, orderDraftError, orderFields, orderFileSlots, orderPoSlots, orderTypes, parties, requiredMilestones,
  tenureFields, validateDates, type OrderAB, type OrderAssignment, type OrderC, type OrderChoice, type OrderDetail, type OrderFileSlot,
  type OrderFormFields, type OrderKind, type OrderLine, type OrderOperation, type OrderOptions, type OrderParty, type OrderPayload, type OrderProposal, type OrderRole,
} from '../../../domain/future/orders-contract';
import { writeOrder, type OrderPickedFiles } from '../../../services/files/file-transfer';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, useTypography } from '../../reusable/Primitives';
import { SalesChoice, salesError, useSalesOperation } from '../sales/SalesControls';
import { createThemedStyles } from '../../../theme/theme';

type EditorProps = { detail?: OrderDetail; operation: OrderOperation; role?: OrderRole; cancel: () => void; onSaved: (detail: OrderDetail) => void };
type SubmitProps = {
  disabled: boolean; message: string; submit: (payload: OrderPayload) => void; error: (message: string) => void;
  files: OrderPickedFiles; pick: (slot: OrderFileSlot) => void; clear: (slot: OrderFileSlot) => void; footer: React.ReactNode;
};
const emptyOptions: OrderOptions = { proposals: [], projects: [], sales: [], collections: [], implementors: [] };
const needOptions = new Set<OrderOperation>(['create', 'repair-sales', 'manual-edit', 'submit-ab', 'resubmit-collections', 'submit-c', 'edit-c']);

export function OrderEditor({ detail, operation, role, cancel, onSaved }: EditorProps) {
  const styles = useStyles();
  const type = useTypography();
  const request = useSalesOperation();
  const [requestKey] = useState(submissionKey);
  const [files, setFiles] = useState<OrderPickedFiles>({});
  const [filter, setFilter] = useState({ draft: '', query: '' });
  const [picking, setPicking] = useState(false);
  const pickerOpen = useRef(false);
  const requiresOptions = needOptions.has(operation);
  const read = useCallback((grant: Grant, signal: AbortSignal) => requiresOptions
    ? authClient?.orderOptions(grant, filter.query, role, signal) ?? Promise.reject(new AuthError('unavailable'))
    : Promise.resolve(emptyOptions), [filter.query, requiresOptions, role]);
  const { result, reload } = useProtectedRead(read);
  const data = result.kind === 'ready' ? result.data : emptyOptions;
  const locked = request.busy || !!request.problem || picking;
  async function pick(slot: OrderFileSlot) {
    if (locked || pickerOpen.current) return;
    pickerOpen.current = true;
    setPicking(true);
    try {
      const selection = await getDocumentAsync({ copyToCacheDirectory: true, base64: false });
      if (selection.canceled) return;
      const asset = selection.assets[0];
      selectedFile(asset);
      setFiles((previous) => ({ ...previous, [slot]: asset }));
      request.setMessage('');
    } catch { request.setMessage('Choose a readable file between 1 byte and 10 MB.'); }
    finally { pickerOpen.current = false; setPicking(false); }
  }

  const props: SubmitProps = {
    disabled: locked, message: request.message, error: request.setMessage, files, pick: (slot) => void pick(slot),
    clear: (slot) => setFiles((old) => { const next = { ...old }; delete next[slot]; return next; }),
    submit: (payload) => {
      if (request.busy || request.problem === 'stale' || pickerOpen.current) return;
      void request.run((grant, signal) => writeOrder(grant, { operation, id: detail?.id, revision: detail?.revision, requestKey, payload },
        files, role, signal), onSaved, true);
    },
    footer: <TextAction label={request.problem === 'stale' ? 'Reload order' : 'Cancel'} disabled={request.busy || picking} onPress={cancel} />,
  };

  return <Phase shift={16}>
    <Text accessibilityRole="header" style={styles.heading}>{operation === 'create' ? 'New purchase order' : orderActions[operation]}</Text>
    {detail ? <Text style={type.caption}>{detail.reference} · {detail.customer}</Text> : null}
    {['create', 'repair-sales', 'manual-edit'].includes(operation) && !locked ? <SearchField label="Find an approved quote"
      placeholder="Proposal reference or customer" testID="order-source-search" value={filter.draft}
      onChange={(draft) => setFilter((old) => ({ ...old, draft }))} onSubmit={() => {
        Keyboard.dismiss();
        setFilter((old) => ({ ...old, query: old.draft.trim() }));
      }} /> : null}
    {result.kind === 'loading' && requiresOptions ? <Text style={type.caption}>Loading order options…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={salesError(result.code)} />
      {result.code !== 'forbidden' ? <TextAction label="Retry options" onPress={reload} /> : null}
    </> : null}
    <>
      {operation === 'create' || operation === 'repair-sales' || operation === 'manual-edit' ? <DraftForm detail={detail} options={data}
        form={props} blocked={request.problem === 'stale'} busy={request.busy || picking} retry={request.problem === 'retry'} />
        : (operation === 'submit-ab' || operation === 'resubmit-collections') && detail ? <FormsAB detail={detail} options={data}
          form={props} blocked={request.problem === 'stale'} busy={request.busy} retry={request.problem === 'retry'} />
        : (operation === 'submit-c' || operation === 'edit-c') && detail ? <FormCEditor detail={detail} options={data}
          form={props} blocked={request.problem === 'stale'} busy={request.busy} retry={request.problem === 'retry'} />
        : detail ? <OtherAction detail={detail} operation={operation} form={props}
          blocked={request.problem === 'stale'} busy={request.busy || picking} retry={request.problem === 'retry'} /> : props.footer}
    </>
  </Phase>;
}

type FormProps = { form: SubmitProps; blocked: boolean; busy: boolean; retry: boolean };

function Confirm({ form, blocked, busy, retry, onPress }: FormProps & { onPress: () => void }) {
  return <>
    {form.message ? <FormMessage message={form.message} /> : null}
    {!blocked ? <Action testID="order-submit" label={retry ? 'Retry same change' : busy ? 'Working…' : 'Confirm'} busy={busy} onPress={onPress} /> : null}
    {form.footer}
  </>;
}

function DraftForm({ detail, options, ...controls }: FormProps & { detail?: OrderDetail; options: OrderOptions }) {
  const styles = useStyles();
  const type = useTypography();
  const { form } = controls;
  const [kind, setKind] = useState<OrderKind>(detail?.kind ?? 'standard');
  const [orderType, setOrderType] = useState(detail?.orderType ?? 'product');
  const [proposal, setProposal] = useState<OrderProposal | undefined>(detail?.proposal ?? undefined);
  const [projectId, setProjectId] = useState(detail?.project?.id ?? null);
  const [reviewers, setReviewers] = useState(detail?.reviewerIds ?? { sales: '', collections: '' });
  const [fields, setFields] = useState<OrderFormFields>(detail?.fields ?? { currency: 'INR' });
  const [lines, setLines] = useState<OrderLine[]>(detail?.lines ?? []);
  const [removed, setRemoved] = useState<OrderFileSlot[]>([]);
  const projects = options.projects.filter((entry) => entry.customer === proposal?.customer);
  const selectProject = (id: string) => {
    const selected = projects.find((project) => String(project.id) === id);
    setProjectId(selected?.id ?? null);
    if (selected) setFields((old) => ({ ...old, suite: selected.suite, tool: selected.tool }));
  };

  function submit() {
    if (!proposal) { form.error('Select an eligible approved proposal.'); return; }
    const removable = removed.filter((slot) => !form.files[slot]);
    if (!form.files['original-po'] && !detail?.files.some((file) => file.active && file.slot === 'original-po' && !removable.includes('original-po'))) {
      form.error('Attach the original purchase order.'); return;
    }
    const draft = decodeOrderDraft({
      kind, orderType, proposal: { id: proposal.id, kind: proposal.kind }, projectId, salesId: reviewers.sales, collectionsId: reviewers.collections,
      fields: trimmed(fields), lines: lines.map(({ product, quantity, rate }) => ({
        product: product.trim(), quantity: quantity.trim(), rate: rate.trim(),
      })), removeFiles: removable,
    });
    const message = draft ? orderDraftError(draft, proposal) : 'Check the purchase order fields.';
    if (!draft || message) { form.error(message); return; }
    form.submit(draft);
  }

  return <>
    {!detail ? <>
      <Choices title="Order entry" id="kind" disabled={form.disabled} selected={kind}
        options={[{ id: 'standard', label: 'Standard PO' }, { id: 'manual', label: 'Manual PO' }]}
        select={(id) => setKind(id as OrderKind)} />
      <Choices title="Order type" id="type" disabled={form.disabled} selected={orderType} options={[...orderTypes]}
        select={(id) => setOrderType(id as typeof orderType)} />
    </> : null}
    <Choices title="Approved proposal or revision" id="proposal" disabled={form.disabled} compact selected={proposal && proposal.kind + '-' + proposal.id}
      selectedLabel={proposal?.reference}
      options={options.proposals.map((item) => ({ id: item.kind + '-' + item.id, label: item.reference + ' · ' + item.customer, caption: item.title }))}
      select={(id) => {
        const quote = options.proposals.find((item) => item.kind + '-' + item.id === id);
        if (!quote) return;
        setProposal(quote);
        if (projectId && !options.projects.some((item) => item.id === projectId && item.customer === quote.customer)) setProjectId(null);
        setFields((old) => ({ ...old, ...(quote.product ?? {}), currency: quote.currency, amount: quote.amount, varianceReason: '',
          productLicense: quote.license || '', endCustomer: quote.customer, term: quote.term }));
      }} />
    {proposal ? <Text style={type.caption}>{proposal.currency} {proposal.amount} · {proposal.term || 'Approved proposal'}</Text> : null}
    <Choices title="Linked project" id="project" disabled={form.disabled} compact selected={projectId ? String(projectId) : 'none'}
      options={[{ id: 'none', label: 'Link later' }, ...projects.map(({ id, label }) => ({ id: String(id), label }))]} select={selectProject} />
    {kind === 'standard' ? <>
      <Choices title="Sales Manager" id="sales" disabled={form.disabled} selected={reviewers.sales} options={options.sales}
        select={(id) => setReviewers((old) => ({ ...old, sales: id }))} />
      <Choices title="Collection Manager" id="collections" disabled={form.disabled} selected={reviewers.collections}
        options={options.collections} select={(id) => setReviewers((old) => ({ ...old, collections: id }))} />
    </> : null}
    <Fields rows={orderFields} values={fields} set={setFields} disabled={form.disabled} />
    {proposal && fields.amount && differsFromProposal(fields, proposal) ? <Phase>
      <Fields rows={[["varianceReason", "Reason for changing approved proposal terms"]]} values={fields} set={setFields} disabled={form.disabled} />
    </Phase> : null}
    <Fold title="Order line items" initial={lines.length > 0}>
      {lines.map((line, index) => <View key={index} style={styles.card}>
        {([['product', 'Product'], ['quantity', 'Quantity'], ['rate', 'Unit rate']] as const).map(([key, label]) => <Field
          key={key} label={label} value={line[key]} maxLength={key === 'product' ? 500 : 13}
          keyboardType={key === 'product' ? 'default' : 'decimal-pad'} editable={!form.disabled}
          testID={'order-line-' + index + '-' + key} onChangeText={(value) => setLines((old) =>
            old.map((row, at) => at === index ? { ...row, [key]: value } : row))} />)}
        <TextAction label="Remove item" disabled={form.disabled} onPress={() => setLines((old) => old.filter((_, at) => at !== index))} />
      </View>)}
      {lines.length < 50 ? <TextAction label="Add order item" disabled={form.disabled}
        onPress={() => setLines((old) => [...old, { product: '', quantity: '1', rate: '' }])} /> : null}
    </Fold>
    <Fold title="Tenure, warranty and AMC"><Fields rows={tenureFields} values={fields} set={setFields} disabled={form.disabled} /></Fold>
    <Fold title="Supporting files">
      {orderPoSlots.filter((slot) => slot !== 'original-po').map((slot) => <OrderFileInput key={slot} slot={slot} form={form}
        retained={detail?.files.find((file) => file.active && file.slot === slot)?.name} removed={removed.includes(slot)} toggle={() => setRemoved((old) =>
          old.includes(slot) ? old.filter((value) => value !== slot) : [...old, slot])} />)}
    </Fold>
    <Text accessibilityRole="header" style={styles.section}>Purchase order document</Text>
    <OrderFileInput slot="original-po" form={form} retained={detail?.files.find((file) => file.active && file.slot === 'original-po')?.name} />
    <Confirm {...controls} onPress={submit} />
  </>;
}

function FormsAB({ detail, options, ...controls }: FormProps & { detail: OrderDetail; options: OrderOptions }) {
  const { form } = controls;
  const styles = useStyles();
  const seed: OrderAB | null = detail.formAB;
  const [fields, setFields] = useState<OrderFormFields>(seed?.fields ?? { projectName: detail.project?.label ?? '', paymentTerms: detail.fields.paymentTerms ?? '' });
  const [contacts, setContacts] = useState<OrderParty[]>(() => parties.map(([role]) => seed?.parties.find((party) => party.role === role)
    ?? ({ role, organization: role === 'customer' || role === 'end-customer' ? detail.customer : '', name: '', phone: '', email: '' })));
  const [assignments, setAssignments] = useState<OrderAssignment[]>(seed?.assignments ?? []);
  const [schedule, setSchedule] = useState<OrderAB['schedule']>(seed?.schedule ?? []);

  function submit() {
    const payload = decodeOrderAB({ fields: trimmed(fields), parties: contacts.filter((party) => party.name.trim() || party.organization.trim())
      .map((party) => ({ ...party, organization: party.organization.trim(), name: party.name.trim(), email: party.email.trim(), phone: party.phone.trim() })),
      assignments, schedule });
    const issue = payload ? orderABError(payload, detail.orderType === 'amc') : 'Check the product assignments and payment schedule.';
    if (!payload || issue) { form.error(issue); return; }
    form.submit(payload);
  }
  return <>
    <Text accessibilityRole="header" style={styles.section}>Form A · Parties and contacts</Text>
    {contacts.map((party, index) => <Fold key={party.role} title={parties.find(([id]) => id === party.role)![1]} initial={party.role === 'end-customer'}>
      {([['organization', 'Organization'], ['name', 'Contact name'], ['phone', 'Phone'], ['email', 'Email']] as const)
        .map(([key, label]) => <Field key={key} label={label} value={party[key]} maxLength={500} editable={!form.disabled}
          testID={'order-party-' + party.role + '-' + key} onChangeText={(value) => setContacts((old) => old.map((entry, at) =>
            at === index ? { ...entry, [key]: value } : entry))} keyboardType={key === 'email' ? 'email-address' : key === 'phone' ? 'phone-pad' : 'default'} />)}
    </Fold>)}
    <Text accessibilityRole="header" style={styles.section}>Form B · Implementation and payment</Text>
    <Fields rows={formBFields} values={fields} set={setFields} disabled={form.disabled} />
    <Assignments rows={assignments} set={setAssignments} roster={options.implementors} disabled={form.disabled} />
    <Fold title="Payment schedule">
      {schedule.map((entry, index) => <View key={index} style={styles.card}>
        {([['label', 'Payment milestone'], ['due', 'Due date'], ['amount', 'Amount']] as const).map(([key, label]) => <Field key={key}
          label={label} value={entry[key]} editable={!form.disabled} placeholder={key === 'due' ? 'YYYY-MM-DD' : undefined}
          keyboardType={key === 'amount' ? 'decimal-pad' : 'default'} maxLength={key === 'due' ? 10 : 500}
          testID={'order-payment-schedule-' + index + '-' + key} onChangeText={(value) => setSchedule((old) => old.map((row, at) =>
            at === index ? { ...row, [key]: value } : row))} />)}
        <TextAction label="Remove installment" disabled={form.disabled} onPress={() => setSchedule((old) => old.filter((_, at) => at !== index))} />
      </View>)}
      {schedule.length < 30 ? <TextAction label="Add installment" disabled={form.disabled}
        onPress={() => setSchedule((old) => [...old, { label: '', due: '', amount: '' }])} /> : null}
    </Fold>
    <Confirm {...controls} onPress={submit} />
  </>;
}

function FormCEditor({ detail, options, ...controls }: FormProps & { detail: OrderDetail; options: OrderOptions }) {
  const { form } = controls;
  const styles = useStyles();
  const type = useTypography();
  const original = detail.formsC.find((entry) => entry.active);
  const [fields, setFields] = useState<OrderFormFields>(original?.fields ?? { projectName: detail.formAB?.fields.projectName ?? detail.project?.label ?? '',
    endCustomer: detail.customer, license: detail.fields.productLicense ?? '' });
  const [assignments, setAssignments] = useState<OrderAssignment[]>(original?.assignments ?? detail.formAB?.assignments ?? []);
  const [milestones, setMilestones] = useState<OrderC['milestones']>(original?.milestones ?? []);

  function submit() {
    const payload = decodeOrderC({ fields: trimmed(fields), assignments, milestones });
    const issue = payload ? orderCError(payload) : 'Check your milestone dates and assigned products.';
    if (!payload || issue) { form.error(issue); return; }
    form.submit(payload);
  }
  return <>
    <Fold title="Form C contacts" initial><Fields rows={formCFields} values={fields} set={setFields} disabled={form.disabled} /></Fold>
    <Assignments rows={assignments} set={setAssignments} roster={options.implementors} disabled={form.disabled} />
    <Text accessibilityRole="header" style={styles.section}>Implementation milestones</Text>
    <Text style={type.caption}>Complete all seven implementation milestones. Payment terms are optional.</Text>
    <View style={styles.wrap}>
      {milestoneNames.filter((name) => !milestones.some((entry) => entry.name === name)).map((name) => <SalesChoice
        key={name} label={(requiredMilestones.includes(name as typeof requiredMilestones[number]) ? 'Add ' : 'Optional · ') + name} disabled={form.disabled} testID={'order-milestone-' + name}
        onPress={() => setMilestones((old) => [...old, { name, description: '', responsibility: '', start: '', due: '' }])} />)}
    </View>
    {milestones.map((entry, index) => <Fold key={entry.name} title={entry.name} initial>
      {([['description', 'Description'], ['responsibility', 'Responsibility'], ['start', 'Start date'], ['due', 'Due date']] as const)
        .map(([key, label]) => <Field key={key} label={label} value={entry[key]} maxLength={key === 'start' || key === 'due' ? 10 : 500}
          placeholder={key === 'start' || key === 'due' ? 'YYYY-MM-DD' : undefined} editable={!form.disabled}
          testID={'order-milestone-' + index + '-' + key} onChangeText={(value) => setMilestones((old) =>
            old.map((record, at) => at === index ? { ...record, [key]: value } : record))} />)}
      <TextAction label="Remove milestone" disabled={form.disabled}
        onPress={() => setMilestones((old) => old.filter((_, at) => at !== index))} />
    </Fold>)}
    <Confirm {...controls} onPress={submit} />
  </>;
}

const invoiceFields = [['number', 'Invoice number'], ['date', 'Invoice date'], ['due', 'Due date'], ['amount', 'Amount'], ['note', 'Note (optional)']] as const;
const paymentFields = [['date', 'Payment date'], ['amount', 'Amount'], ['method', 'Payment method'],
  ['reference', 'Payment reference'], ['note', 'Note (optional)']] as const;
function OtherAction({ detail, operation, ...controls }: FormProps & { detail: OrderDetail; operation: OrderOperation }) {
  const { form } = controls;
  const [fields, setFields] = useState<OrderFormFields>(operation === 'change-tenure'
    ? Object.fromEntries(tenureFields.map(([key]) => [key, detail.fields[key] ?? ''])) : {});
  const [selected, setSelected] = useState('');
  const needsNote = ['reject-sales', 'reject-collections', 'remove-c', 'return-payment', 'change-tenure'].includes(operation);
  const invoice = operation === 'add-invoice';
  const payment = operation === 'record-payment';
  const reviewPayment = operation === 'approve-payment' || operation === 'return-payment';
  function submit() {
    const values = trimmed(fields);
    const base = { note: values.note ?? '' };
    let payload: OrderPayload | null = base;
    if (needsNote && !base.note) { form.error('Enter the reason for this change.'); return; }
    if (invoice) {
      if (!form.files.invoice) { form.error('Attach the invoice document.'); return; }
      payload = decodeInvoiceInput({ ...values, ...base });
    }
    if (payment) payload = decodePaymentInput({ ...values, ...base, invoiceId: Number(selected) });
    if (reviewPayment) payload = selected ? { ...base, paymentId: Number(selected) } : null;
    if (operation === 'remove-c') payload = { ...base, versionId: detail.formsC.find((entry) => entry.active)?.id };
    if (operation === 'change-tenure') {
      const { note, ...dates } = values;
      payload = validateDates(dates) ? { fields: dates, note } : null;
    }
    if (!payload) { form.error('Check the required fields and date or amount values.'); return; }
    form.submit(payload);
  }

  return <>
    {payment ? <Choices title="Invoice" id="invoice" disabled={form.disabled} selected={selected}
      options={detail.invoices.map((row) => ({ id: String(row.id), label: row.number, caption: detail.currency + ' ' + row.amount }))} select={setSelected} /> : null}
    {reviewPayment ? <Choices title="Pending payment" id="payment" disabled={form.disabled} selected={selected}
      options={detail.payments.filter((row) => row.state === 'pending').map((row) => ({ id: String(row.id), label: row.reference,
        caption: detail.currency + ' ' + row.amount }))} select={setSelected} /> : null}
    <Fields rows={invoice ? invoiceFields : payment ? paymentFields : operation === 'change-tenure' ? [...tenureFields, ['note', 'Reason']]
      : [['note', needsNote ? 'Reason' : 'Note (optional)']]} values={fields} set={setFields} disabled={form.disabled} />
    {invoice || payment ? <OrderFileInput slot={invoice ? 'invoice' : 'payment-proof'} form={form} /> : null}
    <Confirm {...controls} onPress={submit} />
  </>;
}

function Assignments({ rows, set, roster, disabled }: {
  rows: OrderAssignment[]; set: React.Dispatch<React.SetStateAction<OrderAssignment[]>>; roster: OrderChoice[]; disabled: boolean;
}) {
  const styles = useStyles();
  return <Fold title="Product assignments" initial={rows.length > 0}>
    {rows.map((row, index) => <View key={index} style={styles.card}>
      {(['product', 'quantity'] as const).map((key) => <Field key={key} label={key === 'product' ? 'Product' : 'Quantity'}
        value={row[key]} editable={!disabled} maxLength={key === 'quantity' ? 13 : 500} keyboardType={key === 'quantity' ? 'decimal-pad' : 'default'}
        testID={'order-assignment-' + index + '-' + key} onChangeText={(value) => set((old) =>
          old.map((entry, at) => at === index ? { ...entry, [key]: value } : entry))} />)}
      <Choices title="Implementor" id={'implementor-' + index} disabled={disabled} selected={row.implementorId} options={roster} select={(id) =>
        set((old) => old.map((entry, at) => at === index ? { ...entry, implementorId: id,
          implementor: roster.find((member) => member.id === id)?.label ?? '' } : entry))} />
      <TextAction label="Remove assignment" disabled={disabled} onPress={() => set((old) => old.filter((_, at) => at !== index))} />
    </View>)}
    {rows.length < 50 ? <TextAction label="Add product assignment" testID="order-add-assignment" disabled={disabled} onPress={() => set((old) =>
      [...old, { product: '', quantity: '1', implementorId: '', implementor: '' }])} /> : null}
  </Fold>;
}

export const trimmed = (values: OrderFormFields) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]));
export function Fields({ rows, values, set, disabled }: {
  rows: readonly (readonly [string, string])[]; values: OrderFormFields;
  set: React.Dispatch<React.SetStateAction<OrderFormFields>>; disabled: boolean;
}) {
  return <>{rows.map(([key, label]) => {
    const date = /(?:date|start|end|due)$/i.test(key) && key !== 'endCustomer';
    return <Field key={key} label={label} value={values[key] ?? ''} editable={!disabled} testID={'order-field-' + key}
      maxLength={date ? 10 : key === 'note' || key === 'description' ? 4096 : 500}
      placeholder={date ? 'YYYY-MM-DD' : undefined}
      keyboardType={/email/i.test(key) ? 'email-address' : key === 'amount' ? 'decimal-pad' : 'default'}
      multiline={['note', 'description', 'implementation'].includes(key)}
      onChangeText={(value) => set((previous) => ({ ...previous, [key]: key === 'currency' ? value.toUpperCase() : value }))} />;
  })}</>;
}

function Choices({ title, id, options, selected, selectedLabel, select, disabled, compact }: {
  title: string; id: string; options: (OrderChoice & { caption?: string })[]; selected?: string; selectedLabel?: string;
  select: (id: string) => void; disabled: boolean; compact?: boolean;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [expanded, setExpanded] = useState(false);
  const current = options.find(({ id }) => selected === id);
  const collapsed = compact && (options.length > 6 || !!current && options.length > 1) && !expanded;
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={type.caption}>{title}</Text>
    {collapsed ? <>
      <Text style={type.body}>{current?.label ?? selectedLabel ?? 'Choose an option'}</Text>
      <TextAction label="Show options" accessibilityLabel={'Show ' + title.toLowerCase() + ' options'} disabled={disabled} onPress={() => setExpanded(true)} />
    </> : <View style={styles.wrap}>
      {options.length ? options.map((option) => <SalesChoice key={option.id} label={option.label} caption={option.caption}
        selected={option.id === selected} disabled={disabled} testID={'order-choice-' + id + '-' + option.id}
        onPress={() => { select(option.id); setExpanded(false); }} />) : <Text style={type.caption}>{selectedLabel ?? 'No matching options.'}</Text>}
    </View>}
  </View>;
}

export function Fold({ title, initial = false, children }: React.PropsWithChildren<{ title: string; initial?: boolean }>) {
  const [open, setOpen] = useState(initial);
  const styles = useStyles();
  return <View style={styles.card}>
    <TextAction label={title} accessibilityLabel={(open ? 'Hide ' : 'Show ') + title.toLowerCase()}
      onPress={() => setOpen((value) => !value)} />
    {open ? <Phase>{children}</Phase> : null}
  </View>;
}

function OrderFileInput({ slot, form, retained, removed, toggle }: {
  slot: OrderFileSlot; form: SubmitProps; retained?: string; removed?: boolean; toggle?: () => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const file = form.files[slot]?.name;
  const name = file ?? (!removed ? retained : '');
  return <View style={styles.card}>
    <Text style={type.body}>{orderFileSlots[slot]}</Text>
    {name ? <Text style={type.caption}>{name}</Text> : null}
    <View style={styles.wrap}>
      <TextAction label={name ? 'Replace file' : 'Choose file'} accessibilityLabel={(name ? 'Replace ' : 'Choose ') + orderFileSlots[slot]}
        disabled={form.disabled} testID={'order-file-' + slot} onPress={() => form.pick(slot)} />
      {file ? <TextAction label="Clear selection" disabled={form.disabled} onPress={() => form.clear(slot)} />
        : retained && toggle ? <TextAction label={removed ? 'Keep existing file' : 'Remove file'} disabled={form.disabled} onPress={toggle} /> : null}
    </View>
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  heading: { color: color.text, fontSize: 24, lineHeight: 31, fontWeight: '700' },
  section: { color: color.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  group: { gap: 7 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'flex-start' },
  card: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 16, padding: 10, gap: 7 },
}));
