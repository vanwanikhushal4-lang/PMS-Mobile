import { useLayoutEffect, useState } from 'react';
import { Animated, I18nManager, Platform, Pressable, Text, View } from 'react-native';
import { Icon } from './Primitives';
import { useReducedMotion } from '../../theme/motion';
import { createThemedStyles, useAppAppearance, usePalette } from '../../theme/theme';

export function AppearanceSwitch() {
  const { mode, setMode } = useAppAppearance();
  const color = usePalette();
  const styles = useStyles();
  const reduced = useReducedMotion();
  const dark = mode === 'dark';
  const destination = dark ? 1 : 0;
  const [position] = useState(() => new Animated.Value(destination));
  const [focused, setFocused] = useState(false);

  useLayoutEffect(() => {
    if (reduced) {
      position.setValue(destination);
      return;
    }
    const motion = Animated.spring(position, {
      toValue: destination, stiffness: 350, damping: 28, mass: 0.85,
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    motion.start();
    return () => motion.stop();
  }, [destination, position, reduced]);

  const travel = I18nManager.isRTL ? -24 : 24;
  const translateX = reduced ? travel * destination : position.interpolate({
    inputRange: [0, 1], outputRange: [0, travel], extrapolate: 'clamp',
  });
  const lightIcon = reduced ? 1 - destination : position.interpolate({
    inputRange: [0, 1], outputRange: [1, 0], extrapolate: 'clamp',
  });
  const darkIcon = reduced ? destination : position.interpolate({
    inputRange: [0, 1], outputRange: [0, 1], extrapolate: 'clamp',
  });

  const toggle = () => setMode(dark ? 'light' : 'dark');
  return <Pressable testID="appearance-switch" accessibilityRole="switch"
    accessibilityLabel="Dark Mode" aria-checked={dark} onPress={toggle}
    onKeyDown={(event) => {
      if (Platform.OS !== 'web' || !('key' in event) || event.key !== ' ') return;
      event.preventDefault();
      if (!('repeat' in event && event.repeat)) toggle();
    }}
    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    style={({ pressed }) => [styles.row, focused && styles.focused, pressed && styles.pressed]}>
    <Text style={styles.label}>Dark Mode</Text>
    <View aria-hidden style={styles.track}>
      <Animated.View style={[styles.thumb, { transform: [{ translateX }] }]}>
        <Animated.View style={[styles.glyph, { opacity: lightIcon }]}>
          <Icon name="sun" size={16} tint={color.switchGlyph} />
        </Animated.View>
        <Animated.View style={[styles.glyph, { opacity: darkIcon }]}>
          <Icon name="moon" size={16} tint={color.switchGlyph} />
        </Animated.View>
      </Animated.View>
    </View>
  </Pressable>;
}

const useStyles = createThemedStyles((color) => ({
  row: {
    minHeight: 60, paddingVertical: 12, paddingHorizontal: 16, gap: 16,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: color.panel, borderColor: color.edge, borderWidth: 1, borderRadius: 12,
  },
  focused: { borderColor: color.blue },
  pressed: { backgroundColor: color.raised },
  label: { flex: 1, color: color.text, fontSize: 16, fontWeight: '600' },
  track: { width: 60, height: 36, borderRadius: 18, backgroundColor: color.switchTrack, justifyContent: 'center' },
  thumb: { position: 'absolute', start: 4, width: 28, height: 28, borderRadius: 14, backgroundColor: color.switchThumb },
  glyph: { position: 'absolute', inset: 0, justifyContent: 'center', alignItems: 'center' },
}));
