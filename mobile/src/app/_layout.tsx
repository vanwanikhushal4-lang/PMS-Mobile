import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { StyleSheet, View } from 'react-native';
import { GlassProvider } from '../ui/Glass';
import { MotionProvider, useReducedMotion } from '../ui/motion';
import { AppAppearanceProvider, useAppAppearance, usePalette } from '../ui/theme';
import { SessionProvider, useSession } from '../scm/session';
import { canOpenOrders } from '../scm/orders-contract';
import { canOpenHelpdesk } from '../scm/helpdesk-contract';
import { canOpenServices } from '../scm/service-contract';
import { canOpenAdmin } from '../scm/admin-contract';
import { canOpenReports } from '../scm/reports-contract';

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
    </Stack>
  </ThemeProvider>;
}

function App() {
  const color = usePalette();
  return <View style={[styles.root, { backgroundColor: color.base }]}>
    <MotionProvider><GlassProvider><SessionProvider><Routes /></SessionProvider></GlassProvider></MotionProvider>
  </View>;
}

export default function RootLayout() {
  return <AppAppearanceProvider><App /></AppAppearanceProvider>;
}

const styles = StyleSheet.create({ root: { flex: 1 } });
