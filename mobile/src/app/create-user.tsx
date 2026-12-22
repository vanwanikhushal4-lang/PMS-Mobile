import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { canCreateUsers, isAdminRole } from '../domain/auth/capabilities';
import { AuthError } from '../domain/errors';
import {
  SIDEBAR_SCOPE_OPTIONS,
  USER_ROLE_PRESETS,
  validateCreateUserDraft,
  type CreatedUser,
  type CreateUserDraft,
} from '../domain/users/create-user-contract';
import { apiClient } from '../services/api/client';
import { useSession } from '../state/session';
import { createThemedStyles, usePalette } from '../theme/theme';
import { Field, FormMessage, Phase, TextAction } from '../components/reusable/Access';
import { BrandedTopBar } from '../components/reusable/Brand';
import { Action, DetailRecord, Icon, Screen, useTypography } from '../components/reusable/Primitives';

function errorMessage(code: AuthError['code'] | undefined): string {
  switch (code) {
    case 'user-conflict': return 'A user with this username or email already exists.';
    case 'invalid-user': return 'Check the user details and try again.';
    case 'forbidden': return 'Your account does not have permission to create users.';
    case 'not-found': return 'The user creation endpoint is unavailable on this server.';
    case 'rate-limited': return 'Too many attempts. Wait a moment before trying again.';
    case 'unavailable': return 'The user service is unavailable right now.';
    default: return 'Couldn’t create the user account. Check your connection and try again.';
  }
}

export default function CreateUserScreen() {
  const { state, expire } = useSession();
  if (state.kind !== 'active') return null;
  const { role, capabilities, companyName } = state.session.identity;
  if (!canCreateUsers(role) && !capabilities.includes('users.create')) return null;
  const isAdmin = isAdminRole(role);
  return <CreateUserForm
    key={state.grant.sessionToken}
    isAdmin={isAdmin}
    defaultCompany={companyName}
    grant={state.grant}
    expire={expire}
  />;
}

