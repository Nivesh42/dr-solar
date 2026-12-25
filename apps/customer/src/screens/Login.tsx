import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, Text, View } from 'react-native';
import { api, apiHost, useAuth, useBusy, Btn, Input, T, C, SafeTop, Row } from '../kit';
import { Sun } from 'lucide-react-native';
import { googleIdToken, googleSignInAvailable } from '../googleSignIn';

type AuthCfg = { demoMode: boolean; googleEnabled: boolean; googleClientId: string | null; reviewLogin: boolean };

export default function Login() {
  const { signIn } = useAuth();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [authCfg, setAuthCfg] = useState<AuthCfg | null>(null);
  const [cfgError, setCfgError] = useState('');
  const [usePhone, setUsePhone] = useState(false); // demo logins and the app-store reviewer only
  const [google, setGoogle] = useState(false);
  const [gName, setGName] = useState('');
  const [gEmail, setGEmail] = useState('');
  const { busy, run } = useBusy();

  const loadCfg = useCallback(() => {
    setCfgError('');
    api
      .get<any>('/auth/config')
      .then((c) => setAuthCfg({ demoMode: !!c.demoMode, googleEnabled: !!c.googleEnabled, googleClientId: c.googleClientId || null, reviewLogin: !!c.reviewLogin }))
      .catch((e) => setCfgError(e.message));
  }, []);
  useEffect(loadCfg, [loadCfg]);

  const requestOtp = () =>
    run(async () => {
      const r = await api.post('/auth/otp/request', { phone, role: 'customer' });
      setSent(true);
      setDemoOtp(r.demoOtp || null);
    });
  const verify = () =>
    run(async () => {
      const r = await api.post('/auth/otp/verify', { phone, code, role: 'customer' });
      await signIn(r.token, r.user);
    });
  const googleSignIn = () =>
    run(async () => {
      const r = await api.post('/auth/google', { email: gEmail, name: gName });
      setGoogle(false);
      await signIn(r.token, r.user);
    });

  // Customers log in with Google only. Phone builds open the real account picker; the browser demo uses a simple form.
  const canRealGoogle = googleSignInAvailable && !!authCfg?.googleClientId;
  const canGoogle = !!authCfg?.googleEnabled && (canRealGoogle || authCfg.demoMode);
  const onGooglePress = () => {
    if (!canRealGoogle) return setGoogle(true);
    run(async () => {
      const idToken = await googleIdToken(authCfg!.googleClientId!);
      if (!idToken) return; // picker closed
      const r = await api.post('/auth/google', { idToken });
      await signIn(r.token, r.user);
    });
  };

  return (
    <SafeTop bg={C.heroBg}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
          <View style={{ alignItems: 'center', marginBottom: 28 }}>
            <View style={{ width: 64, height: 64, borderRadius: 16, backgroundColor: C.heroText, alignItems: 'center', justifyContent: 'center' }}>
              <Sun size={34} color={C.heroBg} strokeWidth={1.75} />
            </View>
            <Text style={{ color: C.heroText, fontSize: 28, fontWeight: '700', marginTop: 16, letterSpacing: -0.5 }}>Dr Solar</Text>
            <Text style={{ color: C.heroMuted, fontSize: 15, marginTop: 6, lineHeight: 21, textAlign: 'center' }}>Solar panel cleaning, maintenance & AMC{'\n'}in Udaipur</Text>
          </View>
          <View style={{ backgroundColor: C.card, borderRadius: 14, padding: 20, borderWidth: 1, borderColor: C.heroLine }}>
            {!authCfg ? (
              cfgError ? (
                <>
                  <T.h2>Can't connect</T.h2>
                  <T.muted style={{ marginBottom: 14 }}>{cfgError}</T.muted>
                  <Btn title="Try again" onPress={loadCfg} />
                </>
              ) : (
                <>
                  <ActivityIndicator color={C.ink} />
                  <T.muted style={{ textAlign: 'center', marginTop: 12 }}>Connecting to Dr Solar…</T.muted>
                </>
              )
            ) : !usePhone ? (
              <>
                <T.h2>Log in or sign up</T.h2>
                {canGoogle ? (
                  <Btn title="Continue with Google" busy={busy} onPress={onGooglePress} />
                ) : (
                  <T.muted>Google sign-in isn't available right now. Please update the app or call Dr Solar.</T.muted>
                )}
                <Text style={{ textAlign: 'center', color: C.muted, fontSize: 12.5, marginTop: 14, lineHeight: 18 }}>
                  By continuing you agree to our{' '}
                  <Text style={{ textDecorationLine: 'underline' }} onPress={() => Linking.openURL(`${apiHost()}/terms`)}>Terms</Text> and{' '}
                  <Text style={{ textDecorationLine: 'underline' }} onPress={() => Linking.openURL(`${apiHost()}/privacy`)}>Privacy policy</Text>.
                </Text>
                {(authCfg.demoMode || authCfg.reviewLogin) && (
                  <Pressable onPress={() => setUsePhone(true)} style={{ marginTop: 16 }} hitSlop={8}>
                    <Text style={{ textAlign: 'center', color: C.muted, fontSize: 12.5 }}>{authCfg.demoMode ? 'Demo: use a mobile number' : 'App store reviewer sign-in'}</Text>
                  </Pressable>
                )}
              </>
            ) : !sent ? (
              <>
                <T.h2>Mobile number</T.h2>
                <Row style={{ alignItems: 'flex-start' }}>
                  <View style={{ paddingVertical: 13, paddingHorizontal: 12, borderWidth: 1, borderColor: C.line, borderRadius: 10, backgroundColor: C.subtle }}>
                    <Text style={{ fontSize: 16, color: C.ink }}>+91</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Input placeholder="10-digit mobile number" keyboardType="phone-pad" maxLength={10} value={phone} onChangeText={setPhone} />
                  </View>
                </Row>
                <Btn title="Get code" busy={busy} disabled={phone.length !== 10} onPress={requestOtp} />
                <Btn title="Back" kind="ghost" style={{ marginTop: 8 }} onPress={() => setUsePhone(false)} />
              </>
            ) : (
              <>
                <T.h2>Enter code</T.h2>
                <T.muted style={{ marginBottom: 12 }}>Sent to +91 {phone}</T.muted>
                <Input placeholder="6-digit code" keyboardType="number-pad" maxLength={6} value={code} onChangeText={setCode} style={{ fontSize: 22, letterSpacing: 6, textAlign: 'center' }} autoFocus />
                {demoOtp && (
                  <Pressable onPress={() => setCode(demoOtp)} style={{ backgroundColor: C.subtle, borderWidth: 1, borderColor: C.line, padding: 10, borderRadius: 10, marginBottom: 12 }}>
                    <Text style={{ color: C.text2, textAlign: 'center' }}>
                      Demo mode – your code is <Text style={{ fontWeight: '700', color: C.ink }}>{demoOtp}</Text> (tap to fill)
                    </Text>
                  </Pressable>
                )}
                <Btn title="Verify & continue" kind="brand" busy={busy} disabled={code.length < 6} onPress={verify} />
                <Pressable onPress={() => { setSent(false); setCode(''); }} style={{ marginTop: 14 }}>
                  <Text style={{ textAlign: 'center', color: C.blue, fontWeight: '600' }}>Change number</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>

      {authCfg?.demoMode && (
        <Modal visible={google} transparent animationType="slide" onRequestClose={() => setGoogle(false)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' }}>
            <View style={{ backgroundColor: C.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, paddingBottom: 40 }}>
              <T.h2>Sign in with Google</T.h2>
              <T.muted style={{ marginBottom: 12 }}>Demo mode: enter the Google account to use.</T.muted>
              <Input label="Name" value={gName} onChangeText={setGName} placeholder="Your name" />
              <Input label="Gmail address" value={gEmail} onChangeText={setGEmail} placeholder="you@gmail.com" keyboardType="email-address" autoCapitalize="none" />
              <Btn title="Continue" busy={busy} onPress={googleSignIn} />
              <Btn title="Cancel" kind="ghost" style={{ marginTop: 8 }} onPress={() => setGoogle(false)} />
            </View>
          </View>
        </Modal>
      )}
    </SafeTop>
  );
}
