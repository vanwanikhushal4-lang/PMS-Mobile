import { router, useLocalSearchParams } from 'expo-router';
import { deskId } from '../scm/helpdesk-contract';
import { canOpenServices, isFormKind, serviceSections, type ServiceSection, type ServiceTarget } from '../scm/service-contract';
import { useSession } from '../scm/session';
import { hasServiceTab } from '../scm/workspace-contract';
import { ServiceWorkspace } from '../ui/ServiceWorkspace';

export default function ServicesScreen() {
  const { state } = useSession();
  const { section, kind, id } = useLocalSearchParams<{ section?: string; kind?: string; id?: string }>();
  if (state.kind !== 'active' || !canOpenServices(state.session.identity.capabilities)) return null;
  const initialSection = typeof section === 'string' && Object.hasOwn(serviceSections, section) ? section as ServiceSection : undefined;
  let initialTarget: ServiceTarget | undefined;
  if ((kind === 'outage' || isFormKind(kind)) && typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id) && deskId(Number(id))) {
    initialTarget = { kind, id: Number(id) };
  }
  const returnRoute = hasServiceTab(state.session.identity.role) ? '/workspace' : '/';
  return <ServiceWorkspace key={[initialSection, kind, id].join('/')} initialSection={initialSection} initialTarget={initialTarget}
    close={() => router.canGoBack() ? router.back() : router.replace(returnRoute)} />;
}
