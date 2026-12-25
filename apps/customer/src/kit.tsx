// Small UI kit + API/auth plumbing shared (by copy) between the customer and worker apps.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator, Alert, Animated, Image, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, useColorScheme,
  type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { useFocusEffect } from '@react-navigation/native';
import { Check, ChevronRight, Droplets, Info, Moon, Search, ShieldCheck, Smartphone, Star, Sun, Sun as SunIcon, Wrench, type LucideIcon } from 'lucide-react-native';
import { clearOffline, initOffline, isLocal, keepPhoto, onResult, onSent, openOffline, readCache, setReachable, unsentCount, writeCache } from './offline';
import { forgetPush } from './push';
import { createApi, STATUS_COLORS, STATUS_LABELS, currentStageIndex, type BookingStatus, type Stage } from '@shared';

// ---------------------------------------------------------------- API
/** API lives on the same PC as the Expo dev server, port 4000. Override with EXPO_PUBLIC_API_URL. */
export function apiHost(): string {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (env) return env.replace(/\/$/, '');
  const hostUri = Constants.expoConfig?.hostUri || '';
  const host = hostUri.split(':')[0] || 'localhost';
  return `http://${host}:4000`;
}
let TOKEN: string | null = null;
/**
 * Yes/No confirmation that works on phones and on the web build (Alert buttons do nothing on web).
 */
export function confirmAction(title: string, message: string, yesText: string, onYes: () => void, destructive = false) {
  if (Platform.OS === 'web') {
    if (window.confirm(message ? `${title}\n\n${message}` : title)) onYes();
    return;
  }
  Alert.alert(title, message, [{ text: 'No', style: 'cancel' }, { text: yesText, style: destructive ? 'destructive' : 'default', onPress: onYes }]);
}

export const api = createApi(() => apiHost() + '/api', () => TOKEN, setReachable);
initOffline(api);
export const fileUrl = (u?: string | null) => (u ? (u.startsWith('http') || isLocal(u) ? u : apiHost() + u) : undefined);

// ---------------------------------------------------------------- auth context
type AuthState = { token: string | null; user: any; ready: boolean; signIn: (t: string, u: any) => Promise<void>; signOut: () => Promise<void>; askSignOut: () => void; setUser: (u: any) => void };
const AuthCtx = createContext<AuthState>(null as any);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ storageKey, children }: { storageKey: string; children: ReactNode }) {
  const userCacheKey = `${storageKey}:user`;
  const [token, setTok] = useState<string | null>(null);
  const [user, setUserState] = useState<any>(null);
  const [ready, setReady] = useState(false);

  const setUser = useCallback(
    (u: any) => {
      setUserState(u);
      if (u) AsyncStorage.setItem(userCacheKey, JSON.stringify(u)).catch(() => {});
      else AsyncStorage.removeItem(userCacheKey).catch(() => {});
    },
    [userCacheKey],
  );

  useEffect(() => {
    (async () => {
      try {
        const [t, cachedRaw] = await Promise.all([AsyncStorage.getItem(storageKey), AsyncStorage.getItem(userCacheKey)]);
        if (!t) return;
        TOKEN = t;
        const cachedUser = cachedRaw ? JSON.parse(cachedRaw) : null;
        if (cachedUser) {
          // Open with the saved profile at once; the server may need a minute to wake up.
          await openOffline(cachedUser.id);
          setTok(t);
          setUserState(cachedUser);
          setReady(true);
        }

        try {
          const res = await fetch(`${apiHost()}/api/auth/me`, {
            headers: { Authorization: `Bearer ${t}` },
          });
          if (res.status === 401 || res.status === 403) {
            // Only log out when the server explicitly rejects the token
            TOKEN = null;
            await AsyncStorage.multiRemove([storageKey, userCacheKey]);
            setTok(null);
            setUserState(null);
          } else if (res.ok) {
            const me = await res.json();
            if (TOKEN !== t) return; // signed out meanwhile
            await openOffline(me.id);
            setTok(t);
            setUserState(me);
            await AsyncStorage.setItem(userCacheKey, JSON.stringify(me));
          }
        } catch {
          // Server unreachable: stay signed in with the saved profile
        }
      } finally {
        setReady(true);
      }
    })();
  }, [storageKey, userCacheKey]);

  const signIn = async (t: string, u: any) => {
    TOKEN = t;
    await AsyncStorage.setItem(storageKey, t);
    await AsyncStorage.setItem(userCacheKey, JSON.stringify(u));
    await openOffline(u.id);
    setTok(t);
    setUserState(u);
  };

  const signOut = async () => {
    void forgetPush(); // starts with the current login, does not hold up signing out
    TOKEN = null;
    await clearOffline();
    await AsyncStorage.multiRemove([storageKey, userCacheKey]);
    setTok(null);
    setUserState(null);
  };
  const askSignOut = () => {
    const n = unsentCount();
    if (!n) return void signOut();
    confirmAction('Log out and lose unsent changes?', `${n} ${n === 1 ? 'change is' : 'changes are'} still only on this phone and will be lost.`, 'Log out', () => void signOut(), true);
  };

  return <AuthCtx.Provider value={{ token, user, ready, signIn, signOut, askSignOut, setUser }}>{children}</AuthCtx.Provider>;
}

