import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { documentCapability } from '../../../domain/projects/document-authoring';
import { projectRecordTitles, type Project, type ProjectRecordGroup, type ProjectRecordScope, type ProjectRecords } from '../../../domain/projects/projects-contract';
import { useSession } from '../../../state/session';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Icon, useTypography } from '../../reusable/Primitives';
import { ProjectAttachmentPanel } from './ProjectAttachmentPanel';
import { useReducedMotion } from '../../../theme/motion';
import { createThemedStyles, usePalette } from '../../../theme/theme';

export function ProjectRow({ item, index, onPress }: { item: Project; index: number; onPress: () => void }) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const reduced = useReducedMotion();
  const [entry] = useState(() => new Animated.Value(reduced ? 1 : 0));
  const [scale] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduced) {
      entry.setValue(1);
      scale.setValue(1);
      return;
    }
    const transition = Animated.timing(entry, {
      toValue: 1, duration: 360, delay: Math.min(index, 5) * 24,
      easing: Easing.bezier(0.16, 1, 0.3, 1), useNativeDriver: true,
    });
    transition.start();
    return () => { transition.stop(); scale.stopAnimation(); };
  }, [entry, index, reduced, scale]);

  function press(toValue: number) {
    if (reduced) return;
    Animated.spring(scale, { toValue, damping: 24, stiffness: 350, mass: 0.85, useNativeDriver: true }).start();
  }

  return <Animated.View style={{
    opacity: reduced ? 1 : entry,
    transform: [
      { translateY: reduced ? 0 : entry.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) },
      { scale: reduced ? 1 : scale },
    ],
  }}>
    <Pressable accessibilityRole="button"
      accessibilityLabel={[item.name || 'Unnamed project', item.reference, item.customer || item.tool, item.favorite ? 'Saved' : ''].filter(Boolean).join(', ')}
      testID={`project-${item.id}`} onPress={onPress}
      onPressIn={() => press(0.982)} onPressOut={() => press(1)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.projectIcon}><Icon name="projects" size={21} tint={color.blue} /></View>
      <View style={styles.copy}>
        <Text style={styles.title}>{item.name || 'Unnamed project'}</Text>
        {item.reference || item.customer || item.tool ? <Text style={type.caption}>{[item.reference, item.customer || item.tool].filter(Boolean).join(' · ')}</Text> : null}
      </View>
      {item.favorite ? <Icon name="bookmark" tint={color.blue} filled /> : null}
      <Icon name="arrow" tint={color.blue} />
    </Pressable>
  </Animated.View>;
}

