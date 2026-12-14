import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import type { TaskContext } from '../../../domain/tasks/tasks-contract';
import { isManagingDirector } from '../../../domain/projects/md-home';
import { teamAccess, type StaffOption } from '../../../domain/projects/team-contract';
import { StaffingPicker } from '../../../components/features/projects/StaffingPicker';
import { AccessRail, Field, FormMessage, Phase, SearchField, TextAction } from '../../../components/reusable/Access';
import { WorkspaceHeading } from '../../../components/reusable/Brand';
import { CatalogUnavailable, CatalogPageActions, useCatalogPages } from '../../../components/reusable/CatalogPages';
import { Action, DetailRecord, Icon, Screen, useTypography } from '../../../components/reusable/Primitives';
import { createThemedStyles, usePalette } from '../../../theme/theme';

const steps = ['Product', 'Function', 'Details', 'Review'];

export default function CreateProjectScreen() {
  const styles = useStyles();
  const { state } = useSession();
  if (state.kind !== 'active') return null;
  return <Screen keyboard workspace>
    <WorkspaceHeading title="Create project" />
    {state.session.identity.capabilities.includes('projects.create')
      ? <ProjectForm /> : <View style={styles.content}>
        <FormMessage message="Your account doesn’t have access to create projects." />
        <TextAction label="All projects" onPress={close} />
      </View>}
  </Screen>;
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace('/projects');
}