/** Load data on screen focus (+ optional polling) with pull-to-refresh support. Shows the copy saved on the phone first. */
export function useLoad<T = any>(path: string | null, pollMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const fresh = useRef<string | null>(null); // path whose server data is on screen
  const current = useRef(path);
  current.current = path;
  const running = useRef<{ path: string; job: Promise<void> } | null>(null);
  const reload = useCallback(async () => {
    if (!path) return;
    if (running.current?.path === path) return running.current.job; // don't pile up requests while the server is slow
    const job = (async () => {
      try {
        const d = await api.get<T>(path);
        writeCache(path, d);
        if (current.current !== path) return;
        fresh.current = path;
        setData(d);
        setError(null);
      } catch (e: any) {
        if (current.current === path) setError(e.message);
      }
    })();
    running.current = { path, job };
    await job;
    if (running.current?.job === job) running.current = null;
  }, [path]);
  useEffect(() => {
    if (!path) return;
    readCache<T>(path).then((saved) => {
      if (saved != null && current.current === path && fresh.current !== path) setData(saved);
    });
    const offResult = onResult((p, d) => {
      if (p !== path) return;
      fresh.current = path;
      setData(d);
    });
    return offResult;
  }, [path]);
  useFocusEffect(
    useCallback(() => {
      reload();
      const offSent = onSent(() => void reload());
      const t = pollMs ? setInterval(reload, pollMs) : undefined;
      return () => {
        offSent();
        clearInterval(t);
      };
    }, [reload, pollMs]),
  );
  const refresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };
  return { data, error, reload, refresh, refreshing, setData };
}

/** Run an API call with busy state and an error alert. */
export function useBusy() {
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    try {
      return await fn();
    } catch (e: any) {
      Alert.alert('Oops', e.message);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}


/**
 * Shrinks a photo before upload: longest side at most 1600 px, JPEG at 70% quality.
 * A 3–6 MB phone photo becomes roughly 200–400 KB, so the storage bucket lasts far longer.
 * Saving through the manipulator also drops the photo's metadata (including GPS location).
 */
const MAX_SIDE = 1600;
async function compressPhoto(a: ImagePicker.ImagePickerAsset): Promise<string> {
  try {
    const scale = a.width && a.height ? Math.min(1, MAX_SIDE / Math.max(a.width, a.height)) : 1;
    const ctx = ImageManipulator.manipulate(a.uri);
    if (scale < 1) ctx.resize({ width: Math.round(a.width * scale), height: Math.round(a.height * scale) });
    const rendered = await ctx.renderAsync();
    const out = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.7 });
    return out.uri;
  } catch {
    return a.uri; // the server compresses again, so a failed phone-side step is not fatal
  }
}

/** Pick or take photos and keep them on the phone. The offline queue uploads them (see offline.ts). */
export async function pickPhotos(source: 'camera' | 'library'): Promise<string[]> {
  let res: ImagePicker.ImagePickerResult;
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera permission needed', 'Please allow camera access to take photos.');
      return [];
    }
    res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  } else {
    res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsMultipleSelection: true, selectionLimit: 6 });
  }
  if (res.canceled || !res.assets?.length) return [];
  const out: string[] = [];
  for (const a of res.assets) out.push(await keepPhoto(await compressPhoto(a)));
  return out;
}

