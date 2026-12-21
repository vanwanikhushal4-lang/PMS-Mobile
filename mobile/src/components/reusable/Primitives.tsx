import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef, type PropsWithChildren, type ReactNode, type RefObject } from 'react';
import { Animated, Easing, Keyboard, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type ColorValue } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { GlassLayer, TabBarMode, useGlassControls } from './Glass';
import { createRefreshRegistry, RefreshScopeContext, type RefreshHandler } from '../../state/refreshScope';
import { useReducedMotion } from '../../theme/motion';
import { createThemedStyles, usePalette } from '../../theme/theme';

export function Icon({ name, size = 18, tint, filled = false }: { name: 'arrow' | 'back' | 'close' | 'refresh' | 'link' | 'lock' | 'check' | 'eye' | 'eye-off' | 'exit' | 'home' | 'projects' | 'work' | 'briefcase' | 'service' | 'reports' | 'profile' | 'search' | 'bookmark' | 'sun' | 'moon'; size?: number; tint?: ColorValue; filled?: boolean }) {
  const color = usePalette();
  const path = {
    arrow: 'M4 12h15m-6-6 6 6-6 6', back: 'M20 12H5m6 6-6-6 6-6', close: 'M6 6l12 12M18 6 6 18',
    refresh: 'M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5m-4 4a8 8 0 0 0 14 5l3-3m0 5v-5h-5',
    link: 'm10 13 4-4m-7 2-3 3a4 4 0 0 0 6 6l3-3m-2-10 3-3a4 4 0 0 1 6 6l-3 3',
    lock: 'M7 10V7a5 5 0 0 1 10 0v3m-11 0h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2m6 5v2',
    check: 'm5 12 4 4L19 6', eye: 'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Zm10-2a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
    'eye-off': 'M3 3l18 18M10.6 6.1C11 6 11.5 6 12 6c6.5 0 10 6 10 6a13 13 0 0 1-2.1 2.5M6.2 7.7A14 14 0 0 0 2 12s3.5 6 10 6a10 10 0 0 0 4-.8',
    exit: 'M10 17l5-5-5-5m5 5H3m10-9h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5',
    home: 'm3 10 9-7 9 7M5.5 9v11h4.25v-6h4.5v6h4.25V9',
    projects: 'M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7m0 2h18',
    work: 'M9 11l2 2 4-4m-6 8h6M8 4H6a2 2 0 0 0-2 2v14h16V6a2 2 0 0 0-2-2h-2M9 3h6v4H9z',
    briefcase: 'M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 4h18m-10 0v2h2v-2',
    service: 'M4 13v-1a8 8 0 0 1 16 0v1m-13 6H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h2zm10 0h2a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2h-2zm2 0c0 2-2 3-6 3',
    reports: 'M4 20h16M7 16v-5m5 5V6m5 10v-8',
    profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2c0-3 4-5 8-5s8 2 8 5v2',
    search: 'M16 11a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1.5 3.5L20 20',
    bookmark: 'M6 3h12v18l-6-4-6 4z',
    sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5m-3 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    moon: 'M20.8 14.7A9 9 0 0 1 9.3 3.2 9 9 0 1 0 20.8 14.7Z',
  }[name];
  return <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <Path d={path} stroke={tint ?? color.muted} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" fill={filled ? tint ?? color.muted : 'none'} />
  </Svg>;
}

const ScrollToFocusedInput = createContext<(() => void) | null>(null);
export const ScreenOverlayContext = createContext<((node: ReactNode | null) => void) | null>(null);

export function useScrollToFocusedInput() {
  return useContext(ScrollToFocusedInput);
}

