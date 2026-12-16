import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { FormMessage, Phase, SearchField, TextAction } from '../../../components/reusable/Access';
import { WorkspaceHeading } from '../../../components/reusable/Brand';
import { Action, Screen, useTypography } from '../../../components/reusable/Primitives';
import { ProjectRow } from '../../../components/features/projects/Projects';
import { WorkspaceTabs } from '../../../components/reusable/Workspace';

const folders = ['All projects', 'Saved'] as const;

export default function ProjectsScreen() {
  const type = useTypography();
  const { state } = useSession();
  const canCreate = state.kind === 'active' && state.session.identity.capabilities.includes('projects.create');
  const canBrowsePublishing = state.kind === 'active' && state.session.identity.capabilities.includes('projects.publish');
  const canReview = state.kind === 'active' && state.session.identity.capabilities.some((capability) =>
    capability === 'projects.requirement-review' || capability === 'projects.understanding-review');
  const canListOwnRequirements = state.kind === 'active' && state.session.identity.capabilities.includes('projects.requirements-submitted');
  const canBrowseMeetings = state.kind === 'active' && state.session.identity.capabilities.includes('projects.kickoff-register');
  const [input, setInput] = useState('');
  const [term, setTerm] = useState('');
  const [saved, setSaved] = useState(false);
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.projects(grant, { query: term, before, saved: saved || undefined }, signal);
  }, [before, saved, term]);
  const { result, reload } = useProtectedRead(read);
  const next = result.kind === 'ready' ? result.data.next : null;

  function search(value: string) {
    Keyboard.dismiss();
    setCursors([]);
    setTerm(value.trim());
  }

  return <Screen keyboard workspace header={<WorkspaceHeading title="Projects" />}>
    <View style={styles.content}>
      {canCreate ? <Action label="Create project" secondary testID="open-project-create" onPress={() => router.push('/projects/create')} /> : null}
      {canBrowsePublishing ? <TextAction label="Publish Project" testID="open-publishing" onPress={() => router.push('/projects/publishing')} /> : null}
      {canReview || canListOwnRequirements ? <TextAction label={canReview ? 'Document review' : 'My requirements'}
        testID={canReview ? 'open-document-review' : 'open-my-requirements'} onPress={() => router.push('/projects/review')} /> : null}
      {canBrowseMeetings ? <TextAction label="Scheduled kickoffs" testID="open-kickoff-register" onPress={() => router.push('/projects/meetings')} /> : null}
      <WorkspaceTabs labels={folders} index={saved ? 1 : 0} onSelect={(index) => {
        if (saved === (index === 1)) return;
        setSaved(index === 1);
        setCursors([]);
      }} />
      <SearchField label="Search projects" testID="project-search-query" value={input} onChange={setInput}
        placeholder="Name, customer or product" onSubmit={() => search(input)}
        onClear={input || term ? () => { setInput(''); search(''); } : undefined} />
      {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading projects…</Text> : null}
      {result.kind === 'error' ? <>
        <FormMessage message={result.code === 'forbidden' ? 'Your account doesn’t have access to projects.' : 'Couldn’t load projects.'} />
        {result.code !== 'forbidden' ? <TextAction label="Try again" onPress={reload} /> : null}
      </> : null}
      {result.kind === 'ready' ? <Phase key={JSON.stringify([saved, term, before])}>
        {result.data.items.length ? <View style={styles.rows}>
          {result.data.items.map((project, index) => <ProjectRow key={project.id} item={project} index={index}
            onPress={() => router.push({ pathname: '/projects/[id]', params: { id: String(project.id) } })} />)}
        </View> : <Text accessibilityLiveRegion="polite" style={type.body}>
          {term ? 'No projects match your search.' : saved ? 'Projects you save appear here.' : 'You don’t have any assigned projects.'}
        </Text>}
        {before || next ? <View style={styles.actions}>
          {before ? <Action label="Previous page" icon="back" secondary
            onPress={() => setCursors((pages) => pages.slice(0, -1))} /> : null}
          {next ? <Action label="Next page" secondary onPress={() => setCursors((pages) => [...pages, next])} /> : null}
        </View> : null}
      </Phase> : null}
    </View>
  </Screen>;
}

const styles = StyleSheet.create({
  content: { gap: 18, marginTop: 16 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  rows: { gap: 8 },
});
