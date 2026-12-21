import { useCallback, useState } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';
import { apiClient as authClient } from '../../../services/api/client';
import { useProtectedRead } from '../../../state/useProtectedRead';
import type { StandaloneTask } from '../../../domain/tasks/tasks-contract';
import { AccessRail, Phase, SearchField, TextAction } from '../../reusable/Access';
import { CatalogUnavailable, CatalogPageActions, useCatalogPages } from '../../reusable/CatalogPages';
import { Action, Icon, useTypography } from '../../reusable/Primitives';
import { TaskAssignmentForm } from './TaskAssignmentForm';
import { createThemedStyles, usePalette } from '../../../theme/theme';

const pickers = [
  { field: 'suites', label: 'Product suite', search: 'Find a product suite', empty: 'No product suites are available.' },
  { field: 'tools', label: 'Product tool', search: 'Find a product tool', empty: 'No tools are available for this suite.' },
  { field: 'customers', label: 'Customer name', search: 'Find a customer', empty: 'No customers are available.' },
] as const;

const steps = [
  'Function & Responsibility',
  'Product Suite',
  'Product Tool',
  'Customer Name',
  'Module & Assignee',
  'Schedule & Details',
] as const;

const backLabels = ['Back to function', 'Back to product suite', 'Back to product tool'] as const;

type StepData =
  | { kind: 'classification'; functions: string[]; responsibilities: string[]; source: 'masters' | 'projects' }
  | { kind: 'catalog'; items: string[]; source: 'masters' | 'projects'; more: boolean; next: string | null };

