import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Modal, Text, View, type ScrollView } from 'react-native';
import type { Grant } from '../../../domain/auth/auth.contract';
import { AuthError } from '../../../domain/errors';
import type { StaffingRole, StaffOption } from '../../../domain/projects/team-contract';
import { apiClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useReducedMotion } from '../../../theme/motion';
import { createThemedStyles } from '../../../theme/theme';
import { SearchField, TextAction } from '../../reusable/Access';
import { WorkspaceHeading } from '../../reusable/Brand';
import { CatalogPageActions, CatalogUnavailable, useCatalogPages } from '../../reusable/CatalogPages';
import { Action, Screen, useTypography } from '../../reusable/Primitives';

const labels = { manager: 'Project Manager', lead: 'Team Lead' } as const;

export function StaffingPicker({ role, selected, projectId, projectManagerId, onChange }: {
  role: StaffingRole; selected: StaffOption | null; projectId?: number; projectManagerId?: number;
  onChange: (person: StaffOption | null) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const label = labels[role];
  function close() {
    Keyboard.dismiss();
    setOpen(false);
  }
  return <View style={styles.picker}>
    <Text accessibilityRole="header" style={styles.label}>{label}</Text>
    <Action label={selected ? selected.name : 'Choose ' + label} secondary
      testID={'project-staffing-open-' + role} onPress={() => setOpen(true)} />
    {selected?.department ? <Text style={type.caption}>{selected.department}</Text> : null}
    {selected ? <TextAction label={'Clear ' + label} onPress={() => onChange(null)} /> : null}
    {open ? <Modal visible onRequestClose={close} presentationStyle="fullScreen" animationType={reduced ? 'none' : 'slide'}>
      <StaffingChoices role={role} projectId={projectId} projectManagerId={projectManagerId} close={close}
        onChange={(person) => { onChange(person); close(); }} />
    </Modal> : null}
  </View>;
}

function StaffingChoices({ role, projectId, projectManagerId, close, onChange }: {
  role: StaffingRole; projectId?: number; projectManagerId?: number; onChange: (person: StaffOption) => void;
  close: () => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [input, setInput] = useState('');
  const [q, setQuery] = useState('');
  const pages = useCatalogPages();
  const { after } = pages;
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const read = useCallback((grant: Grant, signal: AbortSignal) => apiClient?.staffingOptions(grant, role,
    { q, after, projectId, projectManagerId }, signal) ?? Promise.reject(new AuthError('unavailable')),
  [after, projectId, projectManagerId, q, role]);
  const { result, reload } = useProtectedRead(read);
  function resetScroll() {
    Keyboard.dismiss();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }
  function search(value: string) {
    resetScroll();
    pages.reset();
    setQuery(value.trim());
  }
  return <Screen workspace keyboard inModal scrollRef={scrollRef} header={<>
    <TextAction label="Cancel" icon="close" onPress={close} />
    <WorkspaceHeading title={'Choose ' + labels[role]} />
    <SearchField label={'Find a ' + labels[role]} placeholder="Employee name" value={input} onChange={setInput}
      testID={'project-staffing-search-' + role} onSubmit={() => search(input)}
      onClear={input || q ? () => { setInput(''); search(''); } : undefined} />
  </>}>
    {result.kind === 'loading' ? <Text style={type.caption}>Loading eligible employees…</Text> : null}
    {result.kind === 'error' ? <CatalogUnavailable code={result.code} onRetry={reload} /> : null}
    {result.kind === 'ready' ? <View style={styles.picker}>
      {result.data.items.length ? result.data.items.map((person) => <TextAction key={person.id}
        label={person.department ? person.name + ' · ' + person.department : person.name} onPress={() => onChange(person)} />)
        : <Text style={type.caption}>No eligible employees found.</Text>}
      <CatalogPageActions pages={pages} next={result.data.next} more={!!result.data.next} onChange={resetScroll}
        searchHint="Search by name to narrow the list." />
    </View> : null}
  </Screen>;
}

const useStyles = createThemedStyles((color) => ({
  picker: { gap: 8 },
  label: { color: color.text, fontSize: 17, fontWeight: '600' },
}));
