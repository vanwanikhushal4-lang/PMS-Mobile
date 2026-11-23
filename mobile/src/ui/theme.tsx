import { File, Paths } from 'expo-file-system';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Appearance, Platform, StyleSheet, View, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';

type Mode = 'light' | 'dark';

const light = {
  base: '#F5F7FA', panel: '#FFFFFF', raised: '#EDF1F6', edge: '#D2DBE5', text: '#152236',
  muted: '#43536A', subtle: '#52647B', blue: '#1C5196', cyan: '#1C5196',
  lightButton: '#1C5196', onButton: '#FFFFFF', success: '#176344', error: '#A52D30',
  accentSurface: '#E4EDFA', accentPressed: '#D9E7F9', accentBorder: '#A7BDDB',
  boardLane: '#EBF0F7', boardCard: '#FFFFFF', boardEdge: '#CCD8E7',
  todo: '#475E7D', other: '#745415', glassTint: 'rgba(94, 152, 234, 0.27)',
  switchTrack: '#7588A1', switchThumb: '#FFFFFF', switchGlyph: '#344962',
};

export type Palette = typeof light;

const palettes: Record<Mode, Palette> = {
  light,
  dark: {
    base: '#111419', panel: '#191D24', raised: '#242932', edge: '#323A46', text: '#F0F3F8',
    muted: '#B5BEC9', subtle: '#929EAB', blue: '#95BFFF', cyan: '#95BFFF',
    lightButton: '#A9C8FA', onButton: '#111C2A', success: '#91D7B6', error: '#F4ADA5',
    accentSurface: '#1D293B', accentPressed: '#24344B', accentBorder: '#435A7A',
    boardLane: '#1B2534', boardCard: '#222D3D', boardEdge: '#3A4658',
    todo: '#A6BDDB', other: '#DCC286', glassTint: 'rgba(73, 139, 234, 0.47)',
    switchTrack: '#61748D', switchThumb: '#E6F0FF', switchGlyph: '#193753',
  },
};

const AppearancePreference = createContext<{ mode: Mode; setMode: (mode: Mode) => void }>({
  mode: 'light',
  setMode: () => {},
});
const preferenceKey = 'scm.mobile.appearance.v1';

function preferenceFile() {
  return new File(Paths.document, `.${preferenceKey}`);
}

async function readMode() {
  const value = Platform.OS === 'web'
    ? globalThis.localStorage?.getItem(preferenceKey)
    : await preferenceFile().text();
  return value === 'dark' ? 'dark' : 'light';
}

async function saveMode(mode: Mode) {
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(preferenceKey, mode);
  else await preferenceFile().write(mode);
}

export function AppAppearanceProvider({ children }: PropsWithChildren) {
  const [savedMode, setSavedMode] = useState<Mode | null>(null);
  const writes = useRef(Promise.resolve());
  const mode = savedMode ?? 'light';

  useEffect(() => {
    let active = true;
    void readMode().then(
      (stored) => { if (active) setSavedMode(stored); },
      () => { if (active) setSavedMode('light'); },
    );
    return () => { active = false; };
  }, []);

  useLayoutEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof document !== 'undefined') document.documentElement.style.colorScheme = mode;
    } else {
      Appearance.setColorScheme(mode);
    }
  }, [mode]);

  const setMode = useCallback((next: Mode) => {
    setSavedMode(next);
    writes.current = writes.current.then(() => saveMode(next)).catch(() => {});
  }, []);

  if (savedMode === null) return <View style={styles.loading} />;
  return <AppearancePreference.Provider value={{ mode, setMode }}>{children}</AppearancePreference.Provider>;
}

export function useAppAppearance() {
  return useContext(AppearancePreference);
}

export function usePalette() {
  return palettes[useAppAppearance().mode];
}

type NamedStyles = Record<string, ViewStyle | TextStyle | ImageStyle>;

export function createThemedStyles<S extends NamedStyles>(
  makeStyles: (color: Palette) => S & NamedStyles,
) {
  const styles = {
    light: StyleSheet.create(makeStyles(palettes.light)),
    dark: StyleSheet.create(makeStyles(palettes.dark)),
  };
  return function useStyles() {
    return styles[useAppAppearance().mode];
  };
}

const styles = StyleSheet.create({ loading: { flex: 1, backgroundColor: light.base } });