/** Demo mode only: server generates a sample panel photo (for devices without a camera). */
export async function sampleUpload(kind: 'before' | 'after'): Promise<string[]> {
  const out = await api.post<{ urls: string[] }>('/uploads/sample', { kind });
  return out.urls;
}

// ---------------------------------------------------------------- theme
// Monochrome: black, greys and white. Green/red only for success/error text and small status dots.
const LIGHT = {
  ink: '#0A0A0A', // primary text, primary buttons, selected states
  onInk: '#FFFFFF', // text/icons on an ink-coloured background
  text2: '#404040', // secondary text
  muted: '#737373', // labels, hints
  faint: '#A3A3A3', // placeholders, inactive icons
  line: '#E5E5E5', // borders, dividers
  subtle: '#F5F5F5', // soft fills (notices, pills)
  bg: '#FAFAFA', // screen background
  card: '#FFFFFF',
  ok: '#15803D',
  bad: '#B91C1C',
  // "Hero" areas (login, home banner, start-code card, technician header) stay dark in both modes.
  heroBg: '#0A0A0A',
  heroText: '#FFFFFF',
  heroMuted: '#A3A3A3',
  heroLine: '#0A0A0A',
  // Old names kept so every screen keeps working; all map to the monochrome palette.
  brand: '#0A0A0A',
  brandDark: '#0A0A0A',
  navy: '#0A0A0A',
  blue: '#0A0A0A',
};
const DARK: typeof LIGHT = {
  ink: '#FAFAFA',
  onInk: '#0A0A0A',
  text2: '#D4D4D4',
  muted: '#A3A3A3',
  faint: '#737373',
  line: '#2A2A2A',
  subtle: '#1C1C1C',
  bg: '#0A0A0A',
  card: '#141414',
  ok: '#4ADE80',
  bad: '#F87171',
  heroBg: '#000000',
  heroText: '#FAFAFA',
  heroMuted: '#A3A3A3',
  heroLine: '#2A2A2A',
  brand: '#FAFAFA',
  brandDark: '#FAFAFA',
  navy: '#FAFAFA',
  blue: '#FAFAFA',
};
/** Current palette. Mutated in place by ThemeProvider, which then re-mounts the app so every screen re-reads it. */
export const C = { ...LIGHT };
export type ThemeMode = 'system' | 'light' | 'dark';
const THEME_KEY = 'drsolar_theme_mode';
const ThemeCtx = createContext<{ mode: ThemeMode; scheme: 'light' | 'dark'; setMode: (m: ThemeMode) => void }>({
  mode: 'system',
  scheme: 'light',
  setMode: () => {},
});
export const useTheme = () => useContext(ThemeCtx);

function applyPalette(scheme: 'light' | 'dark') {
  Object.assign(C, scheme === 'dark' ? DARK : LIGHT);
  s = makeStyles();
}