function CreateUserForm({ isAdmin, defaultCompany, grant, expire }: {
  isAdmin: boolean;
  defaultCompany: string;
  grant: { sessionToken: string; expiresAt: number };
  expire: (token: string) => void;
}) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('Developer');
  const [company, setCompany] = useState(defaultCompany);
  const [department, setDepartment] = useState('Development');
  const [designation, setDesignation] = useState('Developer');
  const [sidebarScopes, setSidebarScopes] = useState<string[]>(['Home', 'PMS']);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<CreatedUser | null>(null);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current = null;
  }, []);

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/profile');
  }, []);

  function toggleScope(scope: string) {
    setSidebarScopes((current) => current.includes(scope)
      ? current.filter((item) => item !== scope)
      : [...current, scope]);
  }

  function resetForm() {
    setFirstName('');
    setLastName('');
    setUsername('');
    setEmail('');
    setRole('Developer');
    setCompany(defaultCompany);
    setDepartment('Development');
    setDesignation('Developer');
    setSidebarScopes(['Home', 'PMS']);
    setPassword('');
    setConfirmPassword('');
    setError('');
    setCreated(null);
  }

  async function submit() {
    if (!apiClient || busy || pending.current) return;
    const draft: CreateUserDraft = {
      firstName,
      lastName,
      username,
      email,
      password,
      confirmPassword,
      role,
      company,
      ...(isAdmin ? { department, designation, sidebarScopes } : {}),
    };
    const problem = validateCreateUserDraft(draft, isAdmin);
    if (problem) {
      setError(problem);
      return;
    }
    Keyboard.dismiss();
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    try {
      const user = isAdmin
        ? await apiClient.createAdminUser(grant, draft, request.signal)
        : await apiClient.createDirectoryUser(grant, draft, request.signal);
      if (!request.signal.aborted) {
        setPassword('');
        setConfirmPassword('');
        setCreated(user);
      }
    } catch (failure) {
      if (request.signal.aborted) return;
      const code = failure instanceof AuthError ? failure.code : undefined;
      if (code === 'expired') expire(grant.sessionToken);
      else setError(errorMessage(code));
    } finally {
      if (pending.current === request) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return <Screen workspace keyboard header={<BrandedTopBar>
    <TextAction icon="back" label="Back" disabled={busy} onPress={back} testID="create-user-back" />
  </BrandedTopBar>}>
    <View style={styles.content}>
      <Text accessibilityRole="header" style={type.title}>Create user account</Text>
      <Text style={type.caption}>
        {isAdmin ? 'Using Admin user endpoint (/api/mobile/admin/users)' : 'Using directory user endpoint (/api/mobile/users)'}
      </Text>

      {created ? <Phase shift={12}>
        <Text accessibilityLiveRegion="polite" style={styles.success}>User account created</Text>
        <DetailRecord rows={[
          ...(created.id !== null ? [['Employee ID', String(created.id)] as const] : []),
          ['Username', created.username],
          ['Full name', created.fullname],
          ['Email', created.email],
          ['Role', created.role],
          ['Company', created.company],
          ...(isAdmin ? [
            ['Department', created.department] as const,
            ['Designation', created.designation] as const,
            ['Sidebar scopes', created.sidebarScopes.join(', ')] as const,
          ] : []),
        ]} selectable />
        <Text style={type.caption}>
          For PMS hierarchy or task completion flows, verify ACTIVE_STATUS is enabled (and REPORTING_TO_MANAGER is linked if needed) for this user.
        </Text>
        <View style={styles.actions}>
          <Action label="Create another user" testID="create-user-again" onPress={resetForm} />
          <Action label="Done" secondary testID="create-user-done" onPress={back} />
        </View>
      </Phase> : <Phase shift={10}>
        <View style={styles.group}>
          <Field label="First name" value={firstName} onChangeText={setFirstName} editable={!busy}
            autoCapitalize="words" maxLength={80} testID="create-user-first-name" />
          <Field label="Last name" value={lastName} onChangeText={setLastName} editable={!busy}
            autoCapitalize="words" maxLength={80} testID="create-user-last-name" />
          <Field label="Username" value={username} onChangeText={setUsername} editable={!busy}
            autoCapitalize="none" maxLength={100} testID="create-user-username" />
          <Field label="Email" value={email} onChangeText={setEmail} editable={!busy}
            keyboardType="email-address" autoComplete="email" autoCapitalize="none" maxLength={160} testID="create-user-email" />
        </View>

        <View style={styles.section}>
          <Text style={styles.label}>Role</Text>
          <View style={styles.chips}>
            {USER_ROLE_PRESETS.map((option) => {
              const selected = role.trim().toLowerCase() === option.toLowerCase();
              return <Pressable key={option} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: busy }}
                disabled={busy} onPress={() => {
                  setRole(option);
                  if (isAdmin) setDesignation(option);
                }}
                style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}>
                <Text style={styles.chipLabel}>{option}</Text>
                {selected ? <Icon name="check" tint={color.blue} size={15} /> : null}
              </Pressable>;
            })}
          </View>
          <Field label={isAdmin ? 'Role type' : 'Role'} value={role} onChangeText={setRole} editable={!busy}
            autoCapitalize="words" maxLength={80} testID="create-user-role" />
        </View>

        <View style={styles.group}>
          <Field label="Company" value={company} onChangeText={setCompany} editable={!busy}
            autoCapitalize="words" maxLength={160} testID="create-user-company" />
          {isAdmin ? <>
            <Field label="Department" value={department} onChangeText={setDepartment} editable={!busy}
              autoCapitalize="words" maxLength={120} testID="create-user-department" />
            <Field label="Designation" value={designation} onChangeText={setDesignation} editable={!busy}
              autoCapitalize="words" maxLength={120} testID="create-user-designation" />
          </> : null}
        </View>

        {isAdmin ? <View style={styles.section}>
          <Text style={styles.label}>Sidebar scopes</Text>
          <View style={styles.chips}>
            {SIDEBAR_SCOPE_OPTIONS.map((scope) => {
              const selected = sidebarScopes.includes(scope);
              return <Pressable key={scope} accessibilityRole="checkbox" accessibilityState={{ checked: selected, disabled: busy }}
                disabled={busy} onPress={() => toggleScope(scope)}
                style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && styles.pressed]}>
                <Text style={styles.chipLabel}>{scope}</Text>
                {selected ? <Icon name="check" tint={color.blue} size={15} /> : null}
              </Pressable>;
            })}
          </View>
        </View> : null}

        <View style={styles.group}>
          <Field label="Password" value={password} onChangeText={setPassword} editable={!busy}
            autoComplete="new-password" secret maxLength={256} testID="create-user-password" />
          <Field label="Confirm password" value={confirmPassword} onChangeText={setConfirmPassword} editable={!busy}
            autoComplete="new-password" secret maxLength={256} onSubmitEditing={() => void submit()} testID="create-user-confirm-password" />
        </View>

        {error ? <FormMessage message={error} /> : null}
        <Action label={busy ? 'Creating user…' : 'Create user account'} busy={busy} icon="check"
          onPress={() => void submit()} testID="create-user-submit" />
      </Phase>}
    </View>
  </Screen>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 18, marginTop: 12 },
  group: { gap: 14 },
  section: { gap: 10 },
  label: { color: color.text, fontSize: 14, fontWeight: '500' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: color.edge,
    backgroundColor: color.panel,
  },
  chipSelected: { borderColor: color.blue, backgroundColor: color.raised },
  chipLabel: { color: color.text, fontSize: 14, fontWeight: '500' },
  pressed: { opacity: 0.78 },
  success: { color: color.success, fontSize: 16, fontWeight: '600' },
  actions: { gap: 10 },
}));
