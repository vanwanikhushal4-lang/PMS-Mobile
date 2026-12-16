import { useFocusEffect } from 'expo-router';
import { useCallback, useState, type PropsWithChildren, type ReactNode } from 'react';
import { Animated, Text, View } from 'react-native';
import { useArrival, useReducedMotion } from '../../theme/motion';
import { createThemedStyles } from '../../theme/theme';

const mark = require('../../../assets/velox-mark.png');
const markSize = 38;

export function VeloxMark({ prominent = false }: { prominent?: boolean }) {
  const styles = useStyles();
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

  return <View aria-hidden style={[styles.markSlot, prominent && styles.largeMarkSlot]}>
    <Animated.Image source={mark} resizeMode="contain" fadeDuration={0}
      style={[styles.mark, prominent && styles.largeMark, { opacity, transform: [{ rotate }, { scale }] }]} />
  </View>;
}

export function BrandedTopBar({ children }: PropsWithChildren) {
  const styles = useStyles();
  return <View style={styles.bar}>
    <View style={styles.navigation}>{children}</View>
    <VeloxMark />
  </View>;
}

export function WorkspaceNavigation({ children, trailing }: PropsWithChildren<{ trailing?: ReactNode }>) {
  const styles = useStyles();
  return <View style={styles.controls}>{children}{trailing ? <View style={styles.trailing}>{trailing}</View> : null}</View>;
}

export function WorkspaceHeading({ title }: { title: string }) {
  const styles = useStyles();
  const entrance = useArrival(0, 9);
  return <Animated.View style={[styles.heading, entrance]}>
    <Text accessibilityRole="header" style={styles.title}>{title}</Text>
    <VeloxMark />
  </Animated.View>;
}

const useStyles = createThemedStyles((color) => ({
  markSlot: { width: markSize, height: markSize, alignItems: 'center', justifyContent: 'center' },
  largeMarkSlot: { width: 44, height: 44 },
  mark: { width: 20, height: 20 },
  largeMark: { width: 29, height: 29 },
  bar: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  navigation: { flexShrink: 1 },
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  trailing: { marginStart: 'auto' },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, color: color.text, fontSize: 26, lineHeight: 34, letterSpacing: -0.65, fontWeight: '700' },
}));
