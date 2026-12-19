import { useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, Text, View } from 'react-native';
import { api, useAuth, useBusy, Btn, Input, T, C, SafeTop, Row } from '../kit';

export default function Login() {
  const { signIn } = useAuth();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [authCfg, setAuthCfg] = useState<{ demoMode: boolean; googleEnabled: boolean }>({ demoMode: false, googleEnabled: false });
  const [google, setGoogle] = useState(false);
  const [gName, setGName] = useState('');
  const [gEmail, setGEmail] = useState('');
  const { busy, run } = useBusy();

  useEffect(() => {
    api.get<any>('/auth/config').then((c) => setAuthCfg({ demoMode: !!c.demoMode, googleEnabled: !!c.googleEnabled })).catch(() => {});
  }, []);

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

  const onGooglePress = () => {
    if (authCfg.demoMode) {
      setGoogle(true);
    } else {
      Alert.alert('Google Sign-In', 'Use your 10-digit mobile OTP to log in, or install the EAS native build configured with Google OAuth.');
    }
  };

  return (
    <SafeTop bg={C.navy}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
          <View style={{ alignItems: 'center', marginBottom: 28 }}>
            <View style={{ width: 76, height: 76, borderRadius: 22, backgroundColor: C.brand, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 40 }}>☀️</Text>
            </View>
            <Text style={{ color: '#fff', fontSize: 30, fontWeight: '800', marginTop: 14 }}>Dr Solar</Text>
            <Text style={{ color: '#CBD5E1', fontSize: 15, marginTop: 4, textAlign: 'center' }}>Solar panel cleaning, maintenance & AMC{'\n'}in Udaipur</Text>
          </View>
          <View style={{ backgroundColor: '#fff', borderRadius: 20, padding: 20 }}>
            {!sent ? (
              <>
                <T.h2>Log in with your mobile</T.h2>
                <Row style={{ alignItems: 'flex-start' }}>
                  <View style={{ paddingVertical: 13, paddingHorizontal: 12, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 12 }}>
                    <Text style={{ fontSize: 16 }}>🇮🇳 +91</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Input placeholder="10-digit mobile number" keyboardType="phone-pad" maxLength={10} value={phone} onChangeText={setPhone} />
                  </View>
                </Row>
                <Btn title="Get OTP" kind="brand" busy={busy} disabled={phone.length !== 10} onPress={requestOtp} />
                {authCfg.googleEnabled && (
                  <>
                    <Text style={{ textAlign: 'center', color: C.muted, marginVertical: 14 }}>or</Text>
                    <Btn title="G   Continue with Google" kind="ghost" onPress={onGooglePress} />
                  </>
                )}
              </>
            ) : (
              <>
                <T.h2>Enter OTP</T.h2>
                <T.muted style={{ marginBottom: 12 }}>Sent to +91 {phone}</T.muted>
                <Input placeholder="6-digit OTP" keyboardType="number-pad" maxLength={6} value={code} onChangeText={setCode} style={{ fontSize: 22, letterSpacing: 6, textAlign: 'center' }} autoFocus />
                {demoOtp && (
                  <Pressable onPress={() => setCode(demoOtp)} style={{ backgroundColor: '#FEF3C7', padding: 10, borderRadius: 10, marginBottom: 12 }}>
                    <Text style={{ color: '#92400E', textAlign: 'center' }}>
                      Demo mode – your OTP is <Text style={{ fontWeight: '800' }}>{demoOtp}</Text> (tap to fill)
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

      {authCfg.demoMode && (
        <Modal visible={google} transparent animationType="slide" onRequestClose={() => setGoogle(false)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' }}>
            <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 40 }}>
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
