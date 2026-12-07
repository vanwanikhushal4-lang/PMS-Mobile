import { router } from 'expo-router';
import { canOpenReports } from '../domain/future/reports-contract';
import { useSession } from '../state/session';
import { ReportsWorkspace } from '../components/features/reports/ReportsWorkspace';

export default function ReportsScreen() {
  const { state } = useSession();
  if (state.kind !== 'active' || !canOpenReports(state.session.identity.capabilities)) return null;
  return <ReportsWorkspace key={state.grant.sessionToken} close={() => router.canGoBack() ? router.back() : router.replace('/profile')} />;
}
