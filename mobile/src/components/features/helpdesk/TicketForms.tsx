import { CatalogUnavailable } from '../../reusable/CatalogPages';
import { getDocumentAsync, type DocumentPickerAsset } from 'expo-document-picker';
import { useCallback, useRef, useState } from 'react';
import { Keyboard, Pressable, ScrollView, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { ticketActions, type DeskAction, type DeskChoice, type HelpdeskRole, type TicketDetail, type TicketKind } from '../../../domain/helpdesk/helpdesk-contract';
import { saveDeskTicket, selectedFile } from '../../../services/files/file-transfer';

import { useProtectedRead } from '../../../state/useProtectedRead';
import { Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, Icon, useTypography } from '../../reusable/Primitives';
import { SalesChoice, useSalesOperation } from '../sales/SalesControls';
import { createThemedStyles } from '../../../theme/theme';

type Props = { role?: HelpdeskRole; cancel: () => void; onSaved: (item: TicketDetail) => void };
const self = { id: '', label: 'Myself' };
type Request = ReturnType<typeof useSalesOperation>;

export function useDeskAttachment(setMessage: (value: string) => void) {
  const [asset, setAsset] = useState<DocumentPickerAsset>();
  const [busy, setBusy] = useState(false);
  const inPicker = useRef(false);
  async function choose() {
    if (inPicker.current) return;
    inPicker.current = true;
    setBusy(true);
    try {
      const selected = await getDocumentAsync({ copyToCacheDirectory: true, base64: false });
      if (selected.canceled) return;
      const file = selected.assets[0];
      selectedFile(file);
      setAsset(file);
      setMessage('');
    } catch { setMessage('Choose a readable file between 1 byte and 10 MB.'); }
    finally { inPicker.current = false; setBusy(false); }
  }
  return { asset, busy, inPicker, pick: () => void choose(), clear: () => setAsset(undefined) };
}

export function TicketCreateForm({ kind, role, allowBehalf, cancel, onSaved }: Props & { kind: TicketKind; allowBehalf: boolean }) {
  const styles = useStyles();
  const type = useTypography();
  const operation = useSalesOperation();
  const attachment = useDeskAttachment(operation.setMessage);
  const [requestKey] = useState(submissionKey);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [recipient, setRecipient] = useState(self);
  const [topic, setTopic] = useState('');
  const [category, setCategory] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [classification, setClassification] = useState('');
  const [priority, setPriority] = useState('');
  const [severity, setSeverity] = useState('');
  const [asset, setAsset] = useState<DeskChoice>();
  const [filter, setFilter] = useState({ draft: '', query: '' });
  const fieldsLocked = operation.busy || !!operation.problem || attachment.busy;
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient?.deskOptions(grant, { requesterId: recipient.id || undefined, query: filter.query, previewRole: role, kind }, signal)
    ?? Promise.reject(new AuthError('unavailable')), [filter.query, kind, recipient.id, role]);
  const { result, reload } = useProtectedRead(read);
  const options = result.kind === 'ready' ? result.data : null;
  const categoryOption = options?.categories.find(({ id }) => id === category);
  const subsection = categoryOption?.subcategories.find(({ id }) => id === subcategory);
  const priorityOption = options?.priorities.find(({ id }) => id === priority);

  function submit() {
    if (!options || operation.busy || operation.problem === 'stale' || attachment.inPicker.current) return;
    if (!title.trim() || !description.trim() || !category || !priority || !severity) {
      operation.setMessage('Enter a subject and description, then select a category, priority, and severity.');
      return;
    }
    void operation.run((grant, signal) => saveDeskTicket(grant, {
      kind, subject: title.trim(), description: description.trim(), subjectId: topic || undefined,
      categoryId: category, subcategoryId: subcategory || undefined, classificationId: classification || undefined,
      priorityId: priority, severityId: severity, requesterId: recipient.id || undefined, assetId: asset?.id, requestKey,
    }, attachment.asset, role, signal), onSaved, true);
  }

  return <Phase shift={14}>
    <TicketExit operation={operation} picking={attachment.busy} cancel={cancel} />
    <Text accessibilityRole="header" style={styles.heading}>{kind === 'problem' ? 'Raise a problem' : 'Report an incident'}</Text>
    {kind === 'incident' && !fieldsLocked ? <SearchField label={allowBehalf ? 'Find a requester or asset' : 'Find an asset'} placeholder="Name or asset tag"
      value={filter.draft} onChange={(draft) => setFilter((old) => ({ ...old, draft }))} onSubmit={() => {
        Keyboard.dismiss(); setFilter((old) => ({ ...old, query: old.draft.trim() }));
      }} testID="ticket-options-search" /> : null}
    {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading service catalog…</Text> : null}
    {result.kind === 'error' ? <>
      <CatalogUnavailable code={result.code} onRetry={reload} />
    </> : null}
    {allowBehalf && kind === 'incident' && options ? <DeskChoices label="Requester" prefix="ticket-requester"
      options={[self, ...options.requesters.filter(({ id }) => id !== self.id)]} selected={recipient.id} selectedLabel={recipient.label}
      disabled={fieldsLocked} onSelect={(choice) => {
        if (choice.id === recipient.id) return;
        setRecipient(choice); setAsset(undefined); setFilter({ draft: '', query: '' });
      }} /> : null}
    <Field label="Subject" value={title} onChangeText={setTitle} testID="ticket-subject" maxLength={200} editable={!fieldsLocked} />
    <Field label="Description" value={description} onChangeText={setDescription} testID="ticket-description"
      maxLength={4096} multiline editable={!fieldsLocked} />
    {options ? <>
      {options.subjects.length ? <DeskChoices label="Suggested topic" prefix="ticket-topic" options={options.subjects} selected={topic} disabled={fieldsLocked}
        onSelect={(choice) => {
          setTopic(topic === choice.id ? '' : choice.id);
          if (!title.trim()) setTitle(choice.label);
        }} /> : null}
      <DeskChoices label="Category" prefix="ticket-category" options={options.categories} selected={category} disabled={fieldsLocked} onSelect={(choice) => {
        if (category !== choice.id) { setCategory(choice.id); setSubcategory(''); setClassification(''); }
      }} />
      {categoryOption?.subcategories.length ? <DeskChoices label="Subcategory" prefix="ticket-subcategory" options={categoryOption.subcategories}
        selected={subcategory} disabled={fieldsLocked} onSelect={(choice) => {
          setSubcategory(subcategory === choice.id ? '' : choice.id); setClassification('');
        }} /> : null}
      {subsection?.children.length ? <DeskChoices label="Classification" prefix="ticket-classification" options={subsection.children} selected={classification}
        disabled={fieldsLocked} onSelect={(choice) => setClassification(classification === choice.id ? '' : choice.id)} /> : null}
      <DeskChoices label="Priority" prefix="ticket-priority" options={options.priorities} selected={priority} disabled={fieldsLocked} onSelect={(choice) => {
        if (priority !== choice.id) { setPriority(choice.id); setSeverity(''); }
      }} />
      {priorityOption?.children.length ? <DeskChoices label="Severity" prefix="ticket-severity" options={priorityOption.children}
        selected={severity} disabled={fieldsLocked} onSelect={(choice) => setSeverity(choice.id)} /> : null}
      {kind === 'incident' ? <DeskChoices label="Related asset (optional)" prefix="ticket-asset" options={options.assets.map((entry) => ({
        id: entry.id, label: entry.code + ' · ' + entry.label, caption: entry.location,
      }))} selected={asset?.id} selectedLabel={asset?.label}
        disabled={fieldsLocked} onSelect={(choice) => setAsset((old) => old?.id === choice.id ? undefined : choice)} /> : null}
    </> : null}
    <Evidence attachment={attachment} disabled={fieldsLocked} />
    <TicketSubmit operation={operation} picking={attachment.busy} ready={!!options} onSubmit={submit} testID="ticket-submit-create" />
  </Phase>;
}