export function StandaloneTaskForm({ cancel, onDone }: { cancel: () => void; onDone: (id: number) => void }) {
  const color = usePalette();
  const styles = useStyles();
  const type = useTypography();
  const [step, setStep] = useState(0);
  const [shift, setShift] = useState(16);
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const pages = useCatalogPages();
  const { after } = pages;
  const [functionName, setFunctionName] = useState('');
  const [responsibility, setResponsibility] = useState('');
  const [suite, setSuite] = useState('');
  const [tool, setTool] = useState('');
  const [customer, setCustomer] = useState('');
  const [scope, setScope] = useState<StandaloneTask | null>(null);

  const picker = step > 0 ? pickers[step - 1] : undefined;
  const read = useCallback((grant: Grant, signal: AbortSignal): Promise<StepData> => {
    if (!authClient) return Promise.reject(new AuthError('unavailable'));
    if (!picker) {
      return authClient.taskClassificationChoices(grant, signal).then((data) => ({ kind: 'classification', ...data }));
    }
    return authClient.projectCreateChoices(grant, {
      field: picker.field,
      suite: picker.field === 'tools' ? suite : undefined,
      query: term,
      after,
    }, signal).then((data) => ({ kind: 'catalog', ...data }));
  }, [after, picker, suite, term]);
  const { result, reload } = useProtectedRead(read);

  function go(next: number) {
    Keyboard.dismiss();
    setQuery('');
    setTerm('');
    pages.reset();
    setShift(next > step ? 16 : -16);
    setStep(next);
  }

  function search(value: string) {
    Keyboard.dismiss();
    pages.reset();
    setTerm(value.trim());
  }

  function choose(item: string) {
    if (step === 1) {
      if (item !== suite) setTool('');
      setSuite(item);
      go(2);
      return;
    }
    if (step === 2) {
      setTool(item);
      go(3);
      return;
    }
    if (step === 3) {
      setCustomer(item);
      Keyboard.dismiss();
      setQuery('');
      setTerm('');
      pages.reset();
      setScope({ context: { customer: item, suite, tool }, function: functionName, responsibility });
    }
  }

  if (scope) return <Phase key="assignment" shift={16}>
    <View style={styles.context}>
      <Text style={styles.label}>{scope.function} · {scope.responsibility}</Text>
      <Text style={type.caption}>{scope.context.suite} · {scope.context.tool}</Text>
      <Text style={type.caption}>{scope.context.customer}</Text>
    </View>
    <TaskAssignmentForm target={{ kind: 'standalone', scope }} onDone={onDone}
      progress={{ labels: steps, offset: 4 }}
      cancel={() => { setShift(-16); setScope(null); }} cancelLabel="Back to customer" />
  </Phase>;

  const selected = step === 1 ? suite : step === 2 ? tool : customer;

  return <Phase key={step} shift={shift}>
    <View style={styles.navigation}>
      {step > 0 ? <TextAction icon="back" label={backLabels[step - 1]} onPress={() => go(step - 1)} /> : null}
      <TextAction icon="close" label="Cancel" onPress={cancel} />
    </View>
    <AccessRail labels={steps} index={step} />
    {step > 0 ? <View style={styles.context}>
      <Text style={styles.label}>{functionName} · {responsibility}</Text>
      {step >= 2 && suite ? <Text style={type.caption}>{step >= 3 && tool ? `${suite} · ${tool}` : suite}</Text> : null}
    </View> : null}
    {result.kind === 'loading' ? <Text style={type.caption} accessibilityLiveRegion="polite">Loading choices…</Text> : null}
    {result.kind === 'error' ? <>
      <CatalogUnavailable code={result.code} onRetry={reload} />
      {result.code !== 'forbidden' && after ? <TextAction icon="back" label="Back to first choices" onPress={pages.reset} /> : null}
    </> : null}
    {result.kind === 'ready' && result.data.kind === 'classification' ? <>
      {result.data.source === 'projects' ? <Text style={type.caption}>Choices from existing projects</Text> : null}
      <Choice label="Function name" items={result.data.functions} value={functionName} onChange={setFunctionName} />
      <Choice label="Responsibility" items={result.data.responsibilities} value={responsibility} onChange={setResponsibility} />
      {functionName && responsibility ? <Action label="Continue to product suite" testID="standalone-continue"
        onPress={() => go(1)} /> : null}
    </> : null}
    {result.kind === 'ready' && result.data.kind === 'catalog' && picker ? <>
      {result.data.source === 'projects' ? <Text style={type.caption}>Choices from existing projects</Text> : null}
      <SearchField label={picker.search} placeholder={picker.label} value={query} onChange={setQuery}
        onSubmit={() => search(query)} onClear={query || term ? () => { setQuery(''); search(''); } : undefined} testID="standalone-search" />
      {result.data.items.length ? <View style={styles.products}>
        {result.data.items.map((item) => <Pressable key={item} accessibilityRole="button" accessibilityState={{ selected: selected === item }}
          style={({ pressed }) => [styles.product, selected === item && styles.selectedProduct, pressed && styles.pressed]}
          onPress={() => choose(item)}>
          <View style={styles.copy}>
            <Text style={styles.label}>{item}</Text>
          </View>
          <Icon name={selected === item ? 'check' : 'arrow'} size={16} tint={selected === item ? color.blue : color.muted} />
        </Pressable>)}
      </View> : <Text style={type.body}>{term ? 'No choices match your search.' : picker.empty}</Text>}
      <CatalogPageActions pages={pages} next={result.data.next} more={result.data.more}
        searchHint="Use search to narrow the list." />
    </> : null}
  </Phase>;
}

function Choice({ label, items, value, onChange }: {
  label: string; items: readonly string[]; value: string; onChange: (value: string) => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  return <View style={styles.choices}>
    <Text style={styles.label}>{label}</Text>
    {!items.length ? <Text style={type.caption}>No choices available.</Text> : null}
    <View style={styles.options} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {items.map((item) => <Pressable key={item} accessibilityRole="radio" accessibilityState={{ checked: item === value }}
        onPress={() => onChange(item)} style={({ pressed }) => [styles.option, item === value && styles.active, pressed && styles.pressed]}>
        <Text style={item === value ? styles.selected : type.body}>{item}</Text>
      </Pressable>)}
    </View>
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  navigation: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  context: { padding: 16, gap: 4, borderWidth: 1, borderColor: color.edge, borderRadius: 8, backgroundColor: color.panel },
  label: { color: color.text, fontSize: 16, fontWeight: '600' },
  products: { borderWidth: 1, borderColor: color.edge, borderRadius: 8, overflow: 'hidden', backgroundColor: color.panel },
  product: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, padding: 12,
    borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.edge },
  selectedProduct: { backgroundColor: color.raised },
  copy: { flex: 1, gap: 4 },
  choices: { gap: 8 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, borderColor: color.edge, borderRadius: 8 },
  active: { backgroundColor: color.raised, borderColor: color.blue },
  selected: { color: color.blue, fontSize: 16, lineHeight: 24, fontWeight: '600' },
  pressed: { opacity: 0.78 },
}));
