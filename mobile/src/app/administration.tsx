import { router } from 'expo-router';
import { canOpenAdmin } from '../domain/future/admin-contract';
import { useSession } from '../state/session';
import { AdminWorkspace } from '../components/features/admin/AdminWorkspace';

export default function AdministrationScreen() {
  const { state } = useSession();
  if (state.kind !== 'active' || !canOpenAdmin(state.session.identity.capabilities)) return null;
  return <AdminWorkspace close={() => router.canGoBack() ? router.back() : router.replace('/profile')} />;
}
