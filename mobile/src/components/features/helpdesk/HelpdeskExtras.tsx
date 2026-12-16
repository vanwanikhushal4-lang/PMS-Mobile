import { useCallback, useState } from 'react';
import { Keyboard, Switch, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import type { DeskAsset, DeskChannels, DeskNotice, HelpdeskRole, TicketTarget } from '../../../domain/helpdesk/helpdesk-contract';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { FormMessage, Phase, SearchField, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { SalesChoice, useSalesOperation } from '../sales/SalesControls';
import { DeskFiles, DeskPager, DeskReadError, deskDate } from './TicketRecord';
import { createThemedStyles } from '../../../theme/theme';

export function DeskInbox({ role, open }: { role?: HelpdeskRole; open: (target: TicketTarget) => void }) {
  const type = useTypography();
  const styles = useStyles();
  const [pages, setPages] = useState<number[]>([]);
  const [settings, setSettings] = useState(false);
  const [resultLabel, setResultLabel] = useState('');
  const request = useSalesOperation();
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskInbox(grant, before, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [before, role]);
  const { result, reload } = useProtectedRead(read);

  function toggle(entry: DeskNotice) {
    if (!authClient) return;
    setResultLabel('');
    void request.run((grant, signal) => authClient!.deskNoticeRead(grant, entry.id, !entry.read, role, signal), (unread) => {
      reload();
      setResultLabel(unread + ' unread');
    });
  }
  function openNotice(entry: DeskNotice) {
    if (!authClient || request.busy) return;
    const target = { kind: entry.target.kind, id: entry.target.id };
    void request.run(async (grant, signal) => {
      await authClient!.deskTicket(grant, target, role, signal);
      if (!entry.read) await authClient!.deskNoticeRead(grant, entry.id, true, role, signal);
      return target;
    }, open);
  }

  if (settings) return <DeskPreferences role={role} back={() => setSettings(false)} />;
  return <Phase shift={12}>
    <TextAction label="Notification preferences" material="glass" testID="desk-preferences" onPress={() => setSettings(true)} />
    {resultLabel && result.kind !== 'ready' ? <Text style={type.caption} accessibilityLiveRegion="polite">{resultLabel}</Text> : null}
    {request.message ? <FormMessage message={request.message} /> : null}
    {result.kind === 'loading' ? <Text style={type.caption}>Loading inbox…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' ? <>
      <Text accessibilityRole="header" style={styles.title} accessibilityLiveRegion="polite" testID="desk-unread">{result.data.unread} unread</Text>
      {result.data.items.length ? result.data.items.map((item) => <View key={item.id} style={styles.card}>
        <View style={styles.wrap}><Text style={styles.title}>{item.title}</Text>{!item.read ? <Text style={type.eyebrow}>Unread</Text> : null}</View>
        <Text style={type.caption}>{item.target.reference} · {deskDate(item.at)}</Text>
        {item.message ? <Text style={type.body}>{item.message}</Text> : null}
        <View style={styles.wrap}>
          <TextAction label="Open ticket" disabled={request.busy} testID={'desk-open-notice-' + item.id} onPress={() => openNotice(item)} />
          <TextAction label={item.read ? 'Mark unread' : 'Mark read'} disabled={request.busy}
            testID={'desk-read-notice-' + item.id} onPress={() => toggle(item)} />
        </View>
      </View>) : <Text style={type.body}>You have no notifications.</Text>}
      <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
    </> : null}
  </Phase>;
}

function DeskPreferences({ role, back }: { role?: HelpdeskRole; back: () => void }) {
  const type = useTypography();
  const styles = useStyles();
  const [draft, setDraft] = useState<Pick<DeskChannels, 'email' | 'push'>>();
  const request = useSalesOperation();
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskChannels(grant, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [role]);
  const { result, reload } = useProtectedRead(read);
  const data = result.kind === 'ready' ? result.data : null;
  const current = draft ?? data;
  const editable = !!data && (data.available.email || data.available.push);
  function save() {
    if (!current || !authClient || !editable) return;
    void request.run((grant, signal) => authClient!.saveDeskChannels(grant, { email: current.email, push: current.push }, role, signal),
      () => { setDraft(undefined); reload(); });
  }
  return <Phase shift={14}>
    <TextAction icon="back" label="Back to inbox" onPress={back} />
    <Text accessibilityRole="header" style={styles.title}>Notification preferences</Text>
    <Text style={type.body}>In-app notifications are available in the inbox.</Text>
    {result.kind === 'loading' ? <Text style={type.caption}>Loading preferences…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {data && current ? (['email', 'push'] as const).map((channel) => <View key={channel} style={styles.setting}>
      <View style={styles.flex}>
        <Text style={type.body}>{channel === 'email' ? 'Email' : 'Push'}</Text>
        {!data.available[channel] ? <Text style={type.caption}>Unavailable for this account</Text> : null}
      </View>
      <Switch accessibilityLabel={channel === 'email' ? 'Email notifications' : 'Push notifications'}
        disabled={request.busy || !data.available[channel]} value={current[channel]}
        onValueChange={(value) => setDraft({ email: current.email, push: current.push, [channel]: value })} />
    </View>) : null}
    {request.message ? <FormMessage message={request.message} /> : null}
    {editable && draft ? <Action label={request.busy ? 'Saving…' : 'Save preferences'} busy={request.busy} onPress={save} /> : null}
  </Phase>;
}

export function DeskKnowledge({ role }: { role?: HelpdeskRole }) {
  const type = useTypography();
  const [article, setArticle] = useState<number>();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskKnowledge(grant, query, before, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [before, query, role]);
  const { result, reload } = useProtectedRead(read);
  if (article) return <Article key={article} id={article} role={role} back={() => setArticle(undefined)} />;
  return <Phase shift={12}>
    <SearchField label="Search self-help" placeholder="Search articles or categories" value={search} onChange={setSearch} testID="desk-knowledge-search"
      onSubmit={() => { Keyboard.dismiss(); setPages([]); setQuery(search.trim()); }}
      onClear={search || query ? () => { setSearch(''); setPages([]); setQuery(''); } : undefined} />
    {result.kind === 'loading' ? <Text style={type.caption}>Loading self-help articles…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' ? <>
      {result.data.items.length ? result.data.items.map((row) => <SalesChoice key={row.id} label={row.title}
        caption={[row.category, row.summary].filter(Boolean).join(' · ')} testID={'desk-article-' + row.id} onPress={() => setArticle(row.id)} />)
        : <Text style={type.body}>No articles match your search.</Text>}
      <DeskPager pages={pages} next={result.data.next} setPages={setPages} />
    </> : null}
  </Phase>;
}

function Article({ id, role, back }: { id: number; role?: HelpdeskRole; back: () => void }) {
  const styles = useStyles();
  const type = useTypography();
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskArticle(grant, id, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [id, role]);
  const { result, reload } = useProtectedRead(read);
  const article = result.kind === 'ready' ? result.data : null;
  return <Phase shift={12}>
    <TextAction icon="back" label="Back to self-help" testID="desk-article-back" onPress={back} />
    {result.kind === 'loading' ? <Text style={type.caption}>Loading article…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {article ? <>
      <Text style={type.eyebrow}>{article.category}</Text>
      <Text accessibilityRole="header" style={styles.title}>{article.title}</Text>
      {article.summary ? <Text style={type.body}>{article.summary}</Text> : null}
      {article.steps.map((step, index) => <View key={index} style={styles.card}><Text style={type.body}>{(index + 1) + '. ' + step}</Text></View>)}
      {article.files.length ? <DeskFiles kind="knowledge" id={id} files={article.files} role={role} /> : null}
    </> : null}
  </Phase>;
}

export function DeskAssets({ role }: { role?: HelpdeskRole }) {
  const type = useTypography();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState('');
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient?.deskAssets(grant, query, role, signal)
    ?? Promise.reject(new AuthError('unavailable')), [query, role]);
  const { result, reload } = useProtectedRead(read);
  const asset: DeskAsset | undefined = result.kind === 'ready' ? result.data.find(({ id }) => id === open) : undefined;
  return <Phase shift={12}>
    <SearchField label="Search assets" placeholder="Asset tag, name, or category" value={search} onChange={setSearch} testID="desk-asset-search"
      onSubmit={() => { Keyboard.dismiss(); setOpen(''); setQuery(search.trim()); }}
      onClear={search || query ? () => { setOpen(''); setSearch(''); setQuery(''); } : undefined} />
    {result.kind === 'loading' ? <Text style={type.caption}>Loading assets…</Text> : null}
    {result.kind === 'error' ? <DeskReadError code={result.code} reload={reload} /> : null}
    {result.kind === 'ready' ? <>
      {result.data.length ? result.data.map((entry) => <SalesChoice key={entry.id} label={entry.code + ' · ' + entry.label}
        caption={entry.category + ' · ' + entry.status} selected={entry.id === open}
        onPress={() => setOpen(open === entry.id ? '' : entry.id)} />) : <Text style={type.body}>No assets match your search.</Text>}
      {asset ? <Phase key={asset.id}><DetailRecord rows={[
        ['Asset tag', asset.code], ['Name', asset.label], ['Category', asset.category], ['Location', asset.location], ['Status', asset.status],
      ]} /></Phase> : null}
    </> : null}
  </Phase>;
}

const useStyles = createThemedStyles((color) => ({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  card: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 16, padding: 13, gap: 5 },
  title: { color: color.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  setting: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 8 },
  flex: { flex: 1 },
}));
