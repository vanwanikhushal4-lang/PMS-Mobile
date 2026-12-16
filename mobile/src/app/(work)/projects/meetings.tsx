import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';
import { openGeneratedFile } from '../../../services/files/file-transfer';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { FormMessage, Phase, SearchField, TextAction } from '../../../components/reusable/Access';
import { BrandedTopBar } from '../../../components/reusable/Brand';
import { Action, DetailRecord, Screen, useTypography } from '../../../components/reusable/Primitives';

const exports = {
  pdf: { name: 'scheduled-kickoffs.pdf', mimeType: 'application/pdf' },
  xlsx: { name: 'scheduled-kickoffs.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
};

export default function Meetings() {
  const type = useTypography();
  const { state, expire } = useSession();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<number[]>([]);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) =>
    authClient ? authClient.kickoffMeetings(grant, query || undefined, before, signal) : Promise.reject(new AuthError('unavailable')), [query, before]);
  const { result, reload } = useProtectedRead(read);

  async function download(format: keyof typeof exports) {
    if (state.kind !== 'active' || request.current) return;
    const current = new AbortController();
    request.current = current;
    setError(''); setExporting(true);
    try {
      await openGeneratedFile('projects/kickoff/export', { format, query: query || undefined }, exports[format], state.grant, current.signal, () => {}, () => {});
    } catch (failure) {
      if (current.signal.aborted) return;
      if (failure instanceof AuthError && failure.code === 'expired') expire(state.grant.sessionToken);
      else setError('Couldn’t open this export. Try again.');
    } finally { request.current = null; if (!current.signal.aborted) setExporting(false); }
  }

  return <Screen workspace keyboard header={<BrandedTopBar><TextAction icon="back" label="Projects" onPress={() => router.canGoBack() ? router.back() : router.replace('/projects')} /></BrandedTopBar>}>
    <Phase>
      <Text accessibilityRole="header" style={type.title}>Scheduled kickoffs</Text>
      <SearchField label="Search scheduled kickoffs" placeholder="Meeting, project or PO" value={input} onChange={setInput} testID="kickoff-register-search"
        onSubmit={() => { Keyboard.dismiss(); setPages([]); setQuery(input.trim()); setError(''); }} />
      {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading meetings…</Text> : null}
      {result.kind === 'error' ? <><FormMessage message="Couldn’t load your scheduled kickoffs." /><TextAction label="Try again" onPress={reload} /></> : null}
      {result.kind === 'ready' ? <Phase key={query + ':' + before} shift={10}>
        {result.data.items.length ? result.data.items.map((item) => <View style={{ gap: 6 }} key={item.id}>
          <DetailRecord rows={[[item.reference || 'Kickoff meeting', item.projectName], ['Scheduled for', item.date],
            ['Format', item.format], ['Purchase order', item.purchaseOrder], ['Understanding document', item.understanding]]} />
          <TextAction label="Meeting details and files" accessibilityLabel={'Details and files for ' + (item.reference || item.projectName)}
            onPress={() => router.push({ pathname: '/projects/[id]/records/[scope]/[recordId]',
              params: { id: item.projectId, scope: 'kickoff', recordId: item.id, source: 'meetings' } })} />
        </View>) : <Text style={type.body}>No scheduled kickoffs match this view.</Text>}
        {before !== undefined ? <TextAction label="Newer meetings" onPress={() => setPages((current) => current.slice(0, -1))} /> : null}
        {result.data.next ? <TextAction label="Older meetings" onPress={() => {
          const next = result.data.next!;
          setPages((current) => current.at(-1) === next ? current : [...current, next]);
        }} /> : null}
      </Phase> : null}
      {state.kind === 'active' && state.session.identity.capabilities.includes('projects.kickoff-export') ? <>
        <Action label={exporting ? 'Preparing export…' : 'Share or print PDF'} secondary busy={exporting} onPress={() => void download('pdf')} />
        <Action label="Export Excel" secondary busy={exporting} onPress={() => void download('xlsx')} />
      </> : null}
      {error ? <FormMessage message={error} /> : null}
    </Phase>
  </Screen>;
}
