import { Redirect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { Animated, Text, View } from 'react-native';
import { useSession } from '../state/session';
import { canOpenSpecialist } from '../domain/future/specialist-contract';
import { canOpenSales } from '../domain/future/sales-contract';
import { canOpenOrders } from '../domain/future/orders-contract';
import { taskActivityRead } from '../domain/tasks/task-register';
import { assignedByMe, assignedToMe } from '../domain/tasks/work-queues';
import { teamAccess } from '../domain/projects/team-contract';
import { hasServiceTab } from '../domain/helpdesk/workspace-contract';
import { pmsReportScope } from '../domain/auth/capabilities';
import { isManagingDirector } from '../domain/projects/md-home';
import { FormMessage, TextAction } from '../components/reusable/Access';
import { VeloxMark } from '../components/reusable/Brand';
import { Action, Screen, useTypography } from '../components/reusable/Primitives';
import { useArrival } from '../theme/motion';
import { createThemedStyles } from '../theme/theme';

export default function WelcomeScreen() {
  const styles = useStyles();
  const type = useTypography();
  const router = useRouter();
  const { state, retryRestore, discardRestore } = useSession();
  const restoreWaiterRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (state.kind !== 'starting' && restoreWaiterRef.current) {
      restoreWaiterRef.current();
      restoreWaiterRef.current = null;
    }
  }, [state.kind]);
  useEffect(() => () => {
    restoreWaiterRef.current?.();
    restoreWaiterRef.current = null;
  }, []);
  const handleRefresh = useCallback(() => new Promise<void>((resolve) => {
    restoreWaiterRef.current?.();
    restoreWaiterRef.current = resolve;
    retryRestore();
  }), [retryRestore]);
  const introduction = useArrival(0, 12);
  const controls = useArrival(95, 12);
  if (state.kind === 'active') {
    const { identity } = state.session;
    const { capabilities, role } = identity;
    if (isManagingDirector(role)) return <Redirect href="/md-home" />;
    return <Redirect href={capabilities.includes('projects.read') ? '/projects'
      : capabilities.includes(assignedByMe) || capabilities.includes(assignedToMe) || capabilities.includes(taskActivityRead)
        || capabilities.includes(teamAccess.directory) || canOpenSpecialist(capabilities) ? '/tasks'
        : canOpenSales(capabilities) || canOpenOrders(capabilities) ? '/sales' : hasServiceTab(role) ? '/workspace' : pmsReportScope(identity) ? '/pms-reports' : '/profile'} />;
  }
  return <Screen onRefresh={handleRefresh}>
    <View style={styles.main}>
      <Animated.View style={[styles.introduction, introduction]}>
        <VeloxMark prominent />
        <Text accessibilityRole="header" style={styles.title}>PMS</Text>
        <Text style={type.body}>Your projects, assigned work, and service incidents in one workspace.</Text>
      </Animated.View>
      <Animated.View style={[styles.controls, controls]}>
        {state.kind === 'restore-unavailable' ? <>
          <FormMessage message="Couldn’t check your saved session. Check your connection and try again." />
          <Action label="Retry session check" icon="refresh" onPress={retryRestore} />
          <TextAction label="Use a different sign-in" onPress={discardRestore} />
        </> : <Action label={state.kind === 'starting' ? 'Checking session…' : 'Sign in'} testID="open-sign-in" busy={state.kind === 'starting'} onPress={() => router.navigate('/sign-in')} />}
        <TextAction label="Check server connection" testID="open-connection" onPress={() => router.navigate('/connection')} />
      </Animated.View>
    </View>
  </Screen>;
}

const useStyles = createThemedStyles((color) => ({
  main: { flexGrow: 1, justifyContent: 'center', paddingVertical: 32, gap: 24 },
  introduction: { gap: 16 }, controls: { gap: 4 },
  title: { color: color.text, fontSize: 42, lineHeight: 49, letterSpacing: -1.2, fontWeight: '700' },
}));
