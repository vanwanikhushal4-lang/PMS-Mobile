import { router, useLocalSearchParams } from 'expo-router';
import { Text } from 'react-native';
import { documentCapability } from '../../../../../domain/projects/document-authoring';
import { projectRecordTitles } from '../../../../../domain/projects/projects-contract';
import { useSession } from '../../../../../state/session';
import { TextAction } from '../../../../../components/reusable/Access';
import { BrandedTopBar } from '../../../../../components/reusable/Brand';
import { DocumentAuthoring } from '../../../../../components/features/projects/DocumentAuthoring';
import { Screen, useTypography } from '../../../../../components/reusable/Primitives';

function recordNumber(value: unknown) {
  return typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2_147_483_647 ? Number(value) : undefined;
}

export default function DocumentAuthoringRoute() {
  const params = useLocalSearchParams<{ scope: string; id: string; recordId?: string }>();
  const type = useTypography();
  const { state } = useSession();
  const id = recordNumber(params.id), recordId = recordNumber(params.recordId);
  const scope = params.scope === 'requirement' || params.scope === 'understanding' ? params.scope : null;
  const allowed = scope && state.kind === 'active' && state.session.identity.capabilities.includes(documentCapability(scope));
  const back = () => {
    if (router.canGoBack()) router.back();
    else if (id) router.replace({ pathname: '/projects/[id]', params: { id, view: 'records' } });
    else router.replace('/projects');
  };
  return <Screen workspace keyboard header={<BrandedTopBar><TextAction icon="back" label="Back to records" onPress={back} /></BrandedTopBar>}>
    {id && scope && allowed && (params.recordId === undefined || recordId) ? <>
      <Text style={type.title} accessibilityRole="header">{recordId ? 'Revise ' : 'New '}{projectRecordTitles[scope].toLowerCase()}</Text>
      <DocumentAuthoring key={`${id}:${scope}:${recordId}`} id={id} scope={scope} recordId={recordId} onSave={(saved) =>
        router.replace({ pathname: '/projects/[id]/records/[scope]/[recordId]', params: { id, scope, recordId: saved, saved: '1' } })} />
    </> : <Text style={type.body}>This document form is unavailable to your account.</Text>}
  </Screen>;
}