export function Screen({ children, keyboard = false, workspace = false, inModal = false, header, footer, contentKey, scrollRef: suppliedScrollRef, onRefresh, refreshing = false, scrollEnabled = true }: PropsWithChildren<{
  keyboard?: boolean; workspace?: boolean; scrollRef?: RefObject<ComponentRef<typeof ScrollView> | null>;
  inModal?: boolean; header?: ReactNode; footer?: ReactNode; contentKey?: string | number;
  onRefresh?: RefreshHandler; refreshing?: boolean; scrollEnabled?: boolean;
}>) {
  const color = usePalette();
  const styles = useStyles();
  const layoutTabBar = useContext(TabBarMode);
  const tabBar = inModal ? 'hidden' : layoutTabBar;
  const { bottom } = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compactWidth = width < 380;
  const ownScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollRef = suppliedScrollRef ?? ownScrollRef;
  const containerRef = useRef<ComponentRef<typeof View>>(null);
  const viewportHeight = useRef(0);
  const scrollY = useRef(0);
  const keyboardFrameRef = useRef<{ screenY: number; height: number } | null>(null);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const [androidKeyboardInset, setAndroidKeyboardInset] = useState(0);
  const [hasRegisteredRefreshers, setHasRegisteredRefreshers] = useState(false);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [overlay, setOverlay] = useState<ReactNode>(null);
  const refreshEpochRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const refreshCoordinator = useMemo(
    () => createRefreshRegistry(setHasRegisteredRefreshers),
    [],
  );
  const canRefresh = Boolean(onRefresh) || hasRegisteredRefreshers;
  const handleRefresh = useCallback(() => {
    if (!canRefresh || pullRefreshing) return;
    const epoch = ++refreshEpochRef.current;
    setPullRefreshing(true);
    void refreshCoordinator.runAll(onRefresh).finally(() => {
      if (mountedRef.current && refreshEpochRef.current === epoch) setPullRefreshing(false);
    });
  }, [canRefresh, onRefresh, pullRefreshing, refreshCoordinator]);
  useLayoutEffect(() => {
    if (contentKey !== undefined) scrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [contentKey, scrollRef]);

  const syncAndroidKeyboardInset = useCallback(() => {
    if (!keyboard || Platform.OS !== 'android') return;
    const frame = keyboardFrameRef.current;
    if (!frame || frame.height <= 0) {
      setAndroidKeyboardInset(0);
      return;
    }
    const container = containerRef.current;
    if (!container || typeof container.measureInWindow !== 'function') {
      setAndroidKeyboardInset(frame.height);
      return;
    }
    container.measureInWindow((_x, y, _w, h) => {
      if (frame.screenY > 0 && h > 0) {
        const overlap = Math.min(frame.height, Math.max(0, y + h - frame.screenY));
        setAndroidKeyboardInset(overlap);
      } else {
        setAndroidKeyboardInset(frame.height);
      }
    });
  }, [keyboard]);

  const scrollFocusedIntoView = useCallback(() => {
    if (!keyboard || Platform.OS === 'web') return;
    const scrollView = scrollRef.current;
    const focused = typeof TextInput.State?.currentlyFocusedInput === 'function'
      ? TextInput.State.currentlyFocusedInput()
      : null;
    if (!scrollView || !focused || viewportHeight.current <= 0) return;
    const scrollToFit = (top: number, height: number) => {
      const clearance = 36;
      const visibleBottom = scrollY.current + viewportHeight.current;
      if (top + height + clearance > visibleBottom) {
        scrollView.scrollTo({
          y: Math.max(0, top + height + clearance - viewportHeight.current),
          animated: true,
        });
      } else if (top < scrollY.current + 12) {
        scrollView.scrollTo({ y: Math.max(0, top - 16), animated: true });
      }
    };
    const inner = scrollView.getInnerViewRef();
    if (inner && typeof focused.measureLayout === 'function') {
      focused.measureLayout(
        inner,
        (_left, top, _width, height) => scrollToFit(top, height),
        () => {},
      );
      return;
    }
    if (typeof focused.measureInWindow === 'function' && typeof scrollView.measureInWindow === 'function') {
      scrollView.measureInWindow((_sx, scrollTop) => {
        focused.measureInWindow((_fx, inputTop, _fw, inputHeight) => {
          scrollToFit(scrollY.current + (inputTop - scrollTop), inputHeight);
        });
      });
    }
  }, [keyboard, scrollRef]);

  useEffect(() => {
    if (!keyboard || Platform.OS === 'web') return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const onShow = Keyboard.addListener(showEvent, (event) => {
      setKeyboardVisible(true);
      if (Platform.OS === 'android') {
        keyboardFrameRef.current = {
          screenY: event.endCoordinates?.screenY ?? 0,
          height: event.endCoordinates?.height ?? 0,
        };
        syncAndroidKeyboardInset();
      }
      requestAnimationFrame(scrollFocusedIntoView);
    });
    const onHide = Keyboard.addListener(hideEvent, () => {
      keyboardFrameRef.current = null;
      setKeyboardVisible(false);
      setAndroidKeyboardInset(0);
    });
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [keyboard, scrollFocusedIntoView, syncAndroidKeyboardInset]);

  // The floating bar can overlap a scroll view nested in a project stack.
  // Reserve room at the end while keeping content visible underneath the glass on scroll.
  const tabClearance = tabBar === 'native' && !keyboardVisible ? { paddingBottom: bottom + 88 } : undefined;
  const safeEdges = tabBar !== 'hidden' || keyboardVisible ? ['top', 'left', 'right'] as const : undefined;
  const frameStyle = [styles.frame, compactWidth && styles.compactFrame, workspace && styles.workspaceFrame];
  return <View style={styles.root}>
    <ScreenOverlayContext.Provider value={setOverlay}>
      <RefreshScopeContext.Provider value={refreshCoordinator.registry}>
        <KeyboardAvoidingView style={styles.safe} enabled={keyboard} behavior={keyboard && Platform.OS === 'ios' ? 'padding' : undefined}>
          <SafeAreaView style={styles.safe} edges={safeEdges}>
            <View ref={containerRef} style={styles.safe} onLayout={syncAndroidKeyboardInset}>
              {header ? <View style={[frameStyle, styles.header]}>{header}</View> : null}
              <View style={[styles.safe, androidKeyboardInset > 0 && { paddingBottom: androidKeyboardInset }]}>
                <ScrollToFocusedInput.Provider value={keyboard ? scrollFocusedIntoView : null}>
                  <ScrollView ref={scrollRef} scrollEnabled={scrollEnabled}
                    contentContainerStyle={[frameStyle, styles.content, !!header && styles.withHeader, keyboardVisible && styles.keyboardContent, tabClearance]}
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                    refreshControl={canRefresh ? (
                      <RefreshControl
                        refreshing={pullRefreshing || refreshing}
                        onRefresh={handleRefresh}
                        tintColor={color.blue}
                        colors={[color.blue]}
                        progressBackgroundColor={color.panel}
                      />
                    ) : undefined}
                    scrollEventThrottle={16}
                    onScroll={(event) => { scrollY.current = event.nativeEvent.contentOffset.y; }}
                    onLayout={(event) => {
                      viewportHeight.current = event.nativeEvent.layout.height;
                      if (keyboard && keyboardVisible) scrollFocusedIntoView();
                    }}>
                    {children}
                  </ScrollView>
                </ScrollToFocusedInput.Provider>
              </View>
              {footer && !keyboardVisible ? <View style={[frameStyle, styles.footer]}>{footer}</View> : null}
            </View>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </RefreshScopeContext.Provider>
    </ScreenOverlayContext.Provider>
    {overlay ? <View style={[StyleSheet.absoluteFill, styles.overlay]}>{overlay}</View> : null}
  </View>;
}

export function Action({ label, onPress, icon = 'arrow', secondary = false, busy = false, testID }: {
  label: string; onPress: () => void; icon?: 'arrow' | 'back' | 'refresh' | 'lock' | 'exit' | 'check'; secondary?: boolean; busy?: boolean; testID?: string;
}) {
  const color = usePalette();
  const styles = useStyles();
  const reduced = useReducedMotion();
  const glass = useGlassControls();
  const [scale] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduced || busy) { scale.stopAnimation(); scale.setValue(1); }
    return () => { scale.stopAnimation(); };
  }, [busy, reduced, scale]);
  const pressIn = () => {
    if (reduced) return;
    Animated.timing(scale, { toValue: 0.975, duration: 105, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  };
  const pressOut = () => {
    if (reduced) return;
    Animated.spring(scale, { toValue: 1, stiffness: 350, damping: 24, mass: 0.75, useNativeDriver: true }).start();
  };
  return <Animated.View style={{ transform: [{ scale: reduced ? 1 : scale }] }}>
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ busy, disabled: busy }}
      disabled={busy} onPressIn={pressIn} onPressOut={pressOut} onPress={onPress}
      style={({ pressed }) => [styles.action, glass ? styles.glassAction : secondary ? styles.secondary : styles.primary,
        pressed && !glass && styles.pressed]}>
      <GlassLayer radius={26} accent={!secondary} />
      <Text style={[styles.actionLabel, { color: glass || secondary ? color.text : color.onButton }]}>{label}</Text>
      <Icon name={icon} tint={secondary ? color.blue : glass ? color.text : color.onButton} />
    </Pressable>
  </Animated.View>;
}

