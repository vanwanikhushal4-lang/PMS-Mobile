import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import type { Grant } from '../../../domain/auth/auth.contract';
import { AuthError } from '../../../domain/errors';
import type { StaffingRole, StaffOption } from '../../../domain/projects/team-contract';
import { apiClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { createThemedStyles } from '../../../theme/theme';
import { SearchField, TextAction } from '../../reusable/Access';
import { CatalogPageActions, CatalogUnavailable, useCatalogPages } from '../../reusable/CatalogPages';
import { useTypography } from '../../reusable/Primitives';

const labels = { manager: 'Project Manager', lead: 'Team Lead' } as const;

export function StaffingPicker({ role, selected, projectId, projectManagerId, onChange }: {
  role: StaffingRole; selected: StaffOption | null; projectId?: number; projectManagerId?: number;
  onChange: (person: StaffOption | null) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const label = labels[role];
  return <View style={styles.picker}>
    <Text accessibilityRole="header" style={styles.label}>{label}</Text>
    {selected ? <View style={styles.selected}>
      <Text style={type.body}>{selected.name}</Text>
      <TextAction label={'Change ' + label} onPress={() => onChange(null)} />
    </View> : <StaffingChoices key={projectManagerId ?? 'own'} role={role} projectId={projectId}
      projectManagerId={projectManagerId} onChange={onChange} />}
  </View>;
}

function StaffingChoices({ role, projectId, projectManagerId, onChange }: {
  role: StaffingRole; projectId?: number; projectManagerId?: number; onChange: (person: StaffOption) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [input, setInput] = useState('');
  const [q, setQuery] = useState('');
  const pages = useCatalogPages();
  const { after } = pages;
  const read = useCallback((grant: Grant, signal: AbortSignal) => apiClient?.staffingOptions(grant, role,
    { q, after, projectId, projectManagerId }, signal) ?? Promise.reject(new AuthError('unavailable')),
  [after, projectId, projectManagerId, q, role]);
  const { result, reload } = useProtectedRead(read);
  return <>
    <SearchField label={'Find a ' + labels[role]} placeholder="Employee name" value={input} onChange={setInput}
      testID={'project-staffing-search-' + role}
      onSubmit={() => { pages.reset(); setQuery(input.trim()); }}
      onClear={input || q ? () => { pages.reset(); setInput(''); setQuery(''); } : undefined} />
    {result.kind === 'loading' ? <Text style={type.caption}>Loading eligible employees…</Text> : null}
    {result.kind === 'error' ? <CatalogUnavailable code={result.code} onRetry={reload} /> : null}
    {result.kind === 'ready' ? <View style={styles.picker}>
      {result.data.items.length ? result.data.items.map((person) => <TextAction key={person.id}
        label={person.department ? person.name + ' · ' + person.department : person.name} onPress={() => onChange(person)} />)
        : <Text style={type.caption}>No eligible employees found.</Text>}
      <CatalogPageActions pages={pages} next={result.data.next} more={!!result.data.next}
        searchHint="Search by name to narrow the list." />
    </View> : null}
  </>;
}

const useStyles = createThemedStyles((color) => ({
  picker: { gap: 8 },
  label: { color: color.text, fontSize: 17, fontWeight: '600' },
  selected: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
}));
