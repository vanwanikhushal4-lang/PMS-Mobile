import { useState } from 'react';
import { Text, View } from 'react-native';
import { submissionKey } from '../../../domain/common/parsers';
import type { ProjectStaffing, StaffOption } from '../../../domain/projects/team-contract';
import { apiClient } from '../../../services/api/client';
import { createThemedStyles } from '../../../theme/theme';
import { FormMessage, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { useSalesOperation } from '../sales/SalesControls';
import { StaffingPicker } from './StaffingPicker';

export function ProjectStaffingPanel({ id, staffing, onChanged }: {
  id: number; staffing: ProjectStaffing; onChanged: () => void;
}) {
  const type = useTypography();
  const styles = useStyles();
  const operation = useSalesOperation();
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState<{ person: StaffOption; key: string } | null>(null);
  const [success, setSuccess] = useState('');
  const retry = operation.problem === 'retry';

  function save() {
    const client = apiClient;
    if (!client || !staffing.canSetTeamLead || !selection || operation.busy) return;
    void operation.run((grant, signal) => client.setTeamLead(grant, id, selection.person.id,
      staffing.revision, selection.key, signal), () => {
      setSelection(null);
      setEditing(false);
      setSuccess('Team Lead saved');
      onChanged();
    }, true, (code) => {
      if (code === 'project-staffing-conflict' || code === 'forbidden' || code === 'not-found') {
        setSelection(null);
        setEditing(false);
        onChanged();
      }
    });
  }

  return <View style={styles.section}>
    <DetailRecord rows={[
      ...(staffing.projectManager ? [['Project Manager', staffing.projectManager.name] as const] : []),
      ['Team Lead', staffing.teamLead?.name ?? 'Unassigned'],
    ]} />
    {success ? <Text style={type.caption} accessibilityLiveRegion="polite">{success}</Text> : null}
    {operation.message ? <FormMessage message={operation.message} /> : null}
    {staffing.canSetTeamLead && (editing ? <>
      {operation.busy || retry
        ? <Text style={type.body}>{selection?.person.name}</Text>
        : <StaffingPicker role="lead" projectId={id} selected={selection?.person ?? null}
          projectManagerId={staffing.projectManager?.id} onChange={(person) =>
            setSelection(person && { person, key: submissionKey() })} />}
      {selection && selection.person.id !== staffing.teamLead?.id
        ? <Action label={retry ? 'Retry same change' : 'Save Team Lead'} onPress={save} busy={operation.busy} /> : null}
      {!retry ? <TextAction label="Cancel" disabled={operation.busy} onPress={() => {
        setEditing(false);
        setSelection(null);
        operation.setMessage('');
      }} /> : null}
    </> : <TextAction label={staffing.teamLead ? 'Change Team Lead' : 'Set Team Lead'} onPress={() => {
      operation.setMessage('');
      setSuccess('');
      setEditing(true);
    }} />)}
  </View>;
}

const useStyles = createThemedStyles(() => ({ section: { gap: 10 } }));