function ProjectForm() {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const { state, expire } = useSession();
  const staffing = state.kind === 'active' && state.session.identity.capabilities.includes(teamAccess.staffing);
  const choosesManager = staffing && state.kind === 'active' && isManagingDirector(state.session.identity.role);
  const [requestKey] = useState(submissionKey);
  const [step, setStep] = useState(0);
  const [shift, setShift] = useState(16);
  const [productInput, setProductInput] = useState('');
  const [productTerm, setProductTerm] = useState('');
  const [functionInput, setFunctionInput] = useState('');
  const [functionTerm, setFunctionTerm] = useState('');
  const productPages = useCatalogPages();
  const functionPages = useCatalogPages();
  const afterContext = productPages.after;
  const afterFunction = functionPages.after;
  const [context, setContext] = useState<TaskContext | null>(null);
  const [functionName, setFunctionName] = useState('');
  const [name, setName] = useState('');
  const [responsibility, setResponsibility] = useState('');
  const [projectManager, setProjectManager] = useState<StaffOption | null>(null);
  const [teamLead, setTeamLead] = useState<StaffOption | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.projectCreateOptions(grant, { query: productTerm || undefined, functionQuery: functionTerm || undefined, afterContext, afterFunction }, signal)
    : Promise.reject(new AuthError('unavailable')), [afterContext, afterFunction, functionTerm, productTerm]);
  const { result, reload } = useProtectedRead(read);

  function go(next: number) {
    Keyboard.dismiss();
    setShift(next > step ? 16 : -16);
    setStep(next);
    setError('');
  }

  function search(value: string) {
    Keyboard.dismiss();
    if (step === 0) { productPages.reset(); setProductTerm(value.trim()); }
    else { functionPages.reset(); setFunctionTerm(value.trim()); }
  }

  async function save() {
    if (!authClient || !context || state.kind !== 'active' || pending.current) return;
    if (staffing && (choosesManager ? !projectManager : !teamLead)) {
      setError('Choose the required project staff before saving.');
      return;
    }
    const { grant } = state;
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    try {
      const project = await authClient.createProject(grant, {
        context, name: name.trim(), function: functionName, responsibility, requestKey,
        projectManagerId: choosesManager ? projectManager?.id : undefined,
        teamLeadId: staffing ? teamLead?.id : undefined,
      }, request.signal);
      if (!request.signal.aborted) router.replace({ pathname: '/projects/[id]', params: { id: String(project.id), created: '1' } });
    } catch (failure) {
      if (request.signal.aborted) return;
      const code = failure instanceof AuthError ? failure.code : null;
      setUncertain(code === 'transport' || code === 'unavailable' || code === 'bad-response');
      if (code === 'expired') expire(grant.sessionToken);
      else if (code === 'project-context-unavailable') {
        setContext(null);
        productPages.reset();
        go(0);
        setError('Your account can no longer use that customer and product combination.');
        reload();
      } else if (code === 'project-function-unavailable') {
        setFunctionName('');
        functionPages.reset();
        go(1);
        setError('That function is no longer available in SCM. Choose another function.');
        reload();
      } else if (code === 'project-duplicate') {
        go(2);
        setError('That project name is already in use for this customer, product, and function.');
      } else if (code === 'invalid-project-draft') {
        go(2);
        setError(staffing ? 'Check the project details and the selected staff.' : 'Check the project name and responsibility.');
      } else if (code === 'project-request-conflict') {
        setError('This submission may already be saved. Check your projects before creating it again.');
      } else if (code === 'forbidden') {
        setError('Your account can no longer create projects.');
      } else {
        setError('Couldn’t confirm the save. Check the same submission again to recover any saved project.');
      }
    } finally {
      pending.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const input = step === 0 ? productInput : functionInput;
  const term = step === 0 ? productTerm : functionTerm;
  const setInput = step === 0 ? setProductInput : setFunctionInput;
  return <View style={styles.content}>
    <AccessRail labels={steps} index={step} />
    {error ? <FormMessage message={error} /> : null}
    <Phase key={step} shift={shift}>
      {step < 3 && result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading SCM catalog…</Text> : null}
      {step < 3 && result.kind === 'error' ? <>
        <CatalogUnavailable code={result.code} onRetry={reload} />
        {result.code !== 'forbidden' && (afterContext || afterFunction) ? <TextAction label="Back to first choices"
          onPress={() => { productPages.reset(); functionPages.reset(); }} /> : null}
      </> : null}
      {result.kind === 'ready' && step < 2 ? <>
        {result.data.source === 'projects' ? <Text style={type.caption}>Choices from existing projects</Text> : null}
        <SearchField label={step === 0 ? 'Find a customer or product' : 'Find a function'} value={input}
          placeholder={step === 0 ? 'Customer, suite, or tool' : 'Function name'} onChange={setInput} testID="project-catalog-search"
          onSubmit={() => search(input)} onClear={input || term ? () => { setInput(''); search(''); } : undefined} />
        {step === 0 ? <>
          {result.data.contexts.length ? <View style={styles.options}>
            {result.data.contexts.map((item) => <Option key={JSON.stringify(item)} title={item.customer} subtitle={item.suite + ' · ' + item.tool}
              onPress={() => { setContext(item); go(1); }} />)}
          </View> : <Text style={type.body}>{term ? 'No customer or product matches your search.' : 'Your account has no available customer and product combinations.'}</Text>}
          <CatalogPageActions pages={productPages} next={result.data.nextContext} more={result.data.moreContexts}
            searchHint="Search by customer, suite, or tool to narrow the list." />
        </> : <>
          {result.data.functions.length ? <View style={styles.options}>
            {result.data.functions.map((item) => <Option key={item} title={item} onPress={() => { setFunctionName(item); go(2); }} />)}
          </View> : <Text style={type.body}>{term ? 'No functions match your search.' : 'SCM has no configured project functions.'}</Text>}
          <CatalogPageActions pages={functionPages} next={result.data.nextFunction} more={result.data.moreFunctions}
            searchHint="Search by function to narrow the list." />
        </>}
      </> : null}
      {result.kind === 'ready' && step === 2 ? <>
        <Field label="Project name" value={name} onChangeText={setName} maxLength={120} autoCapitalize="sentences" testID="project-create-name" />
        <View style={styles.choices}>
          <Text accessibilityRole="header" style={styles.label}>Responsibility</Text>
          {!result.data.responsibilities.length ? <Text style={type.body}>No responsibilities are available.</Text> : null}
          {result.data.responsibilities.map((item) => <Pressable key={item} accessibilityRole="radio"
            accessibilityState={{ checked: item === responsibility }} onPress={() => setResponsibility(item)}
            style={({ pressed }) => [styles.choice, item === responsibility && styles.active, pressed && styles.pressed]}>
            <Text style={[type.body, styles.copy]}>{item}</Text>
            {item === responsibility ? <Icon name="check" tint={color.blue} /> : null}
          </Pressable>)}
        </View>
        {choosesManager ? <StaffingPicker role="manager" selected={projectManager} onChange={(employee) => {
          setProjectManager(employee);
          setTeamLead(null);
        }} /> : null}
        {staffing && (!choosesManager || projectManager) ? <StaffingPicker role="lead" selected={teamLead}
          projectManagerId={projectManager?.id} onChange={setTeamLead} /> : null}
        <Action label="Review project" testID="project-create-review" onPress={() => {
          if (!name.trim() || !responsibility) setError('Enter a project name and choose who’s responsible.');
          else if (choosesManager && !projectManager) setError('Choose a Project Manager.');
          else if (staffing && !choosesManager && !teamLead) setError('Choose a Team Lead.');
          else go(3);
        }} />
      </> : null}
      {step === 3 && context ? <>
        <Text accessibilityRole="header" style={type.title}>{name.trim()}</Text>
        <DetailRecord rows={[
          ['Customer', context.customer], ['Product suite', context.suite], ['Product tool', context.tool],
          ['Function', functionName], ['Responsibility', responsibility],
          ...(choosesManager && projectManager ? [['Project Manager', projectManager.name] as const] : []),
          ...(staffing ? [['Team Lead', teamLead?.name ?? 'To be assigned by the Project Manager'] as const] : []),
        ]} />
        <Action label={busy ? 'Saving project…' : uncertain ? 'Check project save' : 'Create project'} icon="check" busy={busy}
          testID="project-create-submit" onPress={() => void save()} />
      </> : null}
      {step > 0 && !uncertain ? <TextAction label={'Back to ' + steps[step - 1].toLowerCase()} disabled={busy} onPress={() => go(step - 1)} /> : null}
      <TextAction label="Cancel" disabled={busy} onPress={close} />
    </Phase>
  </View>;
}

function Option({ title, subtitle, onPress }: { title: string; subtitle?: string; onPress: () => void }) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.option, pressed && styles.pressed]}>
    <View style={styles.copy}>
      <Text style={styles.label}>{title}</Text>
      {subtitle ? <Text style={type.caption}>{subtitle}</Text> : null}
    </View>
    <Icon name="arrow" size={16} tint={color.blue} />
  </Pressable>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 20, marginTop: 16 },
  options: { borderWidth: 1, borderColor: color.edge, borderRadius: 8, overflow: 'hidden', backgroundColor: color.panel },
  option: { minHeight: 60, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.edge },
  label: { color: color.text, fontSize: 16, fontWeight: '600' },
  copy: { flex: 1, gap: 4 },
  choices: { gap: 8 },
  choice: { minHeight: 48, padding: 12, flexDirection: 'row', alignItems: 'center',
    borderWidth: 1, borderColor: color.edge, borderRadius: 8, backgroundColor: color.panel },
  active: { backgroundColor: color.raised, borderColor: color.blue },
  pressed: { opacity: 0.76 },
}));
