import { Redirect, Stack } from 'expo-router';
import { useSession } from '../../../state/session';
import { useReducedMotion } from '../../../theme/motion';
import { usePalette } from '../../../theme/theme';

export default function ProjectsLayout() {
  const color = usePalette();
  const reduced = useReducedMotion();
  const { state } = useSession();
  if (state.kind !== 'active') return null;
  const { capabilities } = state.session.identity;
  if (!capabilities.includes('projects.read')) return <Redirect href="/" />;
  const canReview = ['projects.requirement-review', 'projects.understanding-review', 'projects.requirements-submitted']
    .some((capability) => capabilities.includes(capability));
  return <Stack screenOptions={{ headerShown: false, animation: reduced ? 'none' : 'slide_from_right', contentStyle: { backgroundColor: color.base } }}>
    <Stack.Screen name="index" />
    <Stack.Protected guard={capabilities.includes('projects.create')}><Stack.Screen name="create" /></Stack.Protected>
    <Stack.Protected guard={canReview}><Stack.Screen name="review" /></Stack.Protected>
    <Stack.Protected guard={capabilities.includes('projects.kickoff-register')}><Stack.Screen name="meetings" /></Stack.Protected>
    <Stack.Protected guard={capabilities.includes('projects.requirement-author') || capabilities.includes('projects.understanding-author')}>
      <Stack.Screen name="[id]/documents/[scope]" />
    </Stack.Protected>
    <Stack.Protected guard={capabilities.includes('projects.publish')}>
      <Stack.Screen name="publishing/index" />
      <Stack.Screen name="publishing/[id]" />
    </Stack.Protected>
    <Stack.Protected guard={capabilities.includes('projects.kickoff-schedule')}>
      <Stack.Screen name="[id]/kickoff/[recordId]" />
    </Stack.Protected>
  </Stack>;
}
