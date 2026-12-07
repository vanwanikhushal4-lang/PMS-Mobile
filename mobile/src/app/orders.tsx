import { router, useLocalSearchParams } from 'expo-router';
import { canOpenOrders, orderId } from '../domain/future/orders-contract';
import { useSession } from '../state/session';
import { OrderWorkspace } from '../components/features/orders/OrderWorkspace';

export default function OrdersScreen() {
  const { state } = useSession();
  const route = useLocalSearchParams<{ id?: string }>();
  const id = typeof route.id === 'string' && /^[1-9]\d{0,9}$/.test(route.id) && orderId(Number(route.id)) ? Number(route.id) : undefined;
  if (state.kind !== 'active' || !canOpenOrders(state.session.identity.capabilities)) return null;
  return <OrderWorkspace key={id ?? 'list'} initialId={id}
    close={() => router.canGoBack() ? router.back() : router.replace('/sales')} />;
}
