import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type PropsWithChildren } from 'react';
import { Animated, PanResponder, Platform, Pressable, Text, View, type GestureResponderEvent, type ViewStyle } from 'react-native';
import { clampChart, fitChart, zoomChart, type Camera, type Point, type Size } from '../../../domain/reports/task-chart';
import { useReducedMotion } from '../../../theme/motion';
import { createThemedStyles } from '../../../theme/theme';

function fingers(event: GestureResponderEvent, origin: Point) {
  const [first, second] = event.nativeEvent.touches;
  if (!first) return null;
  return {
    point: {
      x: (first.pageX + (second?.pageX ?? first.pageX)) / 2 - origin.x,
      y: (first.pageY + (second?.pageY ?? first.pageY)) / 2 - origin.y,
    },
    span: second ? Math.max(1, Math.hypot(second.pageX - first.pageX, second.pageY - first.pageY)) : null,
  };
}

const initialCamera = { x: 0, y: 0, scale: 1 };
const maxScale = 2.8;
const spring = { damping: 27, stiffness: 215, mass: 0.8, useNativeDriver: true, overshootClamping: true };
const browserGestureStyle = Platform.OS === 'web' ? { touchAction: 'none', userSelect: 'none' } as ViewStyle : undefined;

export function TaskChartCamera({ scene, children }: PropsWithChildren<{ scene: Size }>) {
  const styles = useStyles();
  const reduced = useReducedMotion();
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [x] = useState(() => new Animated.Value(0));
  const [y] = useState(() => new Animated.Value(0));
  const [scale] = useState(() => new Animated.Value(1));
  const actual = useRef<Camera>(initialCamera);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const stage = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef<Point>({ x: 0, y: 0 });
  const gesture = useRef<{ camera: Camera; touch: NonNullable<ReturnType<typeof fingers>> } | null>(null);

  useEffect(() => {
    const subscriptions = ([
      ['x', x], ['y', y], ['scale', scale],
    ] as const).map(([key, value]) => [value, value.addListener((event) => {
      if (animation.current) actual.current = { ...actual.current, [key]: event.value };
    })] as const);
    return () => {
      animation.current?.stop();
      for (const [value, subscription] of subscriptions) value.removeListener(subscription);
    };
  }, [x, y, scale]);

  const fit = useMemo(() => fitChart(scene, viewport), [scene, viewport]);

  const place = useCallback((camera: Camera, animated = false) => {
    animation.current?.stop();
    const next = clampChart(camera, scene, viewport);
    if (animated && !reduced) {
      const transition = Animated.parallel([
        Animated.spring(x, { ...spring, toValue: next.x }),
        Animated.spring(y, { ...spring, toValue: next.y }),
        Animated.spring(scale, { ...spring, toValue: next.scale }),
      ]);
      animation.current = transition;
      transition.start(({ finished }) => {
        if (animation.current !== transition) return;
        animation.current = null;
        if (finished) actual.current = next;
      });
    } else {
      animation.current = null;
      actual.current = next;
      x.setValue(next.x);
      y.setValue(next.y);
      scale.setValue(next.scale);
    }
  }, [reduced, scene, viewport, x, y, scale]);

  useEffect(() => {
    if (!viewport.width || !viewport.height) return;
    const startScale = Math.max(0.63, fit.scale);
    place(zoomChart(fit, startScale, { x: viewport.width / 2, y: viewport.height / 2 }));
    stage.current?.measure((_x, _y, _w, _h, pageX, pageY) => { origin.current = { x: pageX, y: pageY }; });
  }, [fit, place, viewport]);

  const limitZoom = useCallback((value: number) => Math.max(fit.scale, Math.min(value, maxScale)), [fit.scale]);

  // PanResponder.create registers handlers. React Native invokes them after render.
  // eslint-disable-next-line react-hooks/refs
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onStartShouldSetPanResponderCapture: (event) => event.nativeEvent.touches.length > 1,
    onMoveShouldSetPanResponderCapture: (event, state) =>
      event.nativeEvent.touches.length > 1 || Math.hypot(state.dx, state.dy) > 5,
    onPanResponderGrant: (event) => {
      animation.current?.stop();
      const touch = fingers(event, origin.current);
      gesture.current = touch ? { camera: actual.current, touch } : null;
    },
    onPanResponderMove: (event) => {
      const touch = fingers(event, origin.current);
      if (!touch) return;
      const previous = gesture.current;
      if (!previous || (previous.touch.span === null) !== (touch.span === null)) {
        gesture.current = { camera: actual.current, touch };
        return;
      }
      const nextScale = touch.span && previous.touch.span
        ? limitZoom(previous.camera.scale * touch.span / previous.touch.span)
        : previous.camera.scale;
      place(zoomChart(previous.camera, nextScale, previous.touch.point, touch.point));
    },
    onPanResponderRelease: (_event, state) => {
      if (gesture.current?.touch.span === null && !reduced) {
        const current = actual.current;
        const limit = (value: number) => Math.max(-210, Math.min(210, value * 125));
        place({ ...current, x: current.x + limit(state.vx), y: current.y + limit(state.vy) }, true);
      }
      gesture.current = null;
    },
    onPanResponderTerminate: () => { gesture.current = null; },
    onPanResponderTerminationRequest: () => false,
  }), [limitZoom, place, reduced]);

  function zoom(multiplier: number) {
    const current = actual.current;
    place(zoomChart(current, limitZoom(current.scale * multiplier), { x: viewport.width / 2, y: viewport.height / 2 }), true);
  }

  return <View style={styles.frame}>
    <View ref={stage} collapsable={false} style={[styles.stage, browserGestureStyle]} testID="task-chart-canvas"
      onLayout={({ nativeEvent }) => {
        const { width, height } = nativeEvent.layout;
        setViewport((old) => old.width === width && old.height === height ? old : { width, height });
      }} {...responder.panHandlers}>
      {viewport.width > 0 && viewport.height > 0 ? <Animated.View style={[styles.scene, scene, {
        transform: [{ translateX: x }, { translateY: y }, { scale }],
      }]}>
        {children}
      </Animated.View> : null}
    </View>
    <View style={styles.controls}>
      <Text style={styles.hint}>Drag to move · Pinch to zoom</Text>
      <View style={styles.zoom}>
        <CameraButton title="−" label="Zoom out" onPress={() => zoom(1 / 1.35)} />
        <CameraButton title="Fit" label="Fit chart" onPress={() => place(fit, true)} />
        <CameraButton title="+" label="Zoom in" onPress={() => zoom(1.35)} />
      </View>
    </View>
  </View>;
}

function CameraButton({ title, label, onPress }: { title: string; label: string; onPress: () => void }) {
  const styles = useStyles();
  return <Pressable accessibilityRole="button" accessibilityLabel={label}
    testID={`task-chart-${label.toLowerCase().replaceAll(' ', '-')}`} onPress={onPress}
    style={({ pressed }) => [styles.control, pressed && styles.pressed]}><Text style={styles.controlLabel}>{title}</Text></Pressable>;
}

const useStyles = createThemedStyles((color) => ({
  frame: { flex: 1, minHeight: 164, borderRadius: 24, borderWidth: 1, borderColor: color.edge, backgroundColor: color.base, overflow: 'hidden' },
  stage: { flex: 1, overflow: 'hidden', backgroundColor: color.base },
  scene: { position: 'absolute', top: 0, left: 0, transformOrigin: 'top left' },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10,
    borderTopWidth: 1, borderTopColor: color.edge, backgroundColor: color.panel },
  hint: { fontSize: 12, color: color.subtle, flexShrink: 1, marginVertical: 6 },
  zoom: { flexDirection: 'row' },
  control: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  controlLabel: { color: color.blue, fontSize: 15, fontWeight: '600' },
  pressed: { backgroundColor: color.edge, borderRadius: 10 },
}));
