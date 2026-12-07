import { getDocumentAsync, type DocumentPickerAsset } from 'expo-document-picker';
import { useCallback, useRef, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { selectedFile } from '../../../services/files/file-transfer';
import { useProtectedRead } from '../../../state/useProtectedRead';
import {
  isManual, isQuote, licenseModes, quotePriceFields, registrationCategories, requiredFile, saleQuoteTypes, salesFiles,
  uploadSlots, validateSalesInputs, validSalesFilename, visibleSalesFields, yesNo, type SalesDetail, type SalesDirector,
  type SalesDraft, type SalesFileSlot, type SalesInputs, type SalesKey, type SalesKind, type SalesLine, type SalesRole, type SalesTotals,
} from '../../../domain/future/sales-contract';
import { submitSales, type SalesUploads } from '../../../services/files/file-transfer';
import { Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, useTypography } from '../../reusable/Primitives';
import { SalesChoice, salesError, SalesTotalsCard, useSalesOperation } from './SalesControls';
import { createThemedStyles } from '../../../theme/theme';

export type SalesFormMode = { kind: SalesKind; operation: SalesDraft['operation']; record?: SalesDetail };
const blankLine: SalesLine = { description: '', quantity: '1', rate: '', section: 'primary' };
const blankDirector: SalesDirector = { name: '', designation: '', identification: '', email: '' };
const dateKeys = ['commenced', 'startDate', 'endDate', 'poDate', 'validFrom', 'validTo'];

function initialInputs({ kind, operation, record }: SalesFormMode): SalesInputs {
  const source = operation !== 'create' ? record?.inputs : undefined;
  return source ? { ...source } : {
    fields: kind === 'registration' ? { category: 'customer' } : kind === 'license' ? { licenseMode: 'generated' } : {},
    choices: {}, lines: [], directors: [],
  };
}

export function SalesForm({ mode, role, cancel, onSaved }: {
  mode: SalesFormMode; role?: SalesRole; cancel: () => void; onSaved: (data: SalesDetail) => void;
}) {
  const { kind, operation, record } = mode;
  const styles = useStyles();
  const type = useTypography();
  const [form, setForm] = useState(() => initialInputs(mode));
  const [filters, setFilters] = useState({ search: '', query: '' });
  const [source, setSource] = useState<SalesKey | undefined>(() => operation === 'revise' || (kind === 'license' && operation === 'create')
    ? record && { kind: record.kind, id: record.id } : undefined);
  const [quote, setQuote] = useState<{ binding: string; totals: SalesTotals }>();
  const [files, setFiles] = useState<SalesUploads>({});
  const [removed, setRemoved] = useState<SalesFileSlot[]>([]);
  const [picking, setPicking] = useState<SalesFileSlot>();
  const pickerOpen = useRef(false);
  const [requestKey] = useState(submissionKey);
  const request = useSalesOperation();
  const locked = request.busy || !!request.problem || !!picking;
  const quick = kind === 'registration' && form.fields.category === 'quick';
  const combined = form.fields.quoteType === 'combined';
  const generateLicense = kind === 'license' && form.fields.licenseMode === 'generated';
  const isLicenseCreation = kind === 'license' && operation === 'create';
  const kindFields = visibleSalesFields(kind, form.fields);
  const priceFields = isQuote(kind) ? quotePriceFields.filter(([key]) => isManual(kind) ? key.startsWith('manual')
    : !key.startsWith('manual') && (!key.startsWith('secondary') || combined)) : [];
  const slots = uploadSlots(kind, form.fields);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.salesOptions(grant, kind, filters.query, role, signal) : Promise.reject(new AuthError('unavailable')), [kind, filters.query, role]);
  const { result, reload } = useProtectedRead(read);
  const options = result.kind === 'ready' ? result.data : null;
  const { fields } = form;
  const retained = operation === 'repair' ? record?.files.filter((asset) => asset.active) ?? [] : [];
  const selection = options?.sources.find((choice) => choice.kind === source?.kind && choice.id === source?.id);
  const draftInputs: SalesInputs = {
    fields: Object.fromEntries(Object.entries(fields).filter(([key]) =>
      kindFields.some(([allowed]) => allowed === key) || priceFields.some(([allowed]) => allowed === key)
      || (kind === 'registration' && (quick ? key === 'category' : ['category', 'msmed', 'gemPortal'].includes(key)))
      || (isQuote(kind) && key === 'quoteType') || (kind === 'license' && ['licenseMode', 'paymentReceived'].includes(key)))
      .map(([key, value]) => [key, value.trim()])),
    choices: quick ? {} : form.choices,
    lines: quick || (kind === 'license' && !generateLicense) ? [] : form.lines.filter((line) => combined || line.section === 'primary')
      .map((line) => ({ ...line, description: line.description.trim(), rate: line.rate.trim(), quantity: line.quantity.trim() })),
    directors: kind === 'registration' && !quick
      ? form.directors.map((director) => ({ name: director.name.trim(), email: director.email.trim(),
        designation: director.designation.trim(), identification: director.identification.trim() })) : [],
  };
  const binding = JSON.stringify(draftInputs);
  const confirmed = quote?.binding === binding ? quote.totals : undefined;
  const update = (key: string, value: string) => setForm((old) => ({ ...old, fields: { ...old.fields, [key]: value } }));
  const choose = (key: string, value: string) => setForm((old) => ({ ...old, choices: { ...old.choices, [key]: value } }));
  function validation(checkedFiles: boolean) {
    if (!options) return 'Wait for the eligible options to load.';
    const inputError = validateSalesInputs(kind, draftInputs);
    if (inputError) return inputError;
    if (!quick && options.groups.some(({ key, required }) => required && !draftInputs.choices[key])) {
      return 'Select the required customer and approvers.';
    }
    if (isLicenseCreation && !source) return 'Select an eligible approved proposal.';
    if (checkedFiles) {
      const required = requiredFile(kind, fields);
      const canRetain = kind !== 'license' || record?.inputs.fields.licenseMode === 'upload';
      if (required && !files[required] && (!canRetain || !retained.some((asset) => asset.slot === required && !removed.includes(required)))) {
        return 'Attach the required document.';
      }
      if (isQuote(kind) && !confirmed) return 'Confirm the quote totals before submitting.';
    }
    return '';
  }

  function price() {
    if (locked || !authClient) return;
    const error = validation(false);
    if (error) { request.setMessage(error); return; }
    void request.run((grant, signal) => authClient!.salesPrice(grant, kind, draftInputs, role, signal),
      (totals) => setQuote({ binding, totals }));
  }

  async function pick(slot: SalesFileSlot) {
    if (locked || pickerOpen.current) return;
    pickerOpen.current = true;
    setPicking(slot);
    try {
      const result = await getDocumentAsync({ copyToCacheDirectory: true, base64: false, type: slot === 'proposal' ? 'application/pdf' : '*/*' });
      if (result.canceled) return;
      const file = result.assets[0];
      if (!validSalesFilename(slot, file.name)) {
        request.setMessage(slot === 'proposal' ? 'Choose a proposal PDF.' : 'Choose a file with a valid filename.');
        return;
      }
      selectedFile(file);
      setFiles((old) => ({ ...old, [slot]: file }));
      setRemoved((old) => old.filter((value) => value !== slot));
      request.setMessage('');
    } catch { request.setMessage('Choose a readable file between 1 byte and 10 MB.'); }
    finally {
      pickerOpen.current = false;
      setPicking(undefined);
    }
  }

  function toggleRemoval(slot: SalesFileSlot, hasRetained: boolean) {
    setFiles((old) => {
      const next = { ...old };
      delete next[slot];
      return next;
    });
    if (hasRetained && !files[slot]) {
      setRemoved((old) => old.includes(slot) ? old.filter((value) => value !== slot) : [...old, slot]);
    }
  }

  function submit() {
    if (request.busy || request.problem === 'stale' || pickerOpen.current) return;
    const error = validation(true);
    if (error) { request.setMessage(error); return; }
    const uploads = Object.fromEntries(Object.entries(files).filter(([slot]) => slots.includes(slot as SalesFileSlot)));
    const draft: SalesDraft = {
      ...draftInputs, kind, operation, source,
      target: operation === 'repair' && record ? { kind: record.kind, id: record.id } : undefined,
      revision: operation === 'create' ? undefined : record?.revision,
      pricingToken: confirmed?.pricingToken, removeFiles: removed.filter((slot) => !uploads[slot]), requestKey,
    };
    void request.run((grant, signal) => submitSales(grant, draft, uploads, role, signal), onSaved, true, (code) => {
      if (code === 'sales-price-expired') setQuote(undefined);
    });
  }

  const title = operation === 'repair' ? 'Edit and resend' : operation === 'revise' ? 'New formal revision'
    : kind === 'registration' ? 'New registration' : kind === 'license' ? 'New license' : 'New proposal';
  const fieldsChoice = (key: string, label: string, choices: readonly { id: string; label: string }[]) =>
    <ChoiceSet label={label} choices={choices} selected={fields[key]} onSelect={(value) => update(key, value)} disabled={locked} id={key} />;
  const editableFields = (kind === 'registration' && fields.msmed !== 'yes')
    ? kindFields.filter(([key]) => key !== 'msmedType') : kindFields;
  return <Phase shift={16}>
    <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
    {record ? <Text style={type.caption}>{record.reference} · {record.customer}</Text> : null}
    {kind === 'registration' && (operation !== 'repair' || !record?.inputs.fields.category) ? fieldsChoice('category', 'Registration category',
      operation === 'repair' ? registrationCategories.filter(({ id }) => id !== 'quick') : registrationCategories) : null}
    {isQuote(kind) ? fieldsChoice('quoteType', 'Quote type', saleQuoteTypes) : null}
    {kind === 'license' ? <>
      {fieldsChoice('licenseMode', 'License document', licenseModes)}
      {fieldsChoice('paymentReceived', 'Payment received', yesNo)}
    </> : null}
    {!quick && !locked && (isQuote(kind) || isLicenseCreation) && operation !== 'revise' ? <SearchField
      label={isLicenseCreation ? 'Find an approved proposal' : 'Find a customer'} placeholder={isLicenseCreation ? 'Proposal reference or customer' : 'Customer name'}
      value={filters.search} onChange={(search) => setFilters((current) => ({ ...current, search }))} onSubmit={() => {
        Keyboard.dismiss();
        setFilters((current) => ({ ...current, query: current.search.trim() }));
      }} testID="sales-options-search" /> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading eligible options…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={salesError(result.code)} />
      {result.code !== 'forbidden' ? <TextAction label="Retry options" onPress={reload} /> : null}
    </> : null}
    {!quick && options ? <>
      {isLicenseCreation ? <ChoiceSet label="Approved proposal" id="source" selected={source ? source.kind + '-' + source.id : undefined}
        selectedLabel={selection ? selection.reference + ' · ' + selection.customer : record?.reference} choices={options.sources.map((item) => ({
          id: item.kind + '-' + item.id, label: item.reference + ' · ' + item.title, caption: item.customer,
        }))} disabled={locked}
        onSelect={(key) => {
          const selected = options.sources.find((item) => item.kind + '-' + item.id === key);
          if (selected) setSource({ kind: selected.kind, id: selected.id });
        }} /> : null}
      {options.groups.filter((group) => operation !== 'revise' || group.key !== 'customer').map((group) => <ChoiceSet
        key={group.key} label={group.label} id={group.key} choices={group.options} selected={form.choices[group.key]} disabled={locked}
        selectedLabel={record?.inputs.choices[group.key] === form.choices[group.key] ? record?.choiceLabels[group.key] : undefined}
        onSelect={(value) => choose(group.key, value)} />)}
    </> : null}
    {editableFields.map(([key, label]) => <Field key={key} label={label} value={fields[key] ?? ''}
      onChangeText={(value) => update(key, value)} editable={!locked} testID={'sales-field-' + key}
      placeholder={dateKeys.includes(key) ? 'YYYY-MM-DD' : undefined}
      keyboardType={/email/i.test(key) ? 'email-address' : key.startsWith('turnover') ? 'decimal-pad' : 'default'}
      maxLength={dateKeys.includes(key) ? 10 : key === 'description' ? 4096 : 500}
      multiline={['address', 'clientAddress', 'supplierAddress', 'description', 'notes'].includes(key)} />)}
    {kind === 'registration' && !quick ? <Phase>
      {fieldsChoice('msmed', 'MSMED registered', yesNo)}
      {fieldsChoice('gemPortal', 'Registered on GeM', yesNo)}
      <Text accessibilityRole="header" style={styles.heading}>Directors</Text>
      {form.directors.map((director, index) => <View key={index} style={styles.section}>
        {([['name', 'Director name'], ['designation', 'Designation'], ['identification', 'Director ID'], ['email', 'Director email']] as const)
          .map(([key, label]) => <Field key={key} label={label} value={director[key]} maxLength={500} editable={!locked}
            keyboardType={key === 'email' ? 'email-address' : 'default'} testID={'sales-director-' + index + '-' + key}
            onChangeText={(value) => setForm((old) => ({ ...old, directors: old.directors.map((person, at) => at === index ? { ...person, [key]: value } : person) }))} />)}
        <TextAction label="Remove director" disabled={locked} onPress={() => setForm((old) => ({
          ...old, directors: old.directors.filter((_, at) => at !== index),
        }))} />
      </View>)}
      {form.directors.length < 20 ? <TextAction label="Add director" testID="sales-add-director" disabled={locked} onPress={() => setForm((old) => ({
        ...old, directors: [...old.directors, blankDirector],
      }))} /> : null}
    </Phase> : null}
    {isQuote(kind) || generateLicense ? <Phase>
      <Text accessibilityRole="header" style={styles.heading}>{generateLicense ? 'Licensed products' : 'Line items'}</Text>
      {form.lines.map((line, index) => <View key={index} style={styles.section}>
        <Text style={type.eyebrow}>{combined ? (line.section === 'secondary' ? 'Perpetual' : 'Subscription') : 'Item ' + (index + 1)}</Text>
        {([['description', 'Description'], ['quantity', 'Quantity'], ['rate', 'Unit rate']] as const)
          .filter(([key]) => kind !== 'license' || key !== 'rate').map(([key, label]) => <Field key={key} label={label}
            value={line[key]} onChangeText={(value) => setForm((old) => ({
              ...old, lines: old.lines.map((entry, at) => at === index ? { ...entry, [key]: value } : entry),
            }))}
            maxLength={key === 'description' ? 500 : 13} keyboardType={key === 'description' ? 'default' : 'decimal-pad'}
            editable={!locked} testID={'sales-line-' + index + '-' + key} />)}
        <TextAction label="Remove item" disabled={locked} onPress={() => setForm((old) => ({ ...old, lines: old.lines.filter((_, at) => at !== index) }))} />
      </View>)}
      {form.lines.length < 50 ? <View style={styles.wrap}>
        <TextAction label={combined ? 'Add subscription item' : 'Add item'} disabled={locked} testID="sales-add-line"
          onPress={() => setForm((old) => ({ ...old, lines: [...old.lines, blankLine] }))} />
        {combined ? <TextAction label="Add perpetual item" disabled={locked} testID="sales-add-secondary"
          onPress={() => setForm((old) => ({ ...old, lines: [...old.lines, { ...blankLine, section: 'secondary' }] }))} /> : null}
      </View> : null}
    </Phase> : null}
    {priceFields.map(([key, label]) => <Field key={key} label={label} value={fields[key] ?? ''} onChangeText={(value) => update(key, value)}
      keyboardType="decimal-pad" editable={!locked} maxLength={13} testID={'sales-field-' + key} />)}
    {isQuote(kind) ? <>
      {confirmed ? <SalesTotalsCard totals={confirmed} /> : null}
      <Action label={confirmed ? 'Refresh quote totals' : 'Confirm quote totals'} secondary busy={locked}
        onPress={price} testID="sales-price" />
    </> : null}
    {slots.length ? <Phase>
      <Text accessibilityRole="header" style={styles.heading}>Documents</Text>
      {slots.map((slot) => <FileRow key={slot} slot={slot} file={files[slot]} retained={retained.find((asset) => asset.slot === slot)?.name}
        removed={removed.includes(slot)} disabled={locked} choose={() => void pick(slot)}
        remove={(hasRetained) => toggleRemoval(slot, hasRetained)} />)}
    </Phase> : null}
    {request.message ? <FormMessage message={request.message} /> : null}
    {request.problem === 'stale' ? <Action label="Reload record" onPress={cancel} icon="refresh" secondary /> : <Action
      label={request.problem === 'retry' ? 'Retry same submission' : request.busy ? 'Working…' : operation === 'repair' ? 'Resend' : 'Submit'}
      busy={request.busy || !!picking || !options} onPress={submit} testID="sales-submit" />}
    <TextAction label="Cancel" disabled={request.busy || !!picking} onPress={cancel} />
  </Phase>;
}

