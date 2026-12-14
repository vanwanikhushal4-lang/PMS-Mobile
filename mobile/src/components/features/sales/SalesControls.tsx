import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Keyboard, Pressable, Text, View } from 'react-native';
import { AuthError } from '../../../domain/errors';
import type { Grant } from '../../../domain/auth/auth.contract';

import { useSession } from '../../../state/session';
import type { SalesMoney } from '../../../domain/future/sales-contract';
import { useTypography } from '../../reusable/Primitives';
import { useReducedMotion } from '../../../theme/motion';
import { createThemedStyles } from '../../../theme/theme';

export function salesError(code?: AuthError['code']) {
  switch (code) {
    case 'invalid-sales': return 'Check the required fields, quotes, and attachments.';
    case 'sales-conflict': return 'The record or eligibility changed. Reopen it before submitting again.';
    case 'sales-duplicate': return 'A matching registration already exists.';
    case 'sales-price-expired': return 'Confirm the quote totals again before submitting.';
    case 'invalid-order': return 'Check the fields and required documents.';
    case 'order-conflict': return 'This order or its eligibility changed. Reload it before saving.';
    case 'order-duplicate': return 'This purchase order number is already in use.';
    case 'invalid-ticket': return 'Check the ticket fields and any selected attachments.';
    case 'ticket-conflict': return 'This ticket changed. Reload it before submitting again.';
    case 'task-completion-conflict': return 'The completion review changed. Check the updated status before continuing.';
    case 'project-staffing-conflict': return 'Project staffing changed. Check the refreshed team before saving.';
    case 'invalid-service': return 'Check the request fields and any selected attachment.';
    case 'service-conflict': return 'This request changed. Reload it before submitting again.';
    case 'invalid-admin': return 'Check the values and selected references.';
    case 'admin-conflict': return 'The record changed or the code is already in use. Reload and try again.';
    case 'admin-in-use': return 'This record is used by existing work. Disable it to remove it from new choices.';
    case 'invalid-report': return 'Check the report dates and filters.';
    case 'report-stale': return 'This report changed. Refresh the report and try again.';
    case 'not-found': return 'This record or file is no longer available to you.';
    case 'forbidden': return 'Your account doesn’t have access to this action.';
    case 'rate-limited': return 'Too many requests. Wait a moment and try again.';
    default: return 'Couldn’t reach the server. Check your connection and try again.';
  }
}

export function useSalesOperation() {
  const { state, expire } = useSession();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<'retry' | 'stale' | undefined>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function run<T>(work: (grant: Grant, signal: AbortSignal) => Promise<T>, done: (data: T) => void,
                        mutation = false, onError?: (code?: AuthError['code']) => void) {
    if (request.current || state.kind !== 'active') return;
    const operation = new AbortController();
    request.current = operation;
    Keyboard.dismiss();
    setBusy(true);
    setMessage('');
    try {
      const result = await work(state.grant, operation.signal);
      if (!operation.signal.aborted) {
        setProblem(undefined);
        done(result);
      }
    } catch (error) {
      if (operation.signal.aborted) return;
      const code = error instanceof AuthError ? error.code : undefined;
      if (code === 'expired') { expire(state.grant.sessionToken); return; }
      onError?.(code);
      const ambiguous = mutation && (!code || ['transport', 'bad-response', 'unavailable'].includes(code));
      const stale = mutation && ['sales-conflict', 'order-conflict', 'ticket-conflict', 'task-completion-conflict', 'service-conflict', 'admin-conflict',
        'admin-in-use', 'report-stale', 'project-staffing-conflict', 'not-found', 'forbidden'].includes(code ?? '');
      setProblem(ambiguous ? 'retry' : stale ? 'stale' : undefined);
      setMessage(ambiguous ? 'The save couldn’t be confirmed. Retry to send the same change.' : salesError(code));
    } finally {
      request.current = null;
      if (!operation.signal.aborted) setBusy(false);
    }
  }
  return { run, busy, message, setMessage, problem };
}

export function SalesChoice({ label, selected, caption, onPress, testID, disabled }: {
  label: string; selected?: boolean; caption?: string; onPress: () => void; testID?: string; disabled?: boolean;
}) {
  const styles = useStyles();
  const type = useTypography();
  return <Pressable accessibilityRole="button" accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
    testID={testID} style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}>
    <Text style={[type.body, selected && styles.selectedText]}>{label}</Text>
    {caption ? <Text style={type.caption}>{caption}</Text> : null}
  </Pressable>;
}

export function SalesTotalsCard({ totals }: { totals: SalesMoney }) {
  const styles = useStyles();
  const type = useTypography();
  const reduced = useReducedMotion();
  const [enter] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) { enter.setValue(1); return; }
    enter.setValue(0);
    const animation = Animated.timing(enter, {
      toValue: 1, duration: 360, easing: Easing.bezier(0.16, 1, 0.3, 1), useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [enter, reduced, totals.total]);
  const format = (value: string) => totals.currency + ' ' + Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <View style={styles.totals}>
    <Text style={type.eyebrow}>Confirmed quote total</Text>
    <Animated.Text accessibilityLiveRegion="polite" testID="sales-total" style={[styles.amount, {
      opacity: reduced ? 1 : enter, transform: [{ translateY: reduced ? 0 : enter.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
    }]}>{format(totals.total)}</Animated.Text>
    <View style={styles.totalsRow}>
      <Text style={type.caption}>Net {format(totals.net)}</Text>
      <Text style={type.caption}>Tax {format(totals.tax)}</Text>
    </View>
  </View>;
}

const useStyles = createThemedStyles((color) => ({
  choice: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 9, borderColor: color.edge,
    backgroundColor: color.panel, borderWidth: 1, borderRadius: 16 },
  selected: { borderColor: color.blue, backgroundColor: color.raised },
  selectedText: { color: color.blue, fontWeight: '700' },
  pressed: { opacity: 0.65 },
  totals: { backgroundColor: color.raised, borderColor: color.edge, borderWidth: 1, borderRadius: 20, padding: 18, gap: 5 },
  totalsRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, rowGap: 5 },
  amount: { color: color.text, fontSize: 32, lineHeight: 41, fontWeight: '700', fontVariant: ['tabular-nums'] },
}));
