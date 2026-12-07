import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  formBFields, orderFields, orderFileSlots, parties, tenureFields, type OrderAsset, type OrderCVersion, type OrderDetail, type OrderRole,
} from '../../../domain/future/orders-contract';
import { openOrderDocument } from '../../../services/files/file-transfer';
import type { FormC } from '../../../domain/projects/publishing-contract';
import { FormMessage, Phase, TextAction } from '../../reusable/Access';
import { Action, DetailRecord, useTypography } from '../../reusable/Primitives';
import { ProjectAttachmentPanel } from '../projects/ProjectAttachmentPanel';
import { PublishedFormC, PublishedOrderTasks } from '../projects/PublishedOrderPanels';
import { SalesChoice, useSalesOperation } from '../sales/SalesControls';
import { WorkspaceTabs } from '../../reusable/Workspace';
import { createThemedStyles } from '../../../theme/theme';

type Pane = 'Order' | 'Forms' | 'Tasks' | 'Files' | 'Billing' | 'History';
export function OrderRecordPanes({ detail, role, onProject, onRecords, onExport }: {
  detail: OrderDetail; role?: OrderRole; onProject?: () => void; onRecords?: () => void; onExport?: () => void;
}) {
  const styles = useStyles();
  const type = useTypography();
  const [pane, setPane] = useState<Pane>('Order');
  const [direction, setDirection] = useState(0);
  const tabs: Pane[] = ['Order', 'Forms', ...(detail.canInspectTasks ? ['Tasks' as const] : []), 'Files',
    ...(detail.totals ? ['Billing' as const] : []), 'History'];
  const index = tabs.includes(pane) ? tabs.indexOf(pane) : 0;
  const active = tabs[index];
  return <>
    <WorkspaceTabs labels={tabs} index={index} onSelect={(position) => {
      setDirection(position > index ? 14 : -14);
      setPane(tabs[position]);
    }} />
    <Phase key={active} shift={direction}>
      {active === 'Order' ? <>
        <DetailRecord rows={[
          ['Entry type', detail.kind === 'manual' ? 'Manual PO' : 'Standard PO'],
          ['Order type', detail.orderType === 'amc' ? 'AMC order' : 'Product order'],
          ...(detail.proposal ? [['Approved proposal', detail.proposal.reference + ' · ' + detail.proposal.title] as const] : []),
          ...([...orderFields, ...tenureFields] as const).filter(([key]) => detail.fields[key])
            .map(([key, label]) => [label, detail.fields[key]] as const),
          ...(detail.reviewerNames.sales ? [['Sales Manager', detail.reviewerNames.sales]] as const : []),
          ...(detail.reviewerNames.collections ? [['Collection Manager', detail.reviewerNames.collections]] as const : []),
          ['Forms A/B', detail.formAB ? 'Submitted' : detail.kind === 'manual' ? 'Manual order' : 'Pending'],
          ['Form C', detail.formCStatus],
        ]} />
        {detail.lines.length ? <>
          <Text accessibilityRole="header" style={styles.title}>Order line items</Text>
          <DetailRecord rows={detail.lines.map((line, index) => [line.product, line.quantity + ' × ' + detail.currency + ' ' + line.rate, index] as const)} />
        </> : null}
        {onProject ? <Action label="Open linked project" secondary testID="order-open-project" onPress={onProject} /> : null}
        {onRecords ? <TextAction label="Open linked project records" testID="order-open-records" onPress={onRecords} /> : null}
        {onExport ? <TextAction label="Export order" testID="order-export-detail" onPress={onExport} /> : null}
      </> : null}
      {active === 'Forms' ? <Forms detail={detail} /> : null}
      {active === 'Tasks' ? <PublishedOrderTasks orderId={detail.id} /> : null}
      {active === 'Files' ? detail.files.length ? <OrderFiles id={detail.id} files={detail.files} role={role} />
        : detail.canInspectTasks ? <ProjectAttachmentPanel target={{ scope: 'purchase-order', id: detail.id }} />
          : <Text style={type.body}>No files are attached to this order.</Text> : null}
      {active === 'Billing' ? <OrderBilling detail={detail} role={role} /> : null}
      {active === 'History' ? detail.history.length ? detail.history.map((entry) => <View key={entry.id} style={styles.card}>
        <Text style={styles.title}>{entry.action}</Text>
        <Text style={type.caption}>{entry.actor} · {entry.at} · {entry.status}</Text>
        {entry.note ? <Text style={type.body}>{entry.note}</Text> : null}
      </View>) : <Text style={type.body}>No recorded changes.</Text> : null}
    </Phase>
  </>;
}

