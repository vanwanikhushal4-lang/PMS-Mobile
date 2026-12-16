import { CatalogPageActions, CatalogUnavailable, useCatalogPages } from '../../reusable/CatalogPages';
import { getDocumentAsync, type DocumentPickerAsset } from 'expo-document-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import type { AttachmentKind } from '../../../domain/projects/attachments-contract';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { documentFields, documentFiles, validDocumentFields, type DocumentLink, type DocumentOptions } from '../../../domain/projects/document-authoring';
import { uploadProjectDocument, type DocumentUploads } from '../../../services/files/file-transfer';
import { kickoffMaxFile, validKickoffFilename } from '../../../domain/projects/kickoff-contract';
import type { DocumentReviewScope } from '../../../domain/projects/projects-contract';
import { employeeChoiceScope } from '../../../domain/projects/team-contract';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { AccessRail, Field, FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { createThemedStyles } from '../../../theme/theme';

export function DocumentAuthoring({ id, scope, recordId, onSave }: {
  id: number; scope: DocumentReviewScope; recordId?: number; onSave: (id: number) => void;
}) {
  const type = useTypography();
  const { state } = useSession();
  const choices = employeeChoiceScope(state.kind === 'active' ? state.session.identity : null);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<number[]>([]);
  const [selected, setSelected] = useState<{ link: DocumentLink; options: DocumentOptions } | null>(null);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!choices) return Promise.reject(new AuthError('not-found'));
    return authClient ? authClient.documentOptions(grant, id, scope, { recordId, query: query || undefined, before, teamChoices: choices === 'team' }, signal)
      : Promise.reject(new AuthError('unavailable'));
  }, [before, choices, id, query, recordId, scope]);
  const { result, reload } = useProtectedRead(read);

  if (selected && choices) return <Editor id={id} scope={scope} recordId={recordId} {...selected}
    onBack={() => { setSelected(null); reload(); }} onSave={onSave} />;
  return <Phase shift={10}>
    {!recordId ? <SearchField label={scope === 'requirement' ? 'Search linked purchase orders' : 'Search linked requirements'} placeholder="Reference"
      testID="document-link-search" value={input} onChange={setInput} onSubmit={() => {
        Keyboard.dismiss(); setQuery(input.trim()); setPages([]);
      }} /> : null}
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading document options…</Text> : null}
    {result.kind === 'error' ? choices ? <CatalogUnavailable code={result.code} onRetry={reload} />
      : <FormMessage message="Scoped employee choices are unavailable on this server." /> : null}
    {result.kind === 'ready' ? <Phase key={query + ':' + before} shift={10}>
      {result.data.links.length ? result.data.links.map((link) => <Action key={link.id}
        label={recordId ? 'Open revision for ' + link.reference : link.reference} secondary testID={`document-link-${link.id}`}
        onPress={() => setSelected({ link, options: result.data })} />)
        : <Text style={type.body}>No eligible links are available.</Text>}
      {before !== undefined ? <TextAction label="Newer links" onPress={() => setPages((current) => current.slice(0, -1))} /> : null}
      {result.data.next ? <TextAction label="Older links" onPress={() => {
        const next = result.data.next!;
        setPages((current) => current.at(-1) === next ? current : [...current, next]);
      }} /> : null}
    </Phase> : null}
  </Phase>;
}

