import { useCallback } from 'react';
import { Text, View } from 'react-native';
import type { Grant } from '../../../domain/auth/auth.contract';
import { AuthError } from '../../../domain/errors';
import type { TeamMember } from '../../../domain/projects/team-contract';
import { apiClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { createThemedStyles } from '../../../theme/theme';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { useCatalogPages } from '../../reusable/CatalogPages';
import { useTypography } from '../../reusable/Primitives';

export function TeamRoster({ projectId, isMd = false, version = 0, onMember }: {
  projectId?: number; isMd?: boolean; version?: number; onMember?: (member: TeamMember) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const pages = useCatalogPages();
  const { after, visited } = pages;
  const read = useCallback((grant: Grant, signal: AbortSignal) => apiClient?.team(grant,
    projectId === undefined ? { isMd } : { projectId }, after, signal)
    ?? Promise.reject(new AuthError('unavailable')), [after, isMd, projectId]);
  const { result, reload } = useProtectedRead(read, version);
  const heading = projectId !== undefined ? 'Project team' : isMd ? 'Company employees' : 'My team';
  const data = result.kind === 'ready' ? result.data : null;
  return <View style={styles.section}>
    <View style={styles.header}>
      <Text accessibilityRole="header" style={styles.heading}>{heading}</Text>
      {data ? <Text style={type.caption}>{data.total} {data.total === 1 ? 'employee' : 'employees'}</Text> : null}
    </View>
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading team…</Text> : null}
    {result.kind === 'error' ? <>
      <FormMessage message={result.code === 'forbidden' ? 'This team is unavailable to your account.'
        : result.code === 'not-found' ? 'The team view is unavailable on this server.' : 'Couldn’t load this team.'} />
      {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
    </> : null}
    {data ? <Phase key={after ?? 'first'}>
      {data.rows.length ? <View style={styles.roster}>
        {data.rows.map(({ member, depth, context }) => <View key={member.id}
          style={[styles.member, { marginStart: Math.min(depth, 5) * 12 }, depth > 0 && styles.child]}>
          <Text style={context ? type.caption : styles.name}>{member.name}</Text>
          {member.role || member.department ? <Text style={type.caption}>
            {[member.role, member.department].filter(Boolean).join(' · ')}
          </Text> : null}
          {member.tasks ? <Text style={type.caption}>
            {member.tasks.open} open · {member.tasks.completed} done · {member.tasks.overdue} overdue
          </Text> : null}
          {member.tasks?.previews.length ? <View style={styles.tasks}>
            {member.tasks.previews.map((task) => <View key={task.id} style={styles.task}>
              <Text style={type.body}>{task.title}</Text>
              <Text style={type.caption}>{task.status}</Text>
            </View>)}
          </View> : null}
          {onMember && member.tasks && member.tasks.open + member.tasks.completed > 0
            ? <TextAction label={'View tasks for ' + member.name} onPress={() => onMember(member)} /> : null}
        </View>)}
      </View> : <Text style={type.body}>No employees in this view.</Text>}
      {after || data.next ? <View style={styles.header}>
        {after ? <TextAction label="Previous team page" onPress={pages.previous} /> : null}
        {data.next && !visited.includes(data.next) ? <TextAction label="Next team page" onPress={() => {
          if (data.next) pages.next(data.next);
        }} /> : null}
      </View> : null}
    </Phase> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  section: { gap: 8 },
  header: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  heading: { color: color.text, fontSize: 19, fontWeight: '600' },
  roster: { gap: 6 },
  member: { gap: 3, paddingVertical: 8, paddingHorizontal: 10, backgroundColor: color.panel, borderRadius: 8 },
  child: { borderStartWidth: 2, borderStartColor: color.edge },
  name: { color: color.text, fontSize: 16, fontWeight: '600' },
  tasks: { gap: 6, marginTop: 4 },
  task: { gap: 2, paddingStart: 8, borderStartWidth: 2, borderStartColor: color.edge },
}));