/** Follows the phone's light/dark setting unless the user picked one in the app. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme() === 'dark' ? 'dark' : 'light';
  const [mode, setModeState] = useState<ThemeMode>('system');
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    AsyncStorage.getItem(THEME_KEY)
      .then((v) => {
        if (v === 'light' || v === 'dark' || v === 'system') setModeState(v);
      })
      .finally(() => setLoaded(true));
  }, []);
  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    AsyncStorage.setItem(THEME_KEY, m).catch(() => {});
  }, []);
  const scheme = mode === 'system' ? system : mode;
  if (C.bg !== (scheme === 'dark' ? DARK.bg : LIGHT.bg)) applyPalette(scheme);
  if (!loaded) return null;
  return (
    <ThemeCtx.Provider value={{ mode, scheme, setMode }}>
      <React.Fragment key={scheme}>{children}</React.Fragment>
    </ThemeCtx.Provider>
  );
}

/** System / Light / Dark switch for the account screens. */
export function ThemePicker() {
  const { mode, setMode } = useTheme();
  const opts: { v: ThemeMode; l: string; I: LucideIcon }[] = [
    { v: 'system', l: 'System', I: Smartphone },
    { v: 'light', l: 'Light', I: SunIcon },
    { v: 'dark', l: 'Dark', I: Moon },
  ];
  return (
    <View style={{ flexDirection: 'row', backgroundColor: C.subtle, borderRadius: 10, padding: 3, borderWidth: 1, borderColor: C.line }}>
      {opts.map(({ v, l, I }) => {
        const on = mode === v;
        return (
          <Pressable
            key={v}
            onPress={() => setMode(v)}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={{ flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', paddingVertical: 9, borderRadius: 8, backgroundColor: on ? C.card : 'transparent', borderWidth: on ? 1 : 0, borderColor: C.line }}
          >
            <I size={15} color={on ? C.ink : C.muted} strokeWidth={1.75} />
            <Text style={{ color: on ? C.ink : C.muted, fontWeight: on ? '600' : '500', fontSize: 13.5 }}>{l}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Icon for a service type, by its code. Admin-made services fall back to a sun. */
const SERVICE_ICONS: Record<string, LucideIcon> = { cleaning: Droplets, maintenance: ShieldCheck, repair: Wrench, inspection: Search };
export const ServiceIcon = ({ code, size = 18, color = C.ink }: { code?: string | null; size?: number; color?: string }) => {
  const I = (code && SERVICE_ICONS[code]) || Sun;
  return <I size={size} color={color} strokeWidth={1.75} />;
};

/** Icon + text on one line, e.g. a date or an address. */
export const IconText = ({ icon: I, children, muted, style }: { icon: LucideIcon; children: ReactNode; muted?: boolean; style?: StyleProp<ViewStyle> }) => (
  <View style={[{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 4 }, style]}>
    <View style={{ paddingTop: 2 }}>
      <I size={15} color={muted ? C.muted : C.text2} strokeWidth={1.75} />
    </View>
    <Text style={[muted ? s.muted : s.p, { flex: 1 }]}>{children}</Text>
  </View>
);

export function Screen({ children, refreshing, onRefresh, padded = true, style }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; padded?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: C.bg }}
      contentContainerStyle={[padded && { padding: 16, paddingBottom: 40 }, style]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={C.ink} /> : undefined}
    >
      {children}
    </ScrollView>
  );
}

export const SafeTop = ({ children, bg = C.bg }: { children: ReactNode; bg?: string }) => (
  <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: bg }}>
    {children}
  </SafeAreaView>
);

export const Card = ({ children, style, onPress }: { children: ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void }) =>
  onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, style, pressed && { backgroundColor: C.subtle }]}>
      {children}
    </Pressable>
  ) : (
    <View style={[s.card, style]}>{children}</View>
  );

/** A tappable row with a leading icon and a chevron, for menus like Account. */
export const ListRow = ({ icon: I, title, onPress }: { icon: LucideIcon; title: string; onPress: () => void }) => (
  <Pressable onPress={onPress} style={({ pressed }) => [s.card, s.listRow, pressed && { backgroundColor: C.subtle }]}>
    <I size={18} color={C.ink} strokeWidth={1.75} />
    <Text style={[s.p, { flex: 1, fontWeight: '500' }]}>{title}</Text>
    <ChevronRight size={18} color={C.faint} />
  </Pressable>
);

/** Grey notice box. tone="ok" / "bad" adds a coloured icon, the box itself stays neutral. */
export const Notice = ({ icon: I = Info, title, children, tone, style }: { icon?: LucideIcon; title?: string; children?: ReactNode; tone?: 'ok' | 'bad'; style?: StyleProp<ViewStyle> }) => {
  const color = tone === 'ok' ? C.ok : tone === 'bad' ? C.bad : C.ink;
  return (
    <View style={[s.card, { backgroundColor: C.subtle, flexDirection: 'row', gap: 12 }, style]}>
      <I size={20} color={color} strokeWidth={1.75} />
      <View style={{ flex: 1 }}>
        {title ? <Text style={[s.p, { fontWeight: '600' }]}>{title}</Text> : null}
        {typeof children === 'string' ? <Text style={[s.muted, title ? { marginTop: 2 } : null]}>{children}</Text> : children}
      </View>
    </View>
  );
};

