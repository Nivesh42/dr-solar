// Small UI kit + API/auth plumbing shared (by copy) between the customer and worker apps.
import React, { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator, Alert, Image, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View,
  type StyleProp, type TextInputProps, type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as ImagePicker from 'expo-image-picker';
import { File as ExpoFile } from 'expo-file-system';
import { useFocusEffect } from '@react-navigation/native';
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

export const api = createApi(() => apiHost() + '/api', () => TOKEN);
export const fileUrl = (u?: string | null) => (u ? (u.startsWith('http') ? u : apiHost() + u) : undefined);

// ---------------------------------------------------------------- auth context
type AuthState = { token: string | null; user: any; ready: boolean; signIn: (t: string, u: any) => Promise<void>; signOut: () => Promise<void>; setUser: (u: any) => void };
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
            setTok(t);
            setUserState(me);
            await AsyncStorage.setItem(userCacheKey, JSON.stringify(me));
          } else if (cachedUser) {
            // Transient 5xx: preserve offline session using cached user
            setTok(t);
            setUserState(cachedUser);
          }
        } catch {
          // Network offline / server unreachable: do NOT silently log the user out
          if (cachedUser) {
            setTok(t);
            setUserState(cachedUser);
          }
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
    setTok(t);
    setUserState(u);
  };

  const signOut = async () => {
    const prevToken = TOKEN;
    if (prevToken) {
      fetch(`${apiHost()}/api/auth/push-token`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${prevToken}` },
      }).catch(() => {});
    }
    TOKEN = null;
    await AsyncStorage.multiRemove([storageKey, userCacheKey]);
    setTok(null);
    setUserState(null);
  };

  return <AuthCtx.Provider value={{ token, user, ready, signIn, signOut, setUser }}>{children}</AuthCtx.Provider>;
}

/** Load data on screen focus (+ optional polling) with pull-to-refresh support. */
export function useLoad<T = any>(path: string | null, pollMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const reload = useCallback(async () => {
    if (!path) return;
    try {
      setData(await api.get<T>(path));
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  }, [path]);
  useFocusEffect(
    useCallback(() => {
      reload();
      if (!pollMs) return;
      const t = setInterval(reload, pollMs);
      return () => clearInterval(t);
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

/** Pick or capture photos and upload them; resolves to server URLs. */
export async function pickAndUpload(source: 'camera' | 'library'): Promise<string[]> {
  let res: ImagePicker.ImagePickerResult;
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera permission needed', 'Please allow camera access to take photos.');
      return [];
    }
    res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.6 });
  } else {
    res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6, allowsMultipleSelection: true, selectionLimit: 6 });
  }
  if (res.canceled || !res.assets?.length) return [];
  const form = new FormData();
  for (let i = 0; i < res.assets.length; i++) {
    const a = res.assets[i];
    const type = a.mimeType || 'image/jpeg';
    const name = a.fileName || `photo-${Date.now()}-${i}.${type.split('/')[1] || 'jpg'}`;
    if (Platform.OS === 'web') {
      // In a browser FormData needs a real Blob/File – the {uri,name,type} form only works on iOS/Android.
      const blob: Blob = (a as any).file ?? (await (await fetch(a.uri)).blob());
      form.append('files', blob, name);
    } else {
      // SDK 58: the global fetch is expo/fetch, which rejects RN's {uri,name,type} parts
      // ("Unsupported FormDataPart implementation"). expo-file-system's File implements Blob and is supported.
      // (2-argument form exactly as documented; the file's own name already includes its extension)
      form.append('files', new ExpoFile(a.uri) as unknown as Blob);
    }
  }
  try {
    const out = await api.upload<{ urls: string[] }>('/uploads', form);
    return out.urls;
  } catch (e: any) {
    throw new Error(`Photo upload failed: ${e.message}. Check the phone is on the same Wi-Fi as the server (${apiHost()}).`);
  }
}

/** Demo mode only: server generates a sample panel photo (for devices without a camera). */
export async function sampleUpload(kind: 'before' | 'after'): Promise<string[]> {
  const out = await api.post<{ urls: string[] }>('/uploads/sample', { kind });
  return out.urls;
}

// ---------------------------------------------------------------- theme
export const C = {
  brand: '#F59E0B',
  brandDark: '#B45309',
  navy: '#0B1F3A',
  blue: '#0B5CAD',
  bg: '#F4F6FA',
  card: '#FFFFFF',
  ink: '#0F172A',
  muted: '#64748B',
  line: '#E5E9F0',
  ok: '#16A34A',
  bad: '#DC2626',
};

export function Screen({ children, refreshing, onRefresh, padded = true, style }: { children: ReactNode; refreshing?: boolean; onRefresh?: () => void; padded?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: C.bg }}
      contentContainerStyle={[padded && { padding: 16, paddingBottom: 40 }, style]}
      keyboardShouldPersistTaps="handled"
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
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
    <Pressable onPress={onPress} style={({ pressed }) => [s.card, style, pressed && { opacity: 0.85 }]}>
      {children}
    </Pressable>
  ) : (
    <View style={[s.card, style]}>{children}</View>
  );

export function Btn({ title, onPress, kind = 'primary', busy, disabled, style, small }: { title: string; onPress: () => void; kind?: 'primary' | 'brand' | 'ghost' | 'danger' | 'ok'; busy?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>; small?: boolean }) {
  const bg = { primary: C.blue, brand: C.brand, ghost: '#fff', danger: '#fff', ok: C.ok }[kind];
  const fg = { primary: '#fff', brand: '#1F1300', ghost: C.ink, danger: C.bad, ok: '#fff' }[kind];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      style={({ pressed }) => [
        s.btn,
        small && { paddingVertical: 8, paddingHorizontal: 12 },
        { backgroundColor: bg, borderColor: kind === 'ghost' ? C.line : kind === 'danger' ? '#FECACA' : bg },
        (disabled || busy) && { opacity: 0.5 },
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={fg} /> : <Text style={[s.btnText, { color: fg }, small && { fontSize: 14 }]}>{title}</Text>}
    </Pressable>
  );
}

export const Input = ({ label, style, ...p }: TextInputProps & { label?: string }) => (
  <View style={{ marginBottom: 12 }}>
    {label ? <Text style={s.label}>{label}</Text> : null}
    <TextInput placeholderTextColor="#94A3B8" style={[s.input, style]} {...p} />
  </View>
);

export const T = {
  h1: (p: { children: ReactNode; style?: any }) => <Text style={[s.h1, p.style]}>{p.children}</Text>,
  h2: (p: { children: ReactNode; style?: any }) => <Text style={[s.h2, p.style]}>{p.children}</Text>,
  p: (p: { children: ReactNode; style?: any }) => <Text style={[s.p, p.style]}>{p.children}</Text>,
  muted: (p: { children: ReactNode; style?: any }) => <Text style={[s.muted, p.style]}>{p.children}</Text>,
};

export const Row = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => (
  <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>{children}</View>
);

export const Pill = ({ status }: { status: string }) => (
  <View style={[s.pill, { backgroundColor: STATUS_COLORS[status as BookingStatus] || C.muted }]}>
    <Text style={s.pillText}>{STATUS_LABELS[status as BookingStatus] || status}</Text>
  </View>
);

export const Chip = ({ label, on, onPress, disabled }: { label: string; on?: boolean; onPress?: () => void; disabled?: boolean }) => (
  <Pressable onPress={onPress} disabled={disabled} style={[s.chip, on && { backgroundColor: C.navy, borderColor: C.navy }, disabled && { opacity: 0.35 }]}>
    <Text style={{ color: on ? '#fff' : C.ink, fontWeight: '600', fontSize: 13 }}>{label}</Text>
  </Pressable>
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
            <View style={{ alignItems: 'center', width: 26 }}>
              <View style={[s.dot, done && { backgroundColor: C.ok, borderColor: C.ok }, now && { backgroundColor: C.brand, borderColor: C.brand, transform: [{ scale: 1.2 }] }]}>
                {done ? <Text style={{ color: '#fff', fontSize: 10, fontWeight: '800' }}>✓</Text> : null}
              </View>
              {i < stages.length - 1 && <View style={[s.vline, done && { backgroundColor: C.ok }]} />}
            </View>
            <Text style={[{ marginLeft: 8, marginTop: 1, fontSize: 15, color: C.muted }, (done || now) && { color: C.ink }, now && { fontWeight: '800' }]}>{st.label}</Text>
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
          <Image source={{ uri: fileUrl(u) }} style={{ width: size * 1.4, height: size, borderRadius: 10, backgroundColor: C.line }} />
        </Pressable>
      ))}
    </ScrollView>
  );
}

export const Loading = () => (
  <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40, backgroundColor: C.bg }}>
    <ActivityIndicator size="large" color={C.brand} />
  </View>
);

export const Divider = () => <View style={{ height: 1, backgroundColor: C.line, marginVertical: 12 }} />;

const s = StyleSheet.create({
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: C.line },
  btn: { borderRadius: 12, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  btnText: { fontSize: 16, fontWeight: '700' },
  label: { fontSize: 13, color: C.muted, fontWeight: '600', marginBottom: 6 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: C.ink },
  h1: { fontSize: 24, fontWeight: '800', color: C.ink, marginBottom: 6 },
  h2: { fontSize: 17, fontWeight: '700', color: C.ink, marginBottom: 8 },
  p: { fontSize: 15, color: C.ink, lineHeight: 21 },
  muted: { fontSize: 13.5, color: C.muted, lineHeight: 19 },
  pill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  pillText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  chip: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', marginRight: 8, marginBottom: 8 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: '#CBD5E1', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  vline: { width: 2, height: 22, backgroundColor: '#E2E8F0' },
});
