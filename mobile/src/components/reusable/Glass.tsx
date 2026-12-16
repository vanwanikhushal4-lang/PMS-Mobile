import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { createContext, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { useAppAppearance, usePalette } from '../../theme/theme';

const GlassControls = createContext(false);
export const TabBarMode = createContext<'hidden' | 'native' | 'inline'>('hidden');

export function hasNativeGlass() {
  return Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
}

export function GlassProvider({ children }: PropsWithChildren) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (!hasNativeGlass()) return;
    let active = true;
    let receivedChange = false;
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', (reduced) => {
      receivedChange = true;
      setEnabled(!reduced);
    });
    void AccessibilityInfo.isReduceTransparencyEnabled().then((reduced) => {
      if (active && !receivedChange) setEnabled(!reduced);
    }, () => {});
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return <GlassControls.Provider value={enabled}>{children}</GlassControls.Provider>;
}

export function useGlassControls() {
  return useContext(GlassControls);
}

export function GlassLayer({ radius, accent = false }: { radius: number; accent?: boolean }) {
  const { mode } = useAppAppearance();
  const color = usePalette();
  const enabled = useGlassControls();
  if (!enabled) return null;
  return <GlassView
    pointerEvents="none"
    accessibilityElementsHidden
    glassEffectStyle="regular"
    colorScheme={mode}
    tintColor={accent ? color.glassTint : undefined}
    style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
  />;
}