export function Btn({ title, onPress, kind = 'primary', busy, disabled, style, small, icon: I }: { title: string; onPress: () => void; kind?: 'primary' | 'brand' | 'ghost' | 'danger' | 'ok'; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; small?: boolean; icon?: LucideIcon }) {
  const solid = kind === 'primary' || kind === 'brand' || kind === 'ok';
  const bg = solid ? C.ink : C.card;
  const fg = solid ? C.onInk : kind === 'danger' ? C.bad : C.ink;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        s.btn,
        small && { paddingVertical: 9, paddingHorizontal: 14 },
        { backgroundColor: bg, borderColor: solid ? C.ink : C.line },
        (disabled || busy) && { opacity: 0.4 },
        pressed && { opacity: 0.75 },
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {I ? <I size={small ? 15 : 17} color={fg} strokeWidth={2} /> : null}
          <Text style={[s.btnText, { color: fg }, small && { fontSize: 14 }]}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

export const Input = ({ label, style, ...p }: TextInputProps & { label?: string }) => (
  <View style={{ marginBottom: 12 }}>
    {label ? <Text style={s.label}>{label}</Text> : null}
    <TextInput placeholderTextColor={C.faint} keyboardAppearance={C.bg === DARK.bg ? 'dark' : 'light'} style={[s.input, style]} {...p} />
  </View>
);

type TProps = { children: ReactNode; style?: any };
export const T = {
  h1: (p: TProps) => <Text style={[s.h1, p.style]}>{p.children}</Text>,
  /** Section title; pass icon for a small leading line icon. */
  h2: (p: TProps & { icon?: LucideIcon }) =>
    p.icon ? (
      <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10, flexShrink: 1 }, p.style]}>
        <p.icon size={17} color={C.ink} strokeWidth={1.75} />
        <Text style={[s.h2, { marginBottom: 0, flexShrink: 1 }]}>{p.children}</Text>
      </View>
    ) : (
      <Text style={[s.h2, p.style]}>{p.children}</Text>
    ),
  p: (p: TProps) => <Text style={[s.p, p.style]}>{p.children}</Text>,
  muted: (p: TProps) => <Text style={[s.muted, p.style]}>{p.children}</Text>,
  /** Small uppercase label above a value. */
  label: (p: TProps) => <Text style={[s.overline, p.style]}>{p.children}</Text>,
};

export const Row = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>{children}</View>
);

/** Status pill: neutral grey with a small dot (green = done, red = problem, grey = cancelled). */
const statusDot = (st: string) =>
  st === 'completed' ? C.ok : st === 'issue_raised' ? C.bad : st === 'cancelled' ? C.faint : st === 'unscheduled' ? C.muted : C.ink;
export const Pill = ({ status }: { status: string }) => (
  <View style={s.pill}>
    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: statusDot(status) }} />
    <Text style={s.pillText}>{STATUS_LABELS[status as BookingStatus] || status}</Text>
  </View>
);

export const Chip = ({ label, on, onPress, disabled }: { label: string; on?: boolean; onPress?: () => void; disabled?: boolean }) => (
  <Pressable onPress={onPress} disabled={disabled} style={[s.chip, on && { backgroundColor: C.ink, borderColor: C.ink }, disabled && { opacity: 0.35 }]}>
    <Text style={{ color: on ? C.onInk : C.ink, fontWeight: '500', fontSize: 13 }}>{label}</Text>
  </Pressable>
);

