import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View, type ScrollView } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { submissionKey } from '../../../domain/common/parsers';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import { useSession } from '../../../state/session';
import { isManagingDirector } from '../../../domain/projects/md-home';
import { teamAccess, type StaffOption } from '../../../domain/projects/team-contract';
import { StaffingPicker } from '../../../components/features/projects/StaffingPicker';
import { AccessRail, Field, FormMessage, Phase, SearchField, TextAction } from '../../../components/reusable/Access';
import { WorkspaceHeading, WorkspaceNavigation } from '../../../components/reusable/Brand';
import { CatalogUnavailable, CatalogPageActions, useCatalogPages } from '../../../components/reusable/CatalogPages';
import { Action, DetailRecord, Icon, Screen, useTypography } from '../../../components/reusable/Primitives';
import { createThemedStyles, usePalette } from '../../../theme/theme';

const pickers = [
  { field: 'suites', label: 'Product Suite', search: 'Find a product suite', empty: 'No product suites are available.' },
  { field: 'tools', label: 'Product Tool', search: 'Find a product tool', empty: 'No tools are available for this suite.' },
  { field: 'customers', label: 'Customer', search: 'Find a customer', empty: 'No customers are available.' },
  { field: 'functions', label: 'Function', search: 'Find a function', empty: 'No project functions are available.' },
] as const;
const steps = [...pickers.map(({ label }) => label), 'Details', 'Review'];
const detailsStep = pickers.length;
const reviewStep = detailsStep + 1;