function Forms({ detail }: { detail: OrderDetail }) {
  const styles = useStyles();
  const type = useTypography();
  const [tab, setTab] = useState(0);
  const [version, setVersion] = useState<number>();
  const displayed = detail.formsC.find((record) => record.id === version) ?? detail.formsC.find((record) => record.active) ?? detail.formsC[0];
  return <>
    <WorkspaceTabs labels={['Forms A/B', 'Form C']} index={tab} onSelect={setTab} />
    {tab === 0 ? <Phase key="form-ab" shift={-10}>
      {detail.formAB ? <>
        <Text style={type.caption}>Submitted by {detail.formAB.by} · {detail.formAB.at}</Text>
        <Text accessibilityRole="header" style={styles.title}>Form A · Parties</Text>
        {detail.formAB.parties.map((party, index) => <View key={party.role + '-' + index} style={styles.card}>
          <Text style={type.eyebrow}>{parties.find(([key]) => key === party.role)?.[1]}</Text>
          <Text style={type.body}>{[party.organization, party.name].filter(Boolean).join(' · ')}</Text>
          {party.phone || party.email ? <Text style={type.caption}>{[party.phone, party.email].filter(Boolean).join(' · ')}</Text> : null}
        </View>)}
        <Text accessibilityRole="header" style={styles.title}>Form B · Implementation and payment</Text>
        <DetailRecord rows={formBFields.filter(([key]) => detail.formAB!.fields[key])
          .map(([key, label]) => [label, detail.formAB!.fields[key]] as const)} />
        {detail.formAB.assignments.length ? <>
          <Text accessibilityRole="header" style={styles.title}>Product assignments</Text>
          <DetailRecord rows={detail.formAB.assignments.map((entry, index) => [entry.product,
            entry.quantity + ' · ' + entry.implementor, index] as const)} />
        </> : null}
        {detail.formAB.schedule.length ? <>
          <Text accessibilityRole="header" style={styles.title}>Payment schedule</Text>
          <DetailRecord rows={detail.formAB.schedule.map((entry, index) => [entry.label,
            entry.due + ' · ' + detail.currency + ' ' + entry.amount, index] as const)} />
        </> : null}
      </> : <Text style={type.body}>{detail.kind === 'manual' ? 'Forms A/B are unavailable for this manual order.' : 'Forms A/B are pending.'}</Text>}
    </Phase> : <Phase key="form-c" shift={10}>
      <Text style={type.eyebrow}>{detail.formCStatus}</Text>
      {detail.formsC.length > 1 || (displayed && !displayed.active) ? <View style={styles.wrap}>
        {detail.formsC.map((entry) => <SalesChoice key={entry.id} label={'Form C #' + entry.id} caption={entry.active ? 'Current' : entry.status}
          selected={displayed?.id === entry.id} testID={'order-form-c-' + entry.id} onPress={() => setVersion(entry.id)} />)}
      </View> : null}
      {displayed ? <Phase key={displayed.id}><PublishedFormC form={publishedForm(detail, displayed)} /></Phase>
        : <Text style={type.body}>{detail.formCStatus === 'AMC exemption' ? 'This AMC order is exempt from Form C.'
          : 'No Form C is linked to this order.'}</Text>}
    </Phase>}
  </>;
}

function publishedForm(detail: OrderDetail, version: OrderCVersion): FormC {
  return {
    project: version.fields.projectName ?? detail.project?.label ?? '', date: version.at, status: version.status,
    license: version.fields.license ?? detail.fields.productLicense ?? '', salesManager: detail.reviewerNames.sales,
    implementor: version.fields.customerContact ?? '', implementorPhone: version.fields.implementorPhone ?? '',
    implementorEmail: version.fields.implementorEmail ?? '', endCustomer: version.fields.endCustomer ?? detail.customer,
    endCustomerPhone: version.fields.endCustomerPhone ?? '', versionId: version.id, submittedBy: version.by,
    assignments: version.assignments, milestones: version.milestones,
  };
}

