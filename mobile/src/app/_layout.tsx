import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { GlassProvider } from '../components/reusable/Glass';
import { NetworkLoggerDebugTools } from '../components/reusable/NetworkLoggerDebug';
import { MotionProvider, useReducedMotion } from '../theme/motion';
import { AppAppearanceProvider, useAppAppearance, usePalette } from '../theme/theme';
import { SessionProvider, useSession } from '../state/session';
import { TaskPushNotifications } from '../services/notifications/TaskPushNotifications';
import { canOpenOrders } from '../domain/future/orders-contract';
import { canOpenHelpdesk } from '../domain/helpdesk/helpdesk-contract';
import { canOpenServices } from '../domain/future/service-contract';
import { canOpenAdmin } from '../domain/future/admin-contract';
import { canOpenReports } from '../domain/future/reports-contract';
import { canCreateUsers } from '../domain/auth/capabilities';

function Routes() {
  const { mode } = useAppAppearance();
  const color = usePalette();
  const reduced = useReducedMotion();
  const { state } = useSession();
  const navigationTheme = mode === 'dark' ? DarkTheme : DefaultTheme;
  return <ThemeProvider value={{
    ...navigationTheme,
    colors: {
      background: color.base, card: color.panel, text: color.text,
      border: color.edge, primary: color.blue, notification: color.error,
    },
  }}>
    <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <Stack screenOptions={{
      headerShown: false,
      contentStyle: { backgroundColor: color.base },
      animation: reduced ? 'none' : 'fade_from_bottom',
    }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="connection" />
      <Stack.Protected guard={state.kind === 'signed-out'}><Stack.Screen name="sign-in" /></Stack.Protected>
      <Stack.Protected guard={state.kind === 'active'}>
        <Stack.Screen name="(work)" />
        <Stack.Screen name="task-alerts" />
      </Stack.Protected>
      <Stack.Protected guard={state.kind === 'active' && canOpenOrders(state.session.identity.capabilities)}>
        <Stack.Screen name="orders" />
      </Stack.Protected>
      <Stack.Protected guard={state.kind === 'active' && canOpenHelpdesk(state.session.identity.capabilities)}>
        <Stack.Screen name="helpdesk" />
      </Stack.Protected>
      <Stack.Protected guard={state.kind === 'active' && canOpenServices(state.session.identity.capabilities)}>
        <Stack.Screen name="services" />
      </Stack.Protected>
      <Stack.Protected guard={state.kind === 'active' && canOpenAdmin(state.session.identity.capabilities)}>
        <Stack.Screen name="administration" />
      </Stack.Protected>
      <Stack.Protected guard={state.kind === 'active' && canOpenReports(state.session.identity.capabilities)}>
        <Stack.Screen name="reports" />
      </Stack.Protected>
      <Stack.Protected guard={state.kind === 'active' && (canCreateUsers(state.session.identity.role) || state.session.identity.capabilities.includes('users.create'))}>
        <Stack.Screen name="create-user" />
      </Stack.Protected>
    </Stack>
  </ThemeProvider>;
}

function App() {
  const color = usePalette();
  return <View style={[styles.root, { backgroundColor: color.base }]}>
    <MotionProvider><GlassProvider><SessionProvider><Routes /><TaskPushNotifications /></SessionProvider></GlassProvider></MotionProvider>
    {__DEV__ ? <NetworkLoggerDebugTools /> : null}
  </View>;
}

export default function RootLayout() {
  return <AppAppearanceProvider><App /></AppAppearanceProvider>;
}

const styles = StyleSheet.create({ root: { flex: 1 } });
