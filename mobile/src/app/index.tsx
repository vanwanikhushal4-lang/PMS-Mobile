import { Redirect, useRouter } from 'expo-router';
import { Animated, Text, View } from 'react-native';
import { useSession } from '../scm/session';
import { canOpenSpecialist } from '../scm/specialist-contract';
import { canOpenSales } from '../scm/sales-contract';
import { canOpenOrders } from '../scm/orders-contract';
import { taskActivityRead } from '../scm/task-register';
import { hasServiceTab } from '../scm/workspace-contract';
import { isManagingDirector } from '../scm/md-home';
import { FormMessage, TextAction } from '../ui/Access';
import { VeloxMark } from '../ui/Brand';
import { Action, Screen, useTypography } from '../ui/Primitives';
import { useArrival } from '../ui/motion';
import { createThemedStyles } from '../ui/theme';

export default function WelcomeScreen() {
  const styles = useStyles();
  const type = useTypography();
  const router = useRouter();
  const { state, retryRestore, discardRestore } = useSession();
  const introduction = useArrival(0, 12);
  const controls = useArrival(95, 12);
  if (state.kind === 'active') {
    const { capabilities, role } = state.session.identity;
    if (isManagingDirector(role)) return <Redirect href="/md-home" />;
    return <Redirect href={capabilities.includes('projects.read') ? '/projects'
      : capabilities.includes('tasks.assigned-by-me') || capabilities.includes(taskActivityRead) || canOpenSpecialist(capabilities) ? '/tasks'
        : canOpenSales(capabilities) || canOpenOrders(capabilities) ? '/sales' : hasServiceTab(role) ? '/workspace' : '/profile'} />;
  }
  return <Screen>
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