export function TicketActionForm({ item, option, role, cancel, onSaved }: Props & { item: TicketDetail; option: DeskAction }) {
  const styles = useStyles();
  const type = useTypography();
  const operation = useSalesOperation();
  const attachment = useDeskAttachment(operation.setMessage);
  const [requestKey] = useState(submissionKey);
  const [note, setNote] = useState('');
  const [workaround, setWorkaround] = useState('');
  const [candidate, setCandidate] = useState('');
  const [incident, setIncident] = useState<number>();
  const fieldsLocked = operation.busy || !!operation.problem || attachment.busy;
  const assigns = option.action === 'assign' || option.action === 'reassign';
  const links = option.action === 'link-incident' || option.action === 'unlink-incident';
  const noteLabel = option.action === 'record-rca' ? 'Root cause' : option.action === 'record-fix' ? 'Fix notes'
    : option.action === 'work-note' ? 'Internal work note' : option.action === 'resolve' || option.action === 'resolve-problem' ? 'Resolution'
      : option.action === 'reply' ? 'Reply' : option.note === 'required' ? 'Reason' : 'Note (optional)';
  function submit() {
    if (operation.busy || operation.problem === 'stale' || attachment.inPicker.current) return;
    if (option.note === 'required' && !note.trim()) { operation.setMessage('Enter the required note.'); return; }
    if (assigns && !candidate) { operation.setMessage('Select an eligible engineer.'); return; }
    if (links && !incident) { operation.setMessage('Select an incident.'); return; }
    void operation.run((grant, signal) => saveDeskTicket(grant, {
      kind: item.kind, id: item.id, action: option.action, revision: item.revision, requestKey, note: note.trim() || undefined,
      candidateId: candidate || undefined, incidentId: incident, workaround: workaround.trim() || undefined,
    }, attachment.asset, role, signal), onSaved, true);
  }
  return <Phase shift={16}>
    <TicketExit operation={operation} picking={attachment.busy} cancel={cancel} />
    <Text accessibilityRole="header" style={styles.heading}>{ticketActions[option.action]}</Text>
    <Text style={type.caption}>{item.reference} · {item.subject}</Text>
    {assigns ? <DeskChoices label="Engineer" prefix="ticket-engineer" options={option.people} selected={candidate}
      disabled={fieldsLocked} dropdown onSelect={({ id }) => setCandidate(id)} /> : null}
    {links ? <DeskChoices label="Incident" prefix="ticket-linked" options={option.incidents.map(({ id, reference, subject }) => ({
      id: String(id), label: reference, caption: subject,
    }))} selected={incident ? String(incident) : undefined} disabled={fieldsLocked} onSelect={({ id }) => setIncident(Number(id))} /> : null}
    {option.note !== 'none' ? <Field label={noteLabel} value={note} onChangeText={setNote} maxLength={4096} multiline
      editable={!fieldsLocked} testID="ticket-note" /> : null}
    {option.action === 'record-fix' ? <Field label="Workaround (optional)" value={workaround} onChangeText={setWorkaround}
      maxLength={4096} multiline editable={!fieldsLocked} testID="ticket-workaround" /> : null}
    {option.file ? <Evidence attachment={attachment} disabled={fieldsLocked} /> : null}
    <TicketSubmit operation={operation} picking={attachment.busy} ready onSubmit={submit} testID="ticket-submit-action" />
  </Phase>;
}

