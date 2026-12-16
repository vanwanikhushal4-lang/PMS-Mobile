import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { AuthError } from '../../../../domain/errors';
import type { Grant } from '../../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../../services/api/client';
import { useProtectedRead } from '../../../../state/useProtectedRead';
import { canOpenOrders } from '../../../../domain/future/orders-contract';
import { useSession } from '../../../../state/session';
import { FormMessage, Phase, TextAction } from '../../../../components/reusable/Access';
import { BrandedTopBar } from '../../../../components/reusable/Brand';
import { Action, DetailRecord, Screen, useTypography } from '../../../../components/reusable/Primitives';
import { PublishedFormC, PublishedOrderTasks } from '../../../../components/features/projects/PublishedOrderPanels';
import { ProjectAttachmentPanel } from '../../../../components/features/projects/ProjectAttachmentPanel';
import { WorkspaceTabs } from '../../../../components/reusable/Workspace';
import { createThemedStyles } from '../../../../theme/theme';

const tabs = ['Order', 'Form C', 'Tasks', 'Files'];

export default function PurchaseOrderScreen() {
  const styles = useStyles();
  const type = useTypography();
  const { state } = useSession();
  const canManage = state.kind === 'active' && canOpenOrders(state.session.identity.capabilities);
  const { id } = useLocalSearchParams<{ id: string }>();
  const orderId = typeof id === 'string' && /^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2_147_483_647 ? Number(id) : 0;
  const [pane, setPane] = useState({ index: 0, shift: 0 });
  const read = useCallback((grant: Grant, signal: AbortSignal) => {
    if (!orderId) return Promise.reject(new AuthError('not-found'));
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    return authClient.publishOrder(grant, orderId, signal);
  }, [orderId]);
  const { result, reload } = useProtectedRead(read);
  const detail = result.kind === 'ready' ? result.data : null;

  return <Screen workspace header={<BrandedTopBar>
      <TextAction icon="back" label="Purchase orders" onPress={() => router.canGoBack() ? router.back() : router.replace('/projects/publishing')} />
    </BrandedTopBar>}>
    <View style={styles.content}>
      {result.kind === 'loading' ? <Text accessibilityLiveRegion="polite" style={type.caption}>Loading purchase order…</Text> : null}
      {result.kind === 'error' ? <OrderError code={result.code} reload={reload} /> : null}
      {detail ? <Phase>
        <View style={styles.heading}>
          <Text style={type.eyebrow}>{detail.item.customer}</Text>
          <Text accessibilityRole="header" style={type.title}>{detail.item.reference}</Text>
          {detail.item.status ? <Text style={type.body}>{detail.item.status}</Text> : null}
        </View>
        <WorkspaceTabs labels={tabs} index={pane.index} onSelect={(index) => setPane((current) => index === current.index
          ? current : { index, shift: 16 * Math.sign(index - current.index) })} />
        <Phase key={pane.index} shift={pane.shift}>
          {pane.index === 0 ? <>
            {canManage ? <TextAction label="Open in Orders and collections" testID="publishing-open-order"
              onPress={() => router.push({ pathname: '/orders', params: { id: String(orderId) } })} /> : null}
            <DetailRecord rows={[
              ['Purchase order number', detail.item.number], ['Purchase date', detail.item.date], ['Product suite', detail.item.suite],
              ['Product tool', detail.item.tool], ['Product license', detail.item.license], ['Payment terms', detail.item.paymentTerms],
              ['Form C status', detail.item.formStatus],
            ]} />
            {detail.item.projectId ? <Action label="Open project workspace" secondary
              onPress={() => router.push({ pathname: '/projects/[id]', params: { id: String(detail.item.projectId) } })} /> : null}
          </> : null}
          {pane.index === 1 ? detail.formC ? <PublishedFormC form={detail.formC} /> : <Text style={type.body}>No Form C is linked to this order.</Text> : null}
          {pane.index === 2 ? <PublishedOrderTasks orderId={orderId} /> : null}
          {pane.index === 3 ? <ProjectAttachmentPanel target={{ scope: 'purchase-order', id: orderId }} /> : null}
        </Phase>
      </Phase> : null}
    </View>
  </Screen>;
}

function OrderError({ code, reload }: { code?: AuthError['code']; reload: () => void }) {
  const unavailable = code === 'forbidden' || code === 'not-found';
  return <>
    <FormMessage message={unavailable ? 'This purchase order is unavailable to your account.' : 'Couldn’t load this purchase order.'} />
    {unavailable ? null : <TextAction label="Try again" onPress={reload} />}
  </>;
}

const useStyles = createThemedStyles((color) => ({
  content: { marginTop: 12, gap: 16 },
  heading: { gap: 8 },
}));