function OrderBilling({ detail, role }: { detail: OrderDetail; role?: OrderRole }) {
  const styles = useStyles();
  const type = useTypography();
  const { totals } = detail;
  if (!totals) return null;
  return <>
    <View style={styles.balance}>
      <Text style={type.eyebrow}>Outstanding invoices</Text>
      <Text style={styles.balanceAmount} accessibilityLiveRegion="polite" testID="order-balance">{totals.currency} {totals.balance}</Text>
      <Text style={type.caption}>Invoiced {totals.currency} {totals.invoiced} · Collected {totals.currency} {totals.received}</Text>
    </View>
    <Text accessibilityRole="header" style={styles.title}>Invoices</Text>
    {detail.invoices.length ? detail.invoices.map((invoice) => <View key={invoice.id} style={styles.card}>
      <Text style={styles.title}>{invoice.number}</Text>
      <Text style={type.body}>{detail.currency} {invoice.amount}</Text>
      <Text style={type.caption}>{invoice.date} · Due {invoice.due}</Text>
      {invoice.note ? <Text style={type.body}>{invoice.note}</Text> : null}
      <OrderFiles id={detail.id} files={detail.files.filter((file) => file.id === invoice.fileId)} role={role} />
    </View>) : <Text style={type.body}>No invoices have been recorded.</Text>}
    <Text accessibilityRole="header" style={styles.title}>Payments</Text>
    {detail.payments.length ? detail.payments.map((payment) => <View key={payment.id} style={styles.card}>
      <Text style={styles.title}>{payment.reference}</Text>
      <Text style={type.body}>{detail.currency} {payment.amount} · {payment.state === 'pending' ? 'Awaiting review'
        : payment.state === 'returned' ? 'Returned' : 'Approved'}</Text>
      <Text style={type.caption}>{payment.date} · {payment.method} · Invoice {detail.invoices.find(({ id }) => id === payment.invoiceId)?.number ?? payment.invoiceId}</Text>
      {payment.note ? <Text style={type.body}>{payment.note}</Text> : null}
      {payment.fileId ? <OrderFiles id={detail.id} files={detail.files.filter((file) => file.id === payment.fileId)} role={role} /> : null}
    </View>) : <Text style={type.body}>No payments have been recorded.</Text>}
  </>;
}

function OrderFiles({ id, files, role }: { id: number; files: OrderAsset[]; role?: OrderRole }) {
  const styles = useStyles();
  const type = useTypography();
  const [progress, setProgress] = useState('');
  const operation = useSalesOperation();
  return <View style={styles.group}>
    {files.map((asset) => <View key={asset.id} style={styles.file}>
      <Text style={type.caption}>{orderFileSlots[asset.slot]}{asset.active ? '' : ' · Earlier version'}</Text>
      <TextAction label={asset.name} disabled={operation.busy} testID={'order-document-' + asset.id} onPress={() => {
        setProgress('Preparing file…');
        void operation.run((grant, signal) => openOrderDocument(grant, id, asset, role, signal,
          (value) => { if (!signal.aborted && value !== null) setProgress('Preparing file… ' + value + '%'); },
          () => { if (!signal.aborted) setProgress(''); }), () => setProgress(''));
      }} />
    </View>)}
    {progress && operation.busy ? <Text accessibilityLiveRegion="polite" style={type.caption}>{progress}</Text> : null}
    {operation.message ? <FormMessage message={operation.message} /> : null}
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  title: { color: color.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  group: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  card: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 16, padding: 13, gap: 5 },
  file: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel, borderRadius: 12, paddingHorizontal: 11, paddingTop: 7 },
  balance: { borderWidth: 1, borderColor: color.edge, backgroundColor: color.raised, borderRadius: 20, padding: 16, gap: 5 },
  balanceAmount: { color: color.text, fontSize: 28, lineHeight: 35, fontWeight: '700', fontVariant: ['tabular-nums'] },
}));
