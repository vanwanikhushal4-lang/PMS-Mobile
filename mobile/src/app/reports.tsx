import { router } from 'expo-router';
import { canOpenReports } from '../scm/reports-contract';
import { useSession } from '../scm/session';
import { ReportsWorkspace } from '../ui/ReportsWorkspace';

export default function ReportsScreen() {
  const { state } = useSession();
  if (state.kind !== 'active' || !canOpenReports(state.session.identity.capabilities)) return null;
  return <ReportsWorkspace key={state.grant.sessionToken} close={() => router.canGoBack() ? router.back() : router.replace('/profile')} />;
}
