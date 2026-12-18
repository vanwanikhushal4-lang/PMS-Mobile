import { Tabs, usePathname } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';
import { View } from 'react-native';

import { useSession } from '../../state/session';
import { canOpenSales } from '../../domain/future/sales-contract';
import { canOpenOrders } from '../../domain/future/orders-contract';
import { canOpenSpecialist } from '../../domain/future/specialist-contract';
import { taskActivityRead } from '../../domain/tasks/task-register';
import { assignedByMe, assignedToMe } from '../../domain/tasks/work-queues';
import { teamAccess } from '../../domain/projects/team-contract';
import { canReadDirectReports } from '../../domain/tasks/tasks-contract';
import { hasServiceTab } from '../../domain/helpdesk/workspace-contract';
import { isAdminRole } from '../../domain/auth/capabilities';
import { isManagingDirector } from '../../domain/projects/md-home';
import { hasNativeGlass, TabBarMode } from '../../components/reusable/Glass';
import { Icon } from '../../components/reusable/Primitives';
import { useReducedMotion } from '../../theme/motion';
import { usePalette } from '../../theme/theme';

const profileTabSymbol = { default: 'person.crop.circle', selected: 'person.crop.circle.fill' } as const;

export default function WorkLayout() {
  const color = usePalette();
  const { state } = useSession();
  const reduced = useReducedMotion();
  const pathname = usePathname();
  const projectSubpage = pathname.startsWith('/projects/');
  if (state.kind !== 'active') return null;
  const { capabilities, role } = state.session.identity;
  const canOpenWork = capabilities.includes(assignedByMe) || capabilities.includes(assignedToMe) || capabilities.includes(taskActivityRead)
    || canOpenSpecialist(capabilities) || canReadDirectReports(role, capabilities) || capabilities.includes('tasks.completion.review')
    || capabilities.includes(teamAccess.directory);
  const canOpenCommercial = canOpenSales(capabilities) || canOpenOrders(capabilities);
  const canOpenService = hasServiceTab(role);
  const canOpenMdHome = isManagingDirector(role);
  const canOpenPmsReports = isAdminRole(role) || capabilities.includes('pms.reports.read');
  const workTabLabel = canOpenMdHome ? 'Team' : 'My work';
  if (hasNativeGlass()) {
    return <TabBarMode.Provider value={projectSubpage ? 'hidden' : 'native'}>
      <NativeTabs tintColor={color.blue} hidden={projectSubpage} disableHiddenAnimation={reduced}
        minimizeBehavior={reduced ? 'never' : 'onScrollDown'}>
      <NativeTabs.Trigger name="md-home" disableAutomaticContentInsets hidden={!canOpenMdHome} testID="tab-md-home">
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="projects" disableAutomaticContentInsets hidden={!capabilities.includes('projects.read')} testID="tab-projects">
        <NativeTabs.Trigger.Icon sf={{ default: 'folder', selected: 'folder.fill' }} />
        <NativeTabs.Trigger.Label>Projects</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="tasks" disableAutomaticContentInsets hidden={!canOpenWork} testID="tab-work">
        <NativeTabs.Trigger.Icon sf={canOpenMdHome ? profileTabSymbol : { default: 'checklist', selected: 'checklist.checked' }} />
        <NativeTabs.Trigger.Label>{workTabLabel}</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="sales" disableAutomaticContentInsets hidden={!canOpenCommercial} testID="tab-sales">
        <NativeTabs.Trigger.Icon sf={{ default: 'briefcase', selected: 'briefcase.fill' }} />
        <NativeTabs.Trigger.Label>Sales</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="workspace" disableAutomaticContentInsets hidden={!canOpenService} testID="tab-service">
        <NativeTabs.Trigger.Icon sf="headphones" />
        <NativeTabs.Trigger.Label>Service</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="pms-reports" disableAutomaticContentInsets hidden={!canOpenPmsReports} testID="tab-pms-reports">
        <NativeTabs.Trigger.Icon sf={{ default: 'chart.bar', selected: 'chart.bar.fill' }} />
        <NativeTabs.Trigger.Label>Reports</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile" disableAutomaticContentInsets testID="tab-profile">
        <NativeTabs.Trigger.Icon sf={profileTabSymbol} />
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      </NativeTabs>
    </TabBarMode.Provider>;
  }
  return <TabBarMode.Provider value={projectSubpage ? 'hidden' : 'inline'}><View style={{ flex: 1 }}>
    <Tabs screenOptions={{
    headerShown: false,
    animation: reduced ? 'none' : 'fade',
    tabBarActiveTintColor: color.blue,
    tabBarInactiveTintColor: color.subtle,
    tabBarHideOnKeyboard: true,
    tabBarStyle: { backgroundColor: color.panel, borderTopColor: color.edge, display: projectSubpage ? 'none' : 'flex' },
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
      <Tabs.Screen name="tasks" options={{ title: workTabLabel, tabBarButtonTestID: 'tab-work',
        tabBarIcon: ({ color }) => <Icon name={canOpenMdHome ? 'profile' : 'work'} tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Protected guard={canOpenCommercial}>
      <Tabs.Screen name="sales" options={{ title: 'Sales', tabBarButtonTestID: 'tab-sales',
        tabBarIcon: ({ color }) => <Icon name="briefcase" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Protected guard={canOpenService}>
      <Tabs.Screen name="workspace" options={{ title: 'Service', tabBarButtonTestID: 'tab-service',
        tabBarIcon: ({ color }) => <Icon name="service" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Protected guard={canOpenPmsReports}>
      <Tabs.Screen name="pms-reports" options={{ title: 'Reports', tabBarButtonTestID: 'tab-pms-reports',
        tabBarIcon: ({ color }) => <Icon name="reports" tint={color} size={23} /> }} />
    </Tabs.Protected>
    <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarButtonTestID: 'tab-profile',
      tabBarIcon: ({ color }) => <Icon name="profile" tint={color} size={23} /> }} />
    </Tabs>
  </View></TabBarMode.Provider>;
}