export function ProjectFavorite({ id, saved }: { id: number; saved: boolean }) {
  const color = usePalette();
  const styles = useStyles();
  const { state, expire } = useSession();
  const reduced = useReducedMotion();
  const [confirmed, setConfirmed] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [scale] = useState(() => new Animated.Value(1));
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); scale.stopAnimation(); }, [scale]);
  useEffect(() => {
    if (reduced) { scale.stopAnimation(); scale.setValue(1); }
  }, [reduced, scale]);

  async function toggle() {
    if (!authClient || state.kind !== 'active' || pending.current) return;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    const next = !confirmed;
    const { grant } = state;
    try {
      await authClient.setProjectFavorite(grant, id, next, request.signal);
      if (request.signal.aborted) return;
      setConfirmed(next);
      if (!reduced) {
        scale.setValue(0.82);
        Animated.spring(scale, { toValue: 1, damping: 16, stiffness: 295, useNativeDriver: true }).start();
      }
    } catch (failure) {
      if (request.signal.aborted) return;
      if (failure instanceof AuthError && failure.code === 'expired') expire(grant.sessionToken);
      else setError('Couldn’t update saved projects. Try again.');
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return <View style={styles.favorite}>
    <Pressable accessibilityRole="button" accessibilityLabel={confirmed ? 'Remove saved project' : 'Save project'}
      accessibilityState={{ selected: confirmed, busy, disabled: busy }} disabled={busy} onPress={() => void toggle()}
      style={({ pressed }) => [styles.favoriteAction, pressed && styles.pressed]}>
      <Animated.View style={{ transform: [{ scale }] }}><Icon name="bookmark" tint={color.blue} filled={confirmed} /></Animated.View>
      <Text style={styles.favoriteLabel}>{confirmed ? 'Saved' : 'Save project'}</Text>
    </Pressable>
    {error ? <FormMessage message={error} /> : null}
  </View>;
}

export function ProjectRecordList({ records }: { records: ProjectRecords }) {
  const styles = useStyles();
  const groups: [string, ProjectRecordGroup, ProjectRecordScope][] = [
    ['Requirement documents', records.requirements, 'requirement'], ['Understanding documents', records.understanding, 'understanding'],
    ['Kickoff meetings', records.kickoff, 'kickoff'],
  ];
  return <View style={styles.groups}>
    {groups.map(([label, group, scope]) => <ProjectRecordCategory key={label} projectId={records.projectId} label={label} initial={group} scope={scope} />)}
  </View>;
}

function ProjectRecordCategory({ projectId, label, initial, scope }: { projectId: number; label: string; initial: ProjectRecordGroup; scope: ProjectRecordScope }) {
  const styles = useStyles();
  const type = useTypography();
  const { state } = useSession();
  const [open, setOpen] = useState(0);
  const [pages, setPages] = useState<number[]>([]);
  const before = pages.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (before === undefined) return Promise.resolve(null);
    return authClient ? authClient.projectRecordPage(grant, projectId, scope, before, signal) : Promise.reject(new AuthError('unavailable'));
  }, [before, projectId, scope]);
  const { result, reload } = useProtectedRead(read);
  const group = before === undefined ? initial : result.kind === 'ready' ? result.data : null;
  const next = group?.next;
  const canAuthor = state.kind === 'active' && scope !== 'kickoff' && state.session.identity.capabilities.includes(documentCapability(scope));

  return <View style={styles.group}>
      <Text accessibilityRole="header" style={styles.title}>{label}</Text>
      {canAuthor ? <TextAction label={scope === 'requirement' ? 'New requirement document' : 'New understanding document'}
        testID={`open-document-${scope}`} onPress={() => router.push({
          pathname: '/projects/[id]/documents/[scope]', params: { id: projectId, scope },
        })} /> : null}
      {before !== undefined && result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading older records…</Text> : null}
      {before !== undefined && result.kind === 'error' ? <>
        <FormMessage message="Couldn’t load older records." /><TextAction label="Try again" onPress={reload} />
      </> : null}
      {group && !group.items.length ? <Text style={type.caption}>No linked records.</Text> : null}
      {group?.items.length ? <Phase key={before ?? 'first'} shift={8}>
      <View style={styles.register}>
        {group.items.map((item, index) => {
          const action = open === item.id ? 'Hide files' : 'Files';
          const name = item.reference || item.format || projectRecordTitles[scope];
          const accessibleName = !item.reference && item.date ? `${name}, ${item.date}` : name;
          return <View key={item.id} style={[styles.record, index > 0 && styles.divided]}>
            <Text style={styles.title}>{name}</Text>
            {item.status ? <Text style={type.eyebrow}>{item.status}</Text> : null}
            <Text style={type.caption}>{item.date || 'Date unavailable'}</Text>
            <View style={styles.recordActions}>
              <TextAction label="Details" accessibilityLabel={'Details for ' + accessibleName} onPress={() => router.push({
                pathname: '/projects/[id]/records/[scope]/[recordId]',
                params: { id: projectId, scope, recordId: item.id },
              })} />
              <TextAction label={action} accessibilityLabel={action + ' for ' + accessibleName}
                onPress={() => setOpen((current) => current === item.id ? 0 : item.id)} />
            </View>
            {open === item.id ? <Phase shift={8}>
              <ProjectAttachmentPanel target={{ scope, id: projectId, recordId: item.id }} />
            </Phase> : null}
          </View>;
        })}
      </View>
      </Phase> : null}
      {before !== undefined ? <TextAction label="Newer records" onPress={() => { setOpen(0); setPages((current) => current.slice(0, -1)); }} /> : null}
      {next ? <TextAction label="Older records" onPress={() => {
        setOpen(0); setPages((current) => current.at(-1) === next ? current : [...current, next]);
      }} /> : null}
      {group?.hasMore && next === undefined ? <Text style={type.caption}>Showing the 20 most recent records.</Text> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  row: { minHeight: 64, flexDirection: 'row', gap: 16, alignItems: 'center', borderColor: color.edge, borderWidth: 1,
    borderRadius: 8, backgroundColor: color.panel, padding: 16 },
  pressed: { backgroundColor: color.raised },
  projectIcon: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: color.accentSurface },
  copy: { flex: 1, gap: 4 },
  title: { color: color.text, fontSize: 17, lineHeight: 24, fontWeight: '600' },
  favorite: { gap: 6 },
  favoriteAction: { minHeight: 44, alignSelf: 'flex-start', paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center',
    gap: 8, borderWidth: 1, borderColor: color.edge, borderRadius: 8, backgroundColor: color.panel },
  favoriteLabel: { color: color.blue, fontWeight: '600', fontSize: 13 },
  groups: { gap: 16 },
  group: { gap: 8 },
  register: { backgroundColor: color.panel, paddingHorizontal: 16, borderRadius: 8, borderColor: color.edge, borderWidth: 1 },
  record: { paddingVertical: 12, gap: 4, minHeight: 56 },
  recordActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.edge },
}));
