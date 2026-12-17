import { useEffect, useState, type ComponentRef, type PropsWithChildren, type Ref } from 'react';
import { Animated, Easing, I18nManager, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions, type TextInputProps } from 'react-native';
import { Icon, useScrollToFocusedInput } from './Primitives';
import { GlassLayer, useGlassControls } from './Glass';
import { useReducedMotion } from '../../theme/motion';
import { createThemedStyles, usePalette } from '../../theme/theme';

const ease = Easing.out(Easing.cubic);
export function Phase({ children, shift = 0 }: PropsWithChildren<{ shift?: number }>) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const [phase] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) { phase.setValue(1); return; }
    const animation = Animated.timing(phase, { toValue: 1, duration: 340, easing: ease, useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [phase, reduced]);
  return <Animated.View style={[styles.phase, { opacity: reduced ? 1 : phase,
    transform: [
      { translateX: reduced || !shift ? 0 : phase.interpolate({ inputRange: [0, 1], outputRange: [shift, 0] }) },
      { translateY: reduced ? 0 : phase.interpolate({ inputRange: [0, 1], outputRange: [shift ? 4 : 12, 0] }) },
    ],
  }]}>{children}</Animated.View>;
}

export function AccessRail({ labels, index }: { labels: readonly string[]; index: number }) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const ratio = (index + 1) / Math.max(labels.length, 1);
  const [current] = useState(() => new Animated.Value(ratio));
  useEffect(() => {
    if (reduced) { current.setValue(ratio); return; }
    const movement = Animated.spring(current, { toValue: ratio, stiffness: 280, damping: 30, mass: 0.85, useNativeDriver: true, isInteraction: false });
    movement.start();
    return () => movement.stop();
  }, [current, ratio, reduced]);
  const count = `Step ${index + 1} of ${labels.length}`;
  return <View style={styles.progress} accessibilityLabel={`${count}, ${labels[index]}`} accessible>
    <View style={styles.railLabels} aria-hidden>
      <Text style={styles.railLabel}>{labels[index]}</Text>
      <Text style={styles.railCount}>{count}</Text>
    </View>
    <View style={styles.rail}><Animated.View style={[styles.railMarker, { transform: [{ scaleX: reduced ? ratio : current }] }]} /></View>
  </View>;
}

export function Field({ label, secret = false, ref, ...props }: TextInputProps & { label: string; secret?: boolean; ref?: Ref<ComponentRef<typeof TextInput>> }) {
  const color = usePalette();
  const styles = useStyles();
  const reduced = useReducedMotion();
  const scrollToFocusedInput = useScrollToFocusedInput();
  const [shown, setShown] = useState(false);
  const [focus] = useState(() => new Animated.Value(0));
  useEffect(() => () => { focus.stopAnimation(); }, [focus]);
  const focusBorder = (on: boolean) => {
    const toValue = on ? 1 : 0;
    if (reduced) focus.setValue(toValue);
    else Animated.timing(focus, { toValue, duration: 180, easing: ease, useNativeDriver: true }).start();
  };
  return <View style={styles.field}>
    <Text style={styles.label}>{label}</Text>
    <View style={styles.inputFrame}>
      <Animated.View pointerEvents="none" style={[styles.focus, { opacity: focus }]} />
      <TextInput ref={ref} placeholderTextColor={color.subtle} selectionColor={color.blue} autoCapitalize="none" autoCorrect={false}
        {...props} accessibilityLabel={label} secureTextEntry={secret && !shown}
        style={[styles.input, props.style]}
        onFocus={(event) => { focusBorder(true); if (scrollToFocusedInput) requestAnimationFrame(scrollToFocusedInput); props.onFocus?.(event); }}
        onBlur={(event) => { focusBorder(false); props.onBlur?.(event); }} />
      {secret && <Pressable accessibilityRole="button" accessibilityLabel={shown ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
        style={({ pressed }) => [styles.iconButton, pressed && styles.dim]} onPress={() => setShown((value) => !value)}>
        <Icon name={shown ? 'eye-off' : 'eye'} />
      </Pressable>}
    </View>
  </View>;
}

export function TextAction({ label, onPress, disabled = false, testID, accessibilityLabel, material, icon }: {
  label: string; onPress: () => void; disabled?: boolean; testID?: string; accessibilityLabel?: string; material?: 'glass';
  icon?: 'back' | 'close';
}) {
  const styles = useStyles();
  const color = usePalette();
  const [focused, setFocused] = useState(false);
  const glass = useGlassControls() && material === 'glass';
  return <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [styles.textButton, icon && styles.iconTextButton, glass && styles.glassTextButton, focused && styles.focused, (pressed || disabled) && styles.dim]}>
    {glass ? <GlassLayer radius={24} /> : null}
    {icon ? <View style={icon === 'back' && I18nManager.isRTL ? styles.reverse : undefined}><Icon name={icon} tint={color.blue} size={16} /></View> : null}
    <Text style={[styles.textAction, icon && styles.actionCopy]}>{label}</Text>
  </Pressable>;
}