export function Evidence({ attachment, disabled, testID = 'ticket-pick-file' }: {
  attachment: ReturnType<typeof useDeskAttachment>; disabled: boolean; testID?: string;
}) {
  const type = useTypography();
  return <View>
    <TextAction label={attachment.asset ? 'Replace attachment' : 'Attach a file'} material="glass" disabled={disabled}
      testID={testID} onPress={attachment.pick} />
    {attachment.asset ? <>
      <Text style={type.caption}>{attachment.asset.name}</Text>
      <TextAction label="Remove selection" disabled={disabled} onPress={attachment.clear} />
    </> : null}
  </View>;
}

function TicketExit({ operation, picking, cancel }: { operation: Request; picking: boolean; cancel: () => void }) {
  return <TextAction icon={operation.problem === 'stale' ? undefined : 'close'}
    label={operation.problem === 'stale' ? 'Reload ticket' : 'Cancel'} disabled={picking || operation.busy} onPress={cancel} />;
}

function TicketSubmit({ operation, ready, picking, onSubmit, testID }: {
  operation: Request; ready: boolean; picking: boolean; onSubmit: () => void; testID: string;
}) {
  return <>
    {operation.message ? <FormMessage message={operation.message} /> : null}
    {operation.problem !== 'stale' ? <Action label={operation.problem === 'retry' ? 'Retry same change' : operation.busy ? 'Saving…' : 'Submit'}
      busy={!ready || picking || operation.busy} onPress={onSubmit} testID={testID} /> : null}
  </>;
}

