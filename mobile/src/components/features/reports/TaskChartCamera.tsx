import { useEffect, useId, useMemo, useState, type PropsWithChildren } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture, usePinchGesture, useSimultaneousGestures } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import Svg, { Circle, Defs, Pattern, Rect } from 'react-native-svg';
import { clampChart, fitChart, zoomChart, type Camera, type Point, type Size } from '../../../domain/reports/task-chart';
import { useReducedMotion } from '../../../theme/motion';
import { createThemedStyles, usePalette } from '../../../theme/theme';

const maxScale = 2.8;
const spring = { damping: 28, stiffness: 215, mass: 0.8, overshootClamping: true };

export function TaskChartCamera({ scene: { width: sceneWidth, height: sceneHeight }, initialFit = false, children }: PropsWithChildren<{ scene: Size; initialFit?: boolean }>) {
  const styles = useStyles();
  const color = usePalette();
  const patternId = `chart-grid-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const reduced = useReducedMotion();
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const scale = useSharedValue(1);
  const pinchOrigin = useSharedValue<Point>({ x: 0, y: 0 });
  const pinchCamera = useSharedValue<Camera>({ x: 0, y: 0, scale: 1 });
  const pinchFactor = useSharedValue(1);
  const pinching = useSharedValue(false);
  const scene = useMemo(() => ({ width: sceneWidth, height: sceneHeight }), [sceneWidth, sceneHeight]);
  const fit = useMemo(() => fitChart(scene, viewport), [scene, viewport]);

  function current(): Camera {
    'worklet';
    return { x: x.get(), y: y.get(), scale: scale.get() };
  }

  function stop() {
    'worklet';
    cancelAnimation(x);
    cancelAnimation(y);
    cancelAnimation(scale);
  }

  function place(camera: Camera, animated = false) {
    'worklet';
    const next = clampChart(camera, scene, viewport);
    if (animated && !reduced) {
      x.set(withSpring(next.x, spring));
      y.set(withSpring(next.y, spring));
      scale.set(withSpring(next.scale, spring));
    } else {
      stop();
      x.set(next.x);
      y.set(next.y);
      scale.set(next.scale);
    }
  }

  function limitZoom(value: number) {
    'worklet';
    return Math.min(maxScale, Math.max(fit.scale, value));
  }

  useEffect(() => {
    if (viewport.width <= 0 || viewport.height <= 0) return;
    const startScale = initialFit ? fit.scale : Math.max(0.63, fit.scale);
    const next = clampChart(zoomChart(fit, startScale, { x: viewport.width / 2, y: viewport.height / 2 }), scene, viewport);
    x.set(next.x);
    y.set(next.y);
    scale.set(next.scale);
    return () => {
      cancelAnimation(x);
      cancelAnimation(y);
      cancelAnimation(scale);
    };
  }, [fit, initialFit, scene, viewport, x, y, scale]);

  const pan = usePanGesture({
    minDistance: 4,
    averageTouches: true,
    activeCursor: 'grabbing',
    onActivate: () => {
      'worklet';
      stop();
    },
    onUpdate: (event) => {
      'worklet';
      if (pinching.get() || event.numberOfPointers > 1) return;
      const camera = current();
      place({ ...camera, x: camera.x + event.changeX, y: camera.y + event.changeY });
    },
    onDeactivate: (event) => {
      'worklet';
      if (event.canceled || pinching.get() || reduced) return;
      const camera = current();
      const dx = Math.max(-180, Math.min(180, event.velocityX * 0.14));
      const dy = Math.max(-180, Math.min(180, event.velocityY * 0.14));
      place({ ...camera, x: camera.x + dx, y: camera.y + dy }, true);
    },
  });

  const pinch = usePinchGesture({
    onActivate: (event) => {
      'worklet';
      stop();
      pinching.set(true);
      pinchCamera.set(current());
      pinchOrigin.set({ x: event.focalX, y: event.focalY });
      pinchFactor.set(Math.max(0.001, event.scale));
    },
    onUpdate: (event) => {
      'worklet';
      const start = pinchCamera.get();
      place(zoomChart(start, limitZoom(start.scale * event.scale / pinchFactor.get()), pinchOrigin.get(),
        { x: event.focalX, y: event.focalY }));
    },
    onFinalize: () => {
      'worklet';
      pinching.set(false);
    },
  });

  const gesture = useSimultaneousGestures(pan, pinch);
  const transform = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  function zoom(multiplier: number) {
    const camera = current();
    place(zoomChart(camera, limitZoom(camera.scale * multiplier), { x: viewport.width / 2, y: viewport.height / 2 }), true);
  }

  function panBy(horizontal: number, vertical: number) {
    const camera = current();
    place({
      ...camera,
      x: camera.x + horizontal * viewport.width * 0.45,
      y: camera.y + vertical * viewport.height * 0.45,
    }, true);
  }

  return <GestureHandlerRootView style={styles.frame}>
    <View style={styles.stage} testID="task-chart-canvas" onLayout={({ nativeEvent }) => {
      const { width, height } = nativeEvent.layout;
      setViewport((old) => old.width === width && old.height === height ? old : { width, height });
    }}>
      {viewport.width > 0 && viewport.height > 0 ? (
        <Svg width={viewport.width} height={viewport.height} style={StyleSheet.absoluteFill} pointerEvents="none" aria-hidden>
          <Defs><Pattern id={patternId} width={18} height={18} patternUnits="userSpaceOnUse">
            <Circle cx={2} cy={2} r={1} fill={color.edge} />
          </Pattern></Defs>
          <Rect width={viewport.width} height={viewport.height} fill={`url(#${patternId})`} />
        </Svg>
      ) : null}
      <GestureDetector gesture={gesture} touchAction="none" userSelect="none">
        <View collapsable={false} style={styles.detector}>
          {viewport.width > 0 && viewport.height > 0 ? <Animated.View style={[styles.scene, scene, transform]}>
            {children}
          </Animated.View> : null}
        </View>
      </GestureDetector>
    </View>
    <View style={styles.controls}>
      <Text style={styles.hint}>Drag to move · Pinch to zoom</Text>
      <View style={styles.navigation}>
        <View style={styles.buttonGroup}>
          <CameraButton title="←" label="Move view left" onPress={() => panBy(1, 0)} />
          <CameraButton title="↑" label="Move view up" onPress={() => panBy(0, 1)} />
          <CameraButton title="↓" label="Move view down" onPress={() => panBy(0, -1)} />
          <CameraButton title="→" label="Move view right" onPress={() => panBy(-1, 0)} />
        </View>
        <View style={[styles.buttonGroup, styles.zoom]}>
          <CameraButton title="−" label="Zoom out" onPress={() => zoom(1 / 1.35)} />
          <CameraButton title="Fit" label="Fit chart" onPress={() => place(fit, true)} />
          <CameraButton title="+" label="Zoom in" onPress={() => zoom(1.35)} />
        </View>
      </View>
    </View>
  </GestureHandlerRootView>;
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
  detector: { flex: 1, overflow: 'hidden' },
  scene: { position: 'absolute', top: 0, left: 0, transformOrigin: 'top left' },
  controls: { justifyContent: 'space-between', paddingHorizontal: 4,
    borderTopWidth: 1, borderTopColor: color.edge, backgroundColor: color.panel },
  hint: { fontSize: 12, color: color.subtle, marginTop: 8, textAlign: 'center' },
  navigation: { flexDirection: 'row', alignItems: 'center' },
  buttonGroup: { flexDirection: 'row', flex: 4, minWidth: 0, alignItems: 'center' },
  zoom: { flex: 3, borderLeftWidth: 1, borderLeftColor: color.edge },
  control: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  controlLabel: { color: color.blue, fontSize: 15, fontWeight: '600' },
  pressed: { backgroundColor: color.edge, borderRadius: 10 },
}));