export function DetailRecord({ rows, selectable = false }: { rows: readonly (readonly [label: string, value: string, key?: string | number])[]; selectable?: boolean }) {
  const styles = useStyles();
  const type = useTypography();
  return <View style={styles.record}>
    {rows.map(([label, value, key], index) => <View key={key ?? label} style={[styles.detail, index > 0 && styles.divided]}>
      <Text style={type.caption}>{label}</Text>
      <Text selectable={selectable && !!value} style={value ? styles.value : type.caption}>{value || 'Not provided'}</Text>
    </View>)}
  </View>;
}

export const useTypography = createThemedStyles((color) => ({
  eyebrow: { color: color.cyan, fontSize: 13, fontWeight: '500' },
  title: { color: color.text, fontSize: 36, lineHeight: 44, letterSpacing: -0.7, fontWeight: '500' },
  body: { color: color.muted, fontSize: 16, lineHeight: 24 },
  caption: { color: color.subtle, fontSize: 13, lineHeight: 20 },
}));

const useStyles = createThemedStyles((color) => ({
  root: { flex: 1, backgroundColor: color.base },
  overlay: { backgroundColor: color.base, zIndex: 20, elevation: 20 },
  safe: { flex: 1 },
  frame: { width: '100%', maxWidth: 525, alignSelf: 'center', paddingHorizontal: 24 },
  compactFrame: { paddingHorizontal: 18 },
  workspaceFrame: { maxWidth: 920, paddingHorizontal: 20 },
  content: { flexGrow: 1, paddingTop: 16, paddingBottom: 24 },
  keyboardContent: { paddingBottom: 32 },
  withHeader: { paddingTop: 10 },
  header: { paddingTop: 8, paddingBottom: 8, gap: 8 },
  footer: { paddingTop: 10, paddingBottom: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.edge },
  action: { minHeight: 48, paddingVertical: 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, borderRadius: 8 },
  glassAction: { minHeight: 52, borderRadius: 26, paddingHorizontal: 20 },
  primary: { backgroundColor: color.lightButton },
  secondary: { backgroundColor: color.panel, borderWidth: 1, borderColor: color.edge },
  pressed: { opacity: 0.86 },
  actionLabel: { flexShrink: 1, fontSize: 16, fontWeight: '600' },
  record: { borderRadius: 12, backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, paddingHorizontal: 16 },
  detail: { minHeight: 56, paddingVertical: 12, justifyContent: 'center', gap: 4 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.edge },
  value: { color: color.text, fontSize: 17, fontWeight: '500' },
}));