export function DeskChoices({ label, prefix, options, selected, selectedLabel, disabled, dropdown = false, onSelect }: {
  label: string; prefix: string; options: (DeskChoice & { caption?: string })[]; selected?: string; selectedLabel?: string; disabled: boolean;
  dropdown?: boolean; onSelect: (choice: DeskChoice) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const active = options.find((item) => item.id === selected);
  const matchingOptions = options.filter((item) => (item.label + ' ' + (item.caption ?? '')).toLowerCase().includes(query.trim().toLowerCase()));
  return <View style={styles.group}>
    <Text accessibilityRole="header" style={type.caption}>{label}</Text>
    {dropdown ? options.length ? <>
      <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${active?.label ?? selectedLabel ?? 'Choose an option'}`}
        accessibilityState={{ disabled, expanded }} disabled={disabled} onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => [styles.dropdownTrigger, pressed && styles.dropdownPressed]}>
        <Text style={[type.body, !active && !selectedLabel && styles.dropdownPlaceholder]}>{active?.label ?? selectedLabel ?? 'Choose an option'}</Text>
        <View style={styles.dropdownAction}>
          <Text style={styles.dropdownActionText}>{expanded ? 'Hide' : 'Choose'}</Text>
          <View style={{ transform: [{ rotate: expanded ? '270deg' : '90deg' }] }}><Icon name="arrow" /></View>
        </View>
      </Pressable>
      {expanded ? <>
        <SearchField label={`Search ${label.toLowerCase()}`} placeholder={`Search ${label.toLowerCase()}`}
          value={query} onChange={setQuery} onSubmit={Keyboard.dismiss}
          onClear={query ? () => setQuery('') : undefined} testID={`${prefix}-search`} />
        {matchingOptions.length ? <ScrollView style={styles.dropdownList} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
          {matchingOptions.map((choice, index) => <Pressable key={choice.id} accessibilityRole="button"
            accessibilityState={{ selected: choice.id === selected, disabled }} disabled={disabled}
            testID={prefix + '-' + choice.id} onPress={() => {
              Keyboard.dismiss();
              onSelect(choice);
              setQuery('');
              setExpanded(false);
            }} style={({ pressed }) => [styles.dropdownOption, index === matchingOptions.length - 1 && styles.dropdownLastOption,
              choice.id === selected && styles.dropdownSelected, pressed && styles.dropdownPressed]}>
            <Text style={[type.body, choice.id === selected && styles.dropdownSelectedText]}>{choice.label}</Text>
            {choice.caption ? <Text style={type.caption}>{choice.caption}</Text> : null}
          </Pressable>)}
        </ScrollView> : <Text style={type.caption}>{query ? 'No matching options.' : 'No options available.'}</Text>}
      </> : null}
    </> : <Text style={type.caption}>{selectedLabel ?? 'No matching options.'}</Text> : options.length > 6 && !expanded ? <>
      <Text style={type.body}>{active?.label ?? selectedLabel ?? 'Choose an option'}</Text>
      <TextAction label="Show options" accessibilityLabel={'Show ' + label.toLowerCase() + ' options'} disabled={disabled} onPress={() => setExpanded(true)} />
    </> : options.length ? <View style={styles.wrap}>{options.map((choice) => <SalesChoice key={choice.id} label={choice.label} caption={choice.caption}
      selected={choice.id === selected} disabled={disabled} testID={prefix + '-' + choice.id} onPress={() => {
        onSelect(choice);
        setExpanded(false);
      }} />)}</View> : <Text style={type.caption}>{selectedLabel ?? 'No matching options.'}</Text>}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  heading: { color: color.text, fontSize: 24, lineHeight: 32, fontWeight: '700' },
  group: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 },
  dropdownTrigger: { minHeight: 52, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: 12, borderWidth: 1, borderColor: color.edge, borderRadius: 8, backgroundColor: color.panel },
  dropdownPlaceholder: { color: color.subtle },
  dropdownAction: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dropdownActionText: { color: color.blue, fontSize: 14, fontWeight: '500' },
  dropdownList: { maxHeight: 280, borderWidth: 1, borderColor: color.edge, borderRadius: 8, backgroundColor: color.panel },
  dropdownOption: { minHeight: 50, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 9,
    gap: 3, borderBottomWidth: 1, borderColor: color.edge },
  dropdownLastOption: { borderBottomWidth: 0 },
  dropdownSelected: { backgroundColor: color.raised },
  dropdownSelectedText: { color: color.blue, fontWeight: '600' },
  dropdownPressed: { opacity: 0.72 },
}));