export default function CreateProjectScreen() {
  const { state } = useSession();
  if (state.kind !== 'active') return null;
  if (state.session.identity.capabilities.includes('projects.create')) return <ProjectForm />;
  return <Screen workspace header={<>
    <TextAction label="Projects" icon="back" onPress={close} />
    <WorkspaceHeading title="Create project" />
  </>}>
    <FormMessage message="Your account doesn’t have access to create projects." />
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
  const [input, setInput] = useState('');
  const [term, setTerm] = useState('');
  const pages = useCatalogPages();
  const { after } = pages;
  const [suite, setSuite] = useState('');
  const [tool, setTool] = useState('');
  const [customer, setCustomer] = useState('');
  const [functionName, setFunctionName] = useState('');
  const [name, setName] = useState('');
  const [responsibility, setResponsibility] = useState('');
  const [projectManager, setProjectManager] = useState<StaffOption | null>(null);
  const [teamLead, setTeamLead] = useState<StaffOption | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const picker = pickers[step];
  const field = picker?.field ?? 'responsibilities';
  const toolSuite = field === 'tools' ? suite : undefined;
  const selected = [suite, tool, customer, functionName][step];
  const read = useCallback((grant: Grant, signal: AbortSignal) => authClient
    ? authClient.projectCreateChoices(grant, { field, suite: toolSuite, query: term, after }, signal)
    : Promise.reject(new AuthError('unavailable')), [after, field, term, toolSuite]);
  const { result, reload } = useProtectedRead(read);

  function resetScroll() {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  }

  function go(next: number) {
    Keyboard.dismiss();
    resetScroll();
    setInput('');
    setTerm('');
    pages.reset();
    setShift(next > step ? 16 : -16);
    setStep(next);
    setError('');
  }

  function search(value: string) {
    Keyboard.dismiss();
    resetScroll();
    pages.reset();
    setTerm(value.trim());
  }

  function choose(item: string) {
    switch (field) {
      case 'suites':
        if (item !== suite) setTool('');
        setSuite(item);
        break;
      case 'tools': setTool(item); break;
      case 'customers': setCustomer(item); break;
      case 'functions': setFunctionName(item); break;
      default: return;
    }
    go(step + 1);
  }

  async function save() {
    if (!authClient || !suite || !tool || !customer || !functionName || state.kind !== 'active' || pending.current) return;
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
        context: { suite, tool, customer }, name: name.trim(), function: functionName, responsibility, requestKey,
        projectManagerId: choosesManager ? projectManager?.id : undefined,
        teamLeadId: staffing ? teamLead?.id : undefined,
      }, request.signal);
      if (!request.signal.aborted) router.replace({ pathname: '/projects/[id]', params: { id: String(project.id), created: '1' } });
    } catch (failure) {
      if (request.signal.aborted) return;
      resetScroll();
      const code = failure instanceof AuthError ? failure.code : null;
      setUncertain(code === 'transport' || code === 'unavailable' || code === 'bad-response');
      if (code === 'expired') expire(grant.sessionToken);
      else if (code === 'project-context-unavailable') {
        setSuite('');
        setTool('');
        setCustomer('');
        go(0);
        setError('Your account can no longer use that customer and product combination.');
        reload();
      } else if (code === 'project-function-unavailable') {
        setFunctionName('');
        go(3);
        setError('That function is no longer available in SCM. Choose another function.');
        reload();
      } else if (code === 'project-duplicate') {
        go(detailsStep);
        setError('That project name is already in use for this customer, product, and function.');
      } else if (code === 'invalid-project-draft') {
        go(detailsStep);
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

  function review() {
    resetScroll();
    if (!name.trim() || !responsibility) setError('Enter a project name and choose who’s responsible.');
    else if (choosesManager && !projectManager) setError('Choose a Project Manager.');
    else if (staffing && !choosesManager && !teamLead) setError('Choose a Team Lead.');
    else go(reviewStep);
  }

  return <Screen keyboard workspace scrollRef={scrollRef} header={<>
    <WorkspaceNavigation trailing={<TextAction label="Cancel" disabled={busy} testID="project-create-cancel" onPress={close} />}>
      {step > 0 && !uncertain ? <TextAction label={steps[step - 1]} icon="back"
        accessibilityLabel={'Back to ' + steps[step - 1]} testID="project-create-back" disabled={busy} onPress={() => go(step - 1)} /> : null}
    </WorkspaceNavigation>
    <WorkspaceHeading title="Create project" />
    <AccessRail labels={steps} index={step} />
  </>} footer={step === reviewStep
    ? <Action label={busy ? 'Saving project…' : uncertain ? 'Check project save' : 'Create project'} icon="check" busy={busy}
      testID="project-create-submit" onPress={() => void save()} />
    : step === detailsStep && result.kind === 'ready'
      ? <Action label="Review project" testID="project-create-review" onPress={review} /> : undefined}>
    <View style={styles.content}>
      {error ? <FormMessage message={error} /> : null}
      <Phase key={step} shift={shift}>
        {field === 'tools' ? <Text style={type.caption}>{suite}</Text> : null}
        {step < reviewStep && result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading choices…</Text> : null}
        {step < reviewStep && result.kind === 'error' ? <>
          <CatalogUnavailable code={result.code} onRetry={reload} />
          {result.code !== 'forbidden' && after ? <TextAction label="Back to first choices" onPress={pages.reset} /> : null}
        </> : null}
        {result.kind === 'ready' && picker ? <>
          {result.data.source === 'projects' ? <Text style={type.caption}>Choices from existing projects</Text> : null}
          <SearchField label={picker.search} value={input} placeholder={picker.label} onChange={setInput} testID="project-catalog-search"
            onSubmit={() => search(input)} onClear={input || term ? () => { setInput(''); search(''); } : undefined} />
          {result.data.items.length ? <View style={styles.options}>
            {result.data.items.map((item) => <Option key={item} title={item} selected={selected === item} onPress={() => choose(item)} />)}
          </View> : <Text style={type.body}>{term ? 'No choices match your search.' : picker.empty}</Text>}
          <CatalogPageActions pages={pages} next={result.data.next} more={result.data.more}
            searchHint="Use search to narrow the list." onChange={resetScroll} />
        </> : null}
        {result.kind === 'ready' && step === detailsStep ? <>
          <Field label="Project name" value={name} onChangeText={setName} maxLength={120} autoCapitalize="sentences" testID="project-create-name" />
          <View style={styles.choices}>
            <Text accessibilityRole="header" style={styles.label}>Responsibility</Text>
            {!result.data.items.length ? <Text style={type.body}>No responsibilities are available.</Text> : null}
            <View style={styles.choiceGrid} accessibilityRole="radiogroup" accessibilityLabel="Responsibility">
              {result.data.items.map((item) => <Pressable key={item} accessibilityRole="radio"
                accessibilityState={{ checked: item === responsibility }} onPress={() => setResponsibility(item)}
                style={({ pressed }) => [styles.choice, item === responsibility && styles.active, pressed && styles.pressed]}>
                <Text style={styles.choiceLabel}>{item}</Text>
                {item === responsibility ? <Icon name="check" tint={color.blue} size={16} /> : null}
              </Pressable>)}
            </View>
          </View>
          {choosesManager ? <StaffingPicker role="manager" selected={projectManager} onChange={(employee) => {
              if (employee?.id !== projectManager?.id) setTeamLead(null);
            setProjectManager(employee);
          }} /> : null}
          {staffing && (!choosesManager || projectManager) ? <StaffingPicker role="lead" selected={teamLead}
            projectManagerId={projectManager?.id} onChange={setTeamLead} /> : null}
        </> : null}
        {step === reviewStep ? <>
          <Text accessibilityRole="header" style={type.title}>{name.trim()}</Text>
          <DetailRecord rows={[
            ['Product Suite', suite], ['Product Tool', tool], ['Customer', customer],
            ['Function', functionName], ['Responsibility', responsibility],
            ...(choosesManager && projectManager ? [['Project Manager', projectManager.name] as const] : []),
            ...(staffing ? [['Team Lead', teamLead?.name ?? 'To be assigned by the Project Manager'] as const] : []),
          ]} />
        </> : null}
      </Phase>
    </View>
  </Screen>;
}

function Option({ title, selected, onPress }: { title: string; selected: boolean; onPress: () => void }) {
  const color = usePalette();
  const styles = useStyles();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.option, selected && styles.selectedOption, pressed && styles.pressed]}>
    <Text style={[styles.label, styles.copy]}>{title}</Text>
    <Icon name={selected ? 'check' : 'arrow'} size={16} tint={color.blue} />
  </Pressable>;
}

const useStyles = createThemedStyles((color) => ({
  content: { gap: 16, paddingTop: 6 },
  options: { borderWidth: 1, borderColor: color.edge, borderRadius: 8, overflow: 'hidden', backgroundColor: color.panel },
  option: { minHeight: 60, padding: 12, flexDirection: 'row', alignItems: 'center', gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.edge },
  label: { color: color.text, fontSize: 16, fontWeight: '600' },
  copy: { flex: 1 },
  selectedOption: { backgroundColor: color.raised },
  choices: { gap: 8 },
  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 44, maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 6,
    borderWidth: 1, borderColor: color.edge, borderRadius: 8, backgroundColor: color.panel },
  choiceLabel: { color: color.text, fontSize: 15, flexShrink: 1 },
  active: { backgroundColor: color.raised, borderColor: color.blue },
  pressed: { opacity: 0.76 },
}));
