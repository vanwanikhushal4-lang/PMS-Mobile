import { router, useLocalSearchParams } from 'expo-router';
import { canOpenHelpdesk, deskId, deskKind, deskReference, deskSectionCapabilities, type DeskSection, type TicketTarget } from '../domain/helpdesk/helpdesk-contract';
import { useSession } from '../state/session';
import { hasServiceTab } from '../domain/helpdesk/workspace-contract';
import { HelpdeskWorkspace } from '../components/features/helpdesk/HelpdeskWorkspace';

export default function HelpdeskScreen() {
  const { state } = useSession();
  const params = useLocalSearchParams<{ section?: string; kind?: string; id?: string; reference?: string }>();
  if (state.kind !== 'active' || !canOpenHelpdesk(state.session.identity.capabilities)) return null;
  const { section, kind, id, reference } = params;
  const initialSection = typeof section === 'string' && Object.hasOwn(deskSectionCapabilities, section) ? section as DeskSection : undefined;
  let target: TicketTarget | undefined;
  if (deskKind(kind)) {
    if (typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id) && deskId(Number(id))) target = { kind, id: Number(id) };
    else if (deskReference(reference)) target = { kind, reference };
  }
  const routeKey = [initialSection, kind, id, reference].join('/');
  const returnRoute = hasServiceTab(state.session.identity.role) ? '/workspace' : '/';
  return <HelpdeskWorkspace key={routeKey} initialSection={initialSection} initialTarget={target}
    close={() => router.canGoBack() ? router.back() : router.replace(returnRoute)} />;
}