function ChoiceSet({ label, choices, id, selected, selectedLabel, disabled, onSelect }: {
  label: string; choices: readonly { id: string; label: string; caption?: string }[]; id: string; selected?: string;
  selectedLabel?: string; disabled: boolean; onSelect: (id: string) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [expanded, setExpanded] = useState(false);
  const chosen = choices.find((entry) => entry.id === selected);
  const collapsed = (choices.length > 6 || !!chosen && id === 'source') && !expanded;
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={type.caption}>{label}</Text>
    {collapsed ? <>
      <Text style={type.body}>{chosen?.label ?? selectedLabel ?? (selected ? 'Selection retained' : 'Choose an option')}</Text>
      <TextAction label={chosen || selected ? 'Change selection' : 'Show options'} disabled={disabled}
        onPress={() => setExpanded(true)} />
    </> : <View style={styles.wrap}>
      {choices.length ? choices.map((entry) => <SalesChoice key={entry.id} label={entry.label} caption={entry.caption}
        selected={selected === entry.id} disabled={disabled} testID={'sales-choice-' + id + '-' + entry.id} onPress={() => {
          onSelect(entry.id);
          setExpanded(false);
        }} />) : <Text style={type.caption}>{selectedLabel ?? (selected ? 'Selection retained' : 'No eligible options match.')}</Text>}
    </View>}
  </View>;
}

function FileRow({ slot, file, retained, removed, disabled, choose, remove }: {
  slot: SalesFileSlot; file?: DocumentPickerAsset; retained?: string; removed: boolean; disabled: boolean;
  choose: () => void; remove: (hasRetained: boolean) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const name = file?.name ?? (!removed ? retained : undefined);
  return <View style={styles.file}>
    <Text style={type.body}>{salesFiles[slot]}</Text>
    {name ? <Text style={type.caption}>{name}</Text> : null}
    <View style={styles.wrap}>
      <TextAction label={name ? 'Replace file' : 'Choose file'} accessibilityLabel={(name ? 'Replace ' : 'Choose ') + salesFiles[slot]}
        disabled={disabled} onPress={choose} testID={'sales-file-' + slot} />
      {file || retained ? <TextAction label={removed ? 'Keep existing file' : file ? 'Clear selection' : 'Remove file'}
        disabled={disabled} onPress={() => remove(!!retained)} /> : null}
    </View>
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  heading: { color: color.text, fontSize: 20, lineHeight: 26, fontWeight: '700' },
  group: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 },
  section: { backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  file: { backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 16, paddingHorizontal: 14, paddingTop: 10, gap: 4 },
}));
