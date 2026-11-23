import { usePreventRemove } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import type { AdminImport, AdminResource, AdminRole } from '../scm/admin-contract';
import { downloadAdminImport, validateImportFile } from '../scm/admin-transfer';
import { submissionKey } from '../scm/auth-api';
import { authClient, frontendPreview } from '../scm/auth-config';
import { FormMessage, Phase, TextAction } from './Access';
import { Action, DetailRecord, useTypography } from './Primitives';
import { useSalesOperation } from './SalesControls';
import { DeskChoices, Evidence, useDeskAttachment } from './TicketForms';
import { createThemedStyles } from './theme';

const sampleCsv = 'code,name\r\nplatform-review,Platform review\r\nplatform-review,Repeated row\r\nmissing,';
export function AdminImports({ resources, open }: { resources: AdminResource[]; open: (key: string) => void }) {
  const type = useTypography();
  return <Phase shift={14}>
    <DeskChoices label="Import type" prefix="admin-import-type" options={resources.map(({ key, label }) => ({ id: key, label }))}
      disabled={false} onSelect={({ id }) => open(id)} />
    {!resources.length ? <Text style={type.body}>There are no imports available to this account.</Text> : null}
  </Phase>;
}
export function AdminImportJob({ resource, role, back }: { resource: string; role?: AdminRole; back: () => void }) {
  const type = useTypography();
  const styles = useStyles();
  const operation = useSalesOperation();
  const download = useSalesOperation();
  const attachment = useDeskAttachment(operation.setMessage);
  const [useSample, setUseSample] = useState(false);
  const [result, setResult] = useState<AdminImport>();
  const [validateKey, setValidateKey] = useState(submissionKey);
  const [commitKey, setCommitKey] = useState(submissionKey);
  const [progress, setProgress] = useState('');
  const blocked = operation.busy || operation.problem === 'retry';
  usePreventRemove(blocked);
  const restart = () => { setResult(undefined); setValidateKey(submissionKey()); setCommitKey(submissionKey()); };
  function validate() {
    if (!authClient || attachment.inPicker.current) return;
    const file = attachment.asset;
    if (!file && !useSample) return;
    void operation.run((grant, signal) => useSample
      ? authClient!.adminValidateImport(grant, resource, 'sample-categories.csv', validateKey, role, signal, sampleCsv)
      : validateImportFile(grant, resource, file!, validateKey, role, signal), setResult, true);
  }
  function commit() {
    if (!authClient || !result || result.committed) return;
    const { id, revision } = result;
    void operation.run((grant, signal) => authClient!.adminCommitImport(grant, id, revision, commitKey, role, signal)
      .then((data) => {
        if (data.resource !== resource) throw new Error('Import returned a different resource');
        return data;
      }), setResult, true);
  }
  function share(kind: 'template' | 'failures') {
    if (kind === 'failures' && !result) return;
    setProgress('Preparing file…');
    void download.run((grant, signal) => downloadAdminImport(grant, { kind, resource, id: kind === 'failures' ? result?.id : undefined },
      role, signal, (value) => {
        if (value !== null && !signal.aborted) setProgress('Preparing file… ' + value + '%');
      }, () => { if (!signal.aborted) setProgress(''); }), () => setProgress(''));
  }
  return <Phase shift={11}>
    <TextAction label="Back to import types" disabled={blocked || attachment.busy} onPress={back} />
    <TextAction label="Download template" material="glass" testID="admin-import-template" disabled={download.busy || blocked}
      onPress={() => share('template')} />
    {!result ? <>
      <Text style={type.caption}>{frontendPreview ? 'Select a UTF-8 CSV file up to 512 KB.' : 'Select an XLSX or CSV file up to 10 MB.'}</Text>
      {!useSample ? <Evidence attachment={attachment} disabled={blocked || attachment.busy} testID="admin-import-file" />
        : <Text style={type.body}>Sample categories CSV selected</Text>}
      {frontendPreview && resource === 'incident-categories' ? <TextAction label={useSample ? 'Use a file' : 'Use sample CSV'}
        disabled={blocked || attachment.busy} onPress={() => { attachment.clear(); setUseSample(!useSample); restart(); }}
        testID="admin-import-sample" /> : null}
      <Action label={operation.problem === 'retry' ? 'Retry validation' : 'Validate rows'}
        busy={operation.busy || attachment.busy || (!useSample && !attachment.asset)} onPress={validate} testID="admin-import-validate" />
    </> : <Phase key={result.revision} shift={11}>
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
        {result.committed ? 'Import finished' : 'Validation results'}
      </Text>
      <Text style={type.caption}>{result.name}</Text>
      <DetailRecord rows={[[result.committed ? 'Applied' : 'Ready to apply', String(result.committed ? result.counts.applied : result.counts.ready)],
        ['Failed', String(result.counts.failed)]]} />
      <View accessibilityLabel={result.counts.failed + ' failed rows'} style={styles.track}>
        <View style={[styles.progress, { width: `${result.counts.failed / Math.max(1, result.counts.failed + result.counts.applied + result.counts.ready) * 100}%` }]} />
      </View>
      {!result.committed && result.counts.ready ? <Action label={operation.problem === 'retry' ? 'Retry same import' : 'Apply valid rows'}
        busy={operation.busy || operation.problem === 'stale'} onPress={commit} testID="admin-import-commit" /> : null}
      {result.counts.failed ? <TextAction label="Download failed rows" material="glass" disabled={download.busy || blocked}
        onPress={() => share('failures')} testID="admin-import-failures" /> : null}
      <TextAction label="Start another import" disabled={blocked} onPress={() => { attachment.clear(); setUseSample(false); restart(); }} />
      {result.rows.map((row) => <View key={row.line} style={styles.row}>
        <Text style={type.body}>{row.label || row.code || 'Row ' + row.line}</Text>
        <Text style={type.caption}>{'Row ' + row.line + ' · ' + row.status}{row.message ? ' · ' + row.message : ''}</Text>
      </View>)}
      {result.rows.length < result.counts.ready + result.counts.applied + result.counts.failed
        ? <Text style={type.caption}>Showing the first {result.rows.length} rows. The failures file includes all failed rows.</Text> : null}
    </Phase>}
    {operation.message ? <FormMessage message={operation.message} /> : null}
    {download.busy && progress ? <Text style={type.caption} accessibilityLiveRegion="polite">{progress}</Text> : null}
    {download.message ? <FormMessage message={download.message} /> : null}
  </Phase>;
}
const useStyles = createThemedStyles((color) => ({
  row: { backgroundColor: color.panel, padding: 12, borderRadius: 14, borderColor: color.edge, borderWidth: 1, gap: 3 },
  title: { color: color.text, fontSize: 23, fontWeight: '700' },
  track: { height: 6, backgroundColor: color.success, borderRadius: 5, overflow: 'hidden' },
  progress: { height: 6, backgroundColor: color.error },
}));
