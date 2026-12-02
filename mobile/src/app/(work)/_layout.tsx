import { Tabs } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { frontendPreview } from '../../scm/auth-config';
import { useSession } from '../../scm/session';
import { canOpenSales } from '../../scm/sales-contract';
import { canOpenOrders } from '../../scm/orders-contract';
import { canOpenSpecialist } from '../../scm/specialist-contract';
import { taskActivityRead } from '../../scm/task-register';
import { hasServiceTab } from '../../scm/workspace-contract';
import { isManagingDirector } from '../../scm/md-home';
import { hasNativeGlass, NativeTabBar } from '../../ui/Glass';
import { Icon } from '../../ui/Primitives';
import { useReducedMotion } from '../../ui/motion';
import { usePalette } from '../../ui/theme';

export default function WorkLayout() {
  const color = usePalette();
  const { state } = useSession();
  const reduced = useReducedMotion();
  if (state.kind !== 'active') return null;
  const { capabilities, role } = state.session.identity;
  const canOpenWork = capabilities.includes('tasks.assigned-by-me') || capabilities.includes(taskActivityRead) || canOpenSpecialist(capabilities);
  const canOpenCommercial = canOpenSales(capabilities) || canOpenOrders(capabilities);
  const canOpenService = hasServiceTab(role);
  const canOpenMdHome = isManagingDirector(role);
  if (hasNativeGlass()) {
    return <NativeTabBar.Provider value>
      <NativeTabs tintColor={color.blue} minimizeBehavior={reduced ? 'never' : 'onScrollDown'}>
      <NativeTabs.Trigger name="md-home" disableAutomaticContentInsets hidden={!canOpenMdHome} testID="tab-md-home">
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="projects" disableAutomaticContentInsets hidden={!capabilities.includes('projects.read')} testID="tab-projects">
        <NativeTabs.Trigger.Icon sf={{ default: 'folder', selected: 'folder.fill' }} />
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="tasks" disableAutomaticContentInsets hidden={!canOpenWork} testID="tab-work">
        <NativeTabs.Trigger.Icon sf={{ default: 'checklist', selected: 'checklist.checked' }} />
        <NativeTabs.Trigger.Label>My work</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="sales" disableAutomaticContentInsets hidden={!canOpenCommercial} testID="tab-sales">
        <NativeTabs.Trigger.Icon sf={{ default: 'briefcase', selected: 'briefcase.fill' }} />
        <NativeTabs.Trigger.Label>Sales</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="workspace" disableAutomaticContentInsets hidden={!canOpenService} testID="tab-service">
        <NativeTabs.Trigger.Icon sf="headphones" />
        <NativeTabs.Trigger.Label>Service</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile" disableAutomaticContentInsets testID="tab-profile">
        <NativeTabs.Trigger.Icon sf={{ default: 'person.crop.circle', selected: 'person.crop.circle.fill' }} />
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      </NativeTabs>
    </NativeTabBar.Provider>;
  }
  return <View style={{ flex: 1 }}>
    <Tabs safeAreaInsets={frontendPreview ? { bottom: 0 } : undefined} screenOptions={{
    headerShown: false,
    animation: reduced ? 'none' : 'fade',
    tabBarActiveTintColor: color.blue,
    tabBarInactiveTintColor: color.subtle,
    tabBarStyle: { backgroundColor: color.panel, borderTopColor: color.edge },
    tabBarLabelStyle: { fontWeight: '600' },
    sceneStyle: { backgroundColor: color.base },
  }}>
    <Tabs.Protected guard={canOpenMdHome}>
      <Tabs.Screen name="md-home" options={{ title: 'Home', tabBarButtonTestID: 'tab-md-home',
        tabBarIcon: ({ color }) => <Icon name="home" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Protected guard={capabilities.includes('projects.read')}>
      <Tabs.Screen name="projects" options={{ title: 'Projects', tabBarIcon: ({ color }) => <Icon name="projects" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Protected guard={canOpenWork}>
      <Tabs.Screen name="tasks" options={{ title: 'My work', tabBarButtonTestID: 'tab-work',
        tabBarIcon: ({ color }) => <Icon name="work" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Protected guard={canOpenCommercial}>
      <Tabs.Screen name="sales" options={{ title: 'Sales', tabBarButtonTestID: 'tab-sales',
        tabBarIcon: ({ color }) => <Icon name="briefcase" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Protected guard={canOpenService}>
      <Tabs.Screen name="workspace" options={{ title: 'Service', tabBarButtonTestID: 'tab-service',
        tabBarIcon: ({ color }) => <Icon name="service" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarButtonTestID: 'tab-profile',
      tabBarIcon: ({ color }) => <Icon name="profile" tint={color} size={23} /> }} />
    </Tabs>
    {frontendPreview ? <SafeAreaView edges={['bottom']} style={{ backgroundColor: color.raised, paddingHorizontal: 16, paddingTop: 8 }}>
      <Text style={{ color: color.subtle, fontSize: 12, textAlign: 'center' }}>Frontend preview · Sample data · Resets on reload</Text>
    </SafeAreaView> : null}
  </View>;
}
