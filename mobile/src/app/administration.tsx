import { router } from 'expo-router';
import { canOpenAdmin } from '../scm/admin-contract';
import { useSession } from '../scm/session';
import { AdminWorkspace } from '../ui/AdminWorkspace';

export default function AdministrationScreen() {
  const { state } = useSession();
  if (state.kind !== 'active' || !canOpenAdmin(state.session.identity.capabilities)) return null;
  return <AdminWorkspace close={() => router.canGoBack() ? router.back() : router.replace('/profile')} />;
}