/** Five tappable stars (rating input) or, without onChange, a read-only row. */
export function Stars({ value, onChange, size = 30 }: { value: number; onChange?: (n: number) => void; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6, marginVertical: onChange ? 8 : 0 }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const star = <Star size={size} color={n <= value ? C.ink : C.line} fill={n <= value ? C.ink : 'transparent'} strokeWidth={1.5} />;
        return onChange ? (
          <Pressable key={n} onPress={() => onChange(n)} hitSlop={6} accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`}>
            {star}
          </Pressable>
        ) : (
          <View key={n}>{star}</View>
        );
      })}
    </View>
  );
}

/** Square tick box, used by checklists. */
export const TickBox = ({ on, size = 22 }: { on: boolean; size?: number }) => (
  <View style={{ width: size, height: size, borderRadius: 5, borderWidth: 1.5, borderColor: on ? C.ink : C.faint, backgroundColor: on ? C.ink : C.card, alignItems: 'center', justifyContent: 'center' }}>
    {on ? <Check size={size - 8} color={C.onInk} strokeWidth={3} /> : null}
  </View>
);

export function StageTracker({ stages, status }: { stages: Stage[]; status: string }) {
  const cur = currentStageIndex(stages, status as BookingStatus);
  return (
    <View>
      {stages.map((st, i) => {
        const done = i < cur;
        const now = i === cur;
        return (
          <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
            <View style={{ alignItems: 'center', width: 24 }}>
              <View style={[s.dot, done && { backgroundColor: C.ink, borderColor: C.ink }, now && { borderColor: C.ink, borderWidth: 5 }]}>
                {done ? <Check size={11} color={C.onInk} strokeWidth={3} /> : null}
              </View>
              {i < stages.length - 1 && <View style={[s.vline, done && { backgroundColor: C.ink }]} />}
            </View>
            <Text style={[{ marginLeft: 10, marginTop: 0, fontSize: 15, color: C.faint }, done && { color: C.text2 }, now && { color: C.ink, fontWeight: '600' }]}>{st.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

export function PhotoStrip({ urls, size = 96, onRemove }: { urls: string[]; size?: number; onRemove?: (u: string) => void }) {
  if (!urls?.length) return <T.muted>No photos yet</T.muted>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {urls.map((u) => (
        <Pressable key={u} onLongPress={onRemove ? () => onRemove(u) : undefined} style={{ marginRight: 8 }}>
          <Image source={{ uri: fileUrl(u) }} style={{ width: size * 1.4, height: size, borderRadius: 8, backgroundColor: C.subtle, borderWidth: 1, borderColor: C.line }} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

export const Loading = () => (
  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40, backgroundColor: C.bg }}>
    <ActivityIndicator size="large" color={C.ink} />
  </View>
);

export const Divider = () => <View style={{ height: 1, backgroundColor: C.line, marginVertical: 12 }} />;

/** Grey pulsing placeholder cards shown while a list loads, so the screen doesn't jump. */
export function Skeleton({ rows = 3 }: { rows?: number }) {
  const [pulse] = useState(() => new Animated.Value(0.45));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(pulse, { toValue: 0.45, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  const bar = (width: `${number}%`, height: number, marginTop = 0) => <View style={{ width, height, marginTop, borderRadius: 6, backgroundColor: C.line }} />;
  return (
    <Animated.View style={{ opacity: pulse }} accessibilityLabel="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={s.card}>
          {bar('55%', 16)}
          {bar('85%', 12, 12)}
          {bar('40%', 12, 8)}
        </View>
      ))}
    </Animated.View>
  );
}

/** Placeholder while loading, or a retry card if the first load failed. Nothing once data is there. */
export function LoadState({ q, rows }: { q: { data: any; error: string | null; reload: () => void }; rows?: number }) {
  if (q.data) return null;
  if (!q.error) return <Skeleton rows={rows} />;
  return (
    <Card>
      <T.p style={{ fontWeight: '600' }}>Couldn't load this</T.p>
      <T.muted style={{ marginVertical: 6 }}>{q.error}</T.muted>
      <Btn small kind="ghost" title="Try again" style={{ alignSelf: 'flex-start' }} onPress={q.reload} />
    </Card>
  );
}

/** Tab bar icon helper for the bottom navigation. */
export const tabIcon =
  (I: LucideIcon) =>
  ({ color, focused }: { color: string; focused: boolean }) =>
    <I size={22} color={color} strokeWidth={focused ? 2 : 1.75} />;

let s = makeStyles();
function makeStyles() {
  return StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 12, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: C.line },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  btn: { borderRadius: 10, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  btnText: { fontSize: 15.5, fontWeight: '600', letterSpacing: 0.1 },
  label: { fontSize: 13, color: C.text2, fontWeight: '500', marginBottom: 6 },
  input: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.ink },
  h1: { fontSize: 26, fontWeight: '700', color: C.ink, marginBottom: 6, letterSpacing: -0.4 },
  h2: { fontSize: 16.5, fontWeight: '600', color: C.ink, marginBottom: 8, letterSpacing: -0.1 },
  p: { fontSize: 15, color: C.ink, lineHeight: 21 },
  muted: { fontSize: 13.5, color: C.muted, lineHeight: 19 },
  overline: { fontSize: 11.5, color: C.muted, fontWeight: '600', letterSpacing: 0.8, textTransform: 'uppercase' },
  pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: C.subtle, borderWidth: 1, borderColor: C.line },
  pillText: { color: C.ink, fontSize: 12, fontWeight: '500' },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: C.card, marginRight: 8, marginBottom: 8 },
  dot: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, borderColor: C.line, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  vline: { width: 1.5, height: 22, backgroundColor: C.line },
  });
}