export function SearchField({ label, placeholder, value, onChange, onSubmit, onClear, testID }: {
  label: string; placeholder: string; value: string; onChange: (value: string) => void;
  onSubmit: () => void; onClear?: () => void; testID: string;
}) {
  const color = usePalette();
  const styles = useStyles();
  const glass = useGlassControls();
  const scrollToFocusedInput = useScrollToFocusedInput();
  const { width, fontScale } = useWindowDimensions();
  const iconOnly = width < 360 || fontScale > 1.25;
  return <View style={[styles.inputFrame, glass && styles.glassSearchFrame]}>
    <GlassLayer radius={26} />
    <View style={styles.searchIcon}><Icon name="search" /></View>
    <TextInput style={[styles.input, styles.searchInput]} accessibilityLabel={label} placeholder={placeholder}
      placeholderTextColor={color.subtle} selectionColor={color.blue} maxLength={120} testID={testID}
      autoCapitalize="none" autoCorrect={false} value={value} onChangeText={onChange}
      onFocus={scrollToFocusedInput ? () => requestAnimationFrame(scrollToFocusedInput) : undefined}
      returnKeyType="search" onSubmitEditing={onSubmit} />
    {onClear ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={onClear}
      style={({ pressed }) => [styles.searchAction, pressed && styles.dim]}>
      <Icon name="close" size={16} tint={color.subtle} />
    </Pressable> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onSubmit}
      style={({ pressed }) => [styles.searchAction, styles.submitSearch, pressed && styles.dim]}>
      {iconOnly ? <Icon name="search" tint={color.blue} /> : <Text style={styles.textAction}>Search</Text>}
    </Pressable>
  </View>;
}

export function FormMessage({ message }: { message: string }) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const [arrival] = useState(() => new Animated.Value(reduced ? 1 : 0));
  useEffect(() => {
    if (reduced) { arrival.setValue(1); return; }
    const entry = Animated.timing(arrival, { toValue: 1, duration: 180, easing: ease, useNativeDriver: true });
    entry.start();
    return () => entry.stop();
  }, [arrival, reduced]);
  return <Animated.Text testID="auth-error" accessibilityRole="alert" accessibilityLiveRegion="assertive"
    style={[styles.error, { opacity: reduced ? 1 : arrival }]}>{message}</Animated.Text>;
}

const useStyles = createThemedStyles((color) => ({
  phase: { gap: 20 },
  progress: { gap: 8 },
  railLabels: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 12, rowGap: 3 },
  railLabel: { flexShrink: 1, color: color.text, fontSize: 15, fontWeight: '600' },
  railCount: { color: color.subtle, fontSize: 13, fontVariant: ['tabular-nums'] },
  rail: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: color.edge },
  railMarker: { ...StyleSheet.absoluteFill, borderRadius: 2, backgroundColor: color.blue, transformOrigin: I18nManager.isRTL ? 'right center' : 'left center' },
  field: { gap: 8 }, label: { color: color.text, fontSize: 14, fontWeight: '500' },
  inputFrame: { minHeight: 52, flexDirection: 'row', alignItems: 'stretch', borderRadius: 8, borderWidth: 1, borderColor: color.edge, backgroundColor: color.panel },
  glassSearchFrame: { borderRadius: 26, backgroundColor: 'transparent', borderColor: 'transparent', paddingEnd: 6 },
  focus: { ...StyleSheet.absoluteFill, borderRadius: 8, borderWidth: 1, borderColor: color.blue },
  input: { flex: 1, minHeight: 48, color: color.text, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16 },
  searchInput: { minWidth: 0, paddingStart: 2, paddingEnd: 6 },
  searchIcon: { width: 37, justifyContent: 'center', alignItems: 'center' },
  searchAction: { minWidth: 44, paddingHorizontal: 9, justifyContent: 'center', alignItems: 'center' },
  submitSearch: { borderStartWidth: 1, borderColor: color.edge, paddingHorizontal: 12 },
  iconButton: { width: 48, alignItems: 'center', justifyContent: 'center' }, dim: { opacity: 0.65 },
  textButton: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', borderWidth: 1, borderColor: 'transparent', borderRadius: 8 },
  iconTextButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-start', gap: 6, maxWidth: '100%' },
  actionCopy: { flexShrink: 1 },
  reverse: { transform: [{ scaleX: -1 }] },
  glassTextButton: { borderRadius: 24, paddingHorizontal: 16 },
  focused: { borderColor: color.blue },
  textAction: { color: color.blue, fontSize: 15, fontWeight: '500' },
  error: { color: color.error, backgroundColor: color.panel, padding: 12, fontSize: 14, lineHeight: 20, borderRadius: 8, borderLeftWidth: 2, borderLeftColor: color.error },
}));
