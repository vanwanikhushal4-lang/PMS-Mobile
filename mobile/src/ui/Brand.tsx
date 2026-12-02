import { useFocusEffect } from 'expo-router';
import { useCallback, useState, type PropsWithChildren } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { GlassLayer, useGlassControls } from './Glass';
import { useArrival, useReducedMotion } from './motion';
import { createThemedStyles } from './theme';

const mark = require('../../assets/velox-mark.png');
const markSize = 38;
const frameRadius = 14;

export function VeloxMark({ prominent = false }: { prominent?: boolean }) {
  const styles = useStyles();
  const glass = useGlassControls();
  const reduced = useReducedMotion();
  const [phase] = useState(() => new Animated.Value(reduced ? 1 : 0));

  useFocusEffect(useCallback(() => {
    if (reduced) {
      phase.setValue(1);
      return;
    }
    phase.setValue(0);
    const reveal = Animated.spring(phase, {
      toValue: 1,
      stiffness: 180,
      damping: 15,
      mass: 0.85,
      useNativeDriver: true,
      isInteraction: false,
    });
    reveal.start();
    return () => reveal.stop();
  }, [phase, reduced]));

  const opacity = reduced ? 1 : phase.interpolate({
    inputRange: [0, 1], outputRange: [0.2, 1], extrapolate: 'clamp',
  });
  const rotate = reduced ? '0deg' : phase.interpolate({
    inputRange: [0, 1], outputRange: ['-11deg', '0deg'],
  });
  const scale = reduced ? 1 : phase.interpolate({ inputRange: [0, 1], outputRange: [0.78, 1] });

  return <View aria-hidden style={[styles.plate, prominent && styles.largePlate, glass && styles.glassPlate]}>
    {glass ? <GlassLayer radius={prominent ? 16 : frameRadius} /> : null}
    <Animated.Image source={mark} resizeMode="contain" fadeDuration={0}
      style={[styles.mark, prominent && styles.largeMark, { opacity, transform: [{ rotate }, { scale }] }]} />
  </View>;
}

export function BrandedTopBar({ children }: PropsWithChildren) {
  const styles = useStyles();
  const glass = useGlassControls();
  return <View style={styles.bar}>
    <View style={[styles.navigation, glass && styles.glassNavigation]}>
      {glass ? <GlassLayer radius={24} /> : null}
      {children}
    </View>
    <VeloxMark />
  </View>;
}

export function WorkspaceHeading({ title }: { title: string }) {
  const styles = useStyles();
  const glass = useGlassControls();
  const entrance = useArrival(0, 9);
  return <Animated.View style={[styles.heading, entrance]}>
    <View style={[styles.titleFrame, glass && styles.glassFrame]}>
      {glass ? <GlassLayer radius={frameRadius} /> : null}
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
    </View>
    <VeloxMark />
  </Animated.View>;
}

const useStyles = createThemedStyles((color) => ({
  plate: { width: markSize, height: markSize, borderRadius: frameRadius, alignItems: 'center', justifyContent: 'center', backgroundColor: color.panel },
  largePlate: { width: 44, height: 44, borderRadius: 16 },
  glassPlate: { backgroundColor: 'transparent' },
  mark: { width: 20, height: 20 },
  largeMark: { width: 29, height: 29 },
  bar: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  navigation: { flexShrink: 1 },
  glassNavigation: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  titleFrame: { flex: 1, minHeight: markSize, justifyContent: 'center', paddingHorizontal: 12,
    borderRadius: frameRadius, backgroundColor: color.panel, borderColor: color.edge, borderWidth: StyleSheet.hairlineWidth },
  glassFrame: { backgroundColor: 'transparent', borderColor: 'transparent' },
  title: { color: color.text, fontSize: 26, lineHeight: 34, letterSpacing: -0.65, fontWeight: '700' },
}));