function Editor({ id, scope, link, options, recordId, onBack, onSave }: {
  id: number; scope: DocumentReviewScope; link: DocumentLink; options: DocumentOptions; recordId?: number;
  onBack: () => void; onSave: (id: number) => void;
}) {
  const type = useTypography();
  const styles = useStyles();
  const { state, expire } = useSession();
  const [fields, setFields] = useState(options.edit?.fields ?? {});
  const [leadId, setLeadId] = useState<number | null>(options.edit?.leadId ?? null);
  const [developerIds, setDeveloperIds] = useState(options.edit?.developerIds ?? []);
  const [files, setFiles] = useState<DocumentUploads>({});
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [requestKey] = useState(submissionKey);
  const { peopleNext } = options;
  const scopedPeople = peopleNext !== undefined;
  const [peopleInput, setPeopleInput] = useState('');
  const [peopleQuery, setPeopleQuery] = useState('');
  const peoplePages = useCatalogPages();
  const after = peoplePages.after;
  const readPeople = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!scopedPeople || scope !== 'understanding' || (!peopleQuery && !after)) {
      return Promise.resolve({ items: options.leads, next: peopleNext ?? null });
    }
    return authClient?.documentPeople(grant, { projectId: id, purpose: scope, recordId }, { q: peopleQuery, after }, signal)
      ?? Promise.reject(new AuthError('unavailable'));
  }, [after, id, options.leads, peopleNext, peopleQuery, recordId, scope, scopedPeople]);
  const people = useProtectedRead(readPeople);
  const visible = people.result.kind === 'ready' ? people.result.data : null;
  const leads = scopedPeople ? visible?.items ?? [] : options.leads;
  const developers = scopedPeople ? visible?.items ?? [] : options.developers;
  const missingLead = !scopedPeople && leadId !== null && !options.leads.some(({ id }) => id === leadId);
  const missingDevelopers = scopedPeople ? [] : developerIds.filter((selectedId) => !options.developers.some(({ id }) => id === selectedId));
  const flight = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; flight.current?.abort(); };
  }, []);

  async function pick(kind: AttachmentKind) {
    setBusy(true); setError('');
    try {
      const result = await getDocumentAsync({ copyToCacheDirectory: true, base64: false });
      if (result.canceled || !mounted.current) return;
      const asset: DocumentPickerAsset = result.assets[0];
      if (!validKickoffFilename(asset.name) || (asset.size !== undefined && (asset.size < 1 || asset.size > kickoffMaxFile))) {
        setError('Choose a supported file up to 10 MB.');
        return;
      }
      setFiles((current) => ({ ...current, [kind]: asset }));
    } catch { if (mounted.current) setError('Couldn’t open the file picker.'); }
    finally { if (mounted.current) setBusy(false); }
  }

  async function submit() {
    if (busy || stale || state.kind !== 'active' || flight.current) return;
    if (!files[documentFiles[scope][0][0]] && !options.edit?.files[documentFiles[scope][0][0]]) {
      setError('Choose the document file before submitting.'); return;
    }
    const request = new AbortController();
    flight.current = request; setBusy(true); setError('');
    try {
      const saved = await uploadProjectDocument(state.grant, {
        id, scope, orderId: link.orderId, requirementId: scope === 'understanding' ? link.id : undefined,
        recordId, revision: options.edit?.revision, fields, leadId, developerIds, requestKey, scopedPeople,
        meta: {
          purchaseOrder: link.purchaseOrder,
          suite: link.suite,
          tool: link.tool,
          productManager: link.productManager,
          functionName: link.function,
          requirementReference: scope === 'understanding' ? link.reference : undefined,
          teamLeader: leadId === null ? '' : (options.leads.find((person) => person.id === leadId)?.label ?? ''),
          developers: developerIds.map((selectedId) => options.developers.find((person) => person.id === selectedId)?.label ?? '').filter(Boolean).join(', '),
        },
      }, files, request.signal);
      if (!request.signal.aborted) onSave(saved);
    } catch (failure) {
      if (request.signal.aborted) return;
      const code = failure instanceof AuthError ? failure.code : null;
      if (code === 'expired') expire(state.grant.sessionToken);
      else {
        setStale(code === 'document-conflict');
        setUnconfirmed(code !== 'document-conflict' && code !== 'invalid-document' && code !== 'forbidden' && code !== 'not-found');
        setError(code === 'document-conflict' ? 'This document or submission changed. Reload the record and check its status.'
          : code === 'invalid-document' ? 'Check the required fields and files.'
          : code === 'forbidden' || code === 'not-found' ? 'This document is no longer available for submission.'
          : 'Couldn’t confirm the submission. Retry to check whether it saved.');
      }
    } finally { flight.current = null; if (!request.signal.aborted) setBusy(false); }
  }

  return <View style={styles.form}>
    <TextAction icon="back" label={step === 0 ? 'Back to linked record' : 'Back to details'}
      disabled={busy || stale || unconfirmed} onPress={step === 0 ? onBack : () => { setError(''); setStep(0); }} />
    <AccessRail labels={['Details', 'Files']} index={step} />
    <DetailRecord rows={[
      ['Purchase order', link.purchaseOrder], ...(scope === 'understanding' ? [['Requirement', link.reference] as const] : []),
      ['Product', link.suite + ' · ' + link.tool], ['Product manager', link.productManager], ['Function', link.function],
    ]} />
    <Phase key={step} shift={step ? 14 : -10}>
      {step === 0 ? <>
        {documentFields[scope].map(([key, label]) => {
          const date = key === 'start' || key === 'end';
          return <Field key={key} label={label} testID={`document-${key}`} value={fields[key] ?? ''} editable={!busy}
            onChangeText={(value) => setFields((current) => ({ ...current, [key]: value }))} maxLength={date ? 10 : 16384}
            placeholder={date ? 'YYYY-MM-DD' : undefined} multiline={!date} style={date ? undefined : styles.note} />;
        })}
        {scope === 'understanding' ? <>
          {scopedPeople ? <>
            <SearchField label="Search eligible employees" placeholder="Name, role, or department" testID="document-people-search"
              value={peopleInput} onChange={setPeopleInput} onSubmit={() => {
                Keyboard.dismiss(); peoplePages.reset(); setPeopleQuery(peopleInput.trim());
              }} onClear={peopleInput ? () => { setPeopleInput(''); peoplePages.reset(); setPeopleQuery(''); } : undefined} />
            {people.result.kind === 'loading' ? <Text style={type.caption}>Loading eligible employees…</Text> : null}
            {people.result.kind === 'error' ? <CatalogUnavailable code={people.result.code} onRetry={people.reload} /> : null}
            {visible?.items.length === 0 ? <Text style={type.caption}>No eligible employees match.</Text> : null}
          </> : null}
          <Text style={type.body} accessibilityRole="header">Team lead</Text>
          <View style={styles.choices}>
            {leads.map((person) => <Choice key={person.id} label={person.label} selected={person.id === leadId}
              onPress={() => setLeadId(person.id === leadId ? null : person.id)} />)}
          </View>
          {missingLead ? <TextAction label="Remove unavailable team lead" onPress={() => setLeadId(null)} /> : null}
          <Text style={type.body} accessibilityRole="header">Developers</Text>
          <View style={styles.choices}>
            {developers.map((person) => <Choice key={person.id} label={person.label} selected={developerIds.includes(person.id)}
              onPress={() => setDeveloperIds((current) => current.includes(person.id) ? current.filter((id) => id !== person.id)
                : current.length < 30 ? [...current, person.id] : current)} />)}
          </View>
          {missingDevelopers.length ? <TextAction label={`Remove unavailable developers (${missingDevelopers.length})`}
            onPress={() => setDeveloperIds((current) => current.filter((id) => !missingDevelopers.includes(id)))} /> : null}
          {scopedPeople && visible ? <CatalogPageActions pages={peoplePages} next={visible.next} more={visible.next !== null}
            searchHint="Search by name, role, or department." /> : null}
          {scopedPeople && leadId !== null && !leads.some(({ id }) => id === leadId)
            ? <TextAction label="Clear selected Team Lead" onPress={() => setLeadId(null)} /> : null}
          {scopedPeople && developerIds.some((id) => !developers.some((person) => person.id === id))
            ? <TextAction label={`Clear selected developers (${developerIds.length})`} onPress={() => setDeveloperIds([])} /> : null}
        </> : null}
        <Action label="Continue to files" testID="document-continue" onPress={() => {
          Keyboard.dismiss();
          if (!validDocumentFields(scope, fields)) setError('Enter the project description and a valid start and end date.');
          else if (missingLead || missingDevelopers.length) setError('Remove any unavailable participants before continuing.');
          else { setError(''); setStep(1); }
        }} />
      </> : <>
        {documentFiles[scope].map(([kind, label], index) => <View key={kind} style={styles.file}>
          <Text style={type.body}>{label}{index ? ' (optional)' : ''}</Text>
          <Text style={type.caption}>{files[kind]?.name ?? options.edit?.files[kind] ?? 'Choose a file'}</Text>
          <TextAction label={files[kind] || options.edit?.files[kind] ? 'Replace file' : 'Choose file'}
            accessibilityLabel={'Choose ' + label} testID={`document-file-${kind}`} disabled={busy || stale || unconfirmed} onPress={() => void pick(kind)} />
          {files[kind] ? <TextAction label="Remove selection" disabled={busy || stale || unconfirmed}
            onPress={() => setFiles((current) => Object.fromEntries(Object.entries(current).filter(([name]) => name !== kind)))} /> : null}
        </View>)}
        {scope === 'requirement' ? <Text style={type.caption}>The masked PO file comes from the linked purchase order.</Text> : null}
        {stale ? <Action label="Reload document options" secondary onPress={onBack} />
          : <Action label={busy ? 'Working…' : unconfirmed ? 'Confirm submission' : recordId ? 'Resubmit document' : 'Submit for review'}
            testID="document-submit" icon="check" busy={busy} onPress={() => void submit()} />}
      </>}
      {error ? <FormMessage message={error} /> : null}
    </Phase>
  </View>;
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const styles = useStyles();
  const type = useTypography();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}>
    <Text style={type.body}>{label}</Text>
  </Pressable>;
}

const useStyles = createThemedStyles((color) => ({
  form: { gap: 16, paddingTop: 16 },
  note: { minHeight: 80, textAlignVertical: 'top' },
  file: { gap: 4, borderWidth: 1, borderColor: color.edge, borderRadius: 12, padding: 12, backgroundColor: color.panel },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { padding: 10, borderRadius: 8, borderWidth: 1, borderColor: color.edge },
  selected: { backgroundColor: color.accentSurface, borderColor: color.blue },
  pressed: { opacity: 0.7 },
}));
