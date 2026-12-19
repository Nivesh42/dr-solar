import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { api, useAuth, useBusy, Btn, Input, T, C, SafeTop } from '../kit';

export default function Login() {
  const { signIn } = useAuth();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [demoOtp, setDemoOtp] = useState<string | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const { busy, run } = useBusy();

  useEffect(() => {
    api.get<any>('/auth/config').then((c) => setDemoMode(!!c.demoMode)).catch(() => {});
  }, []);

  return (
    <SafeTop bg={C.navy}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
        <View style={{ alignItems: 'center', marginBottom: 28 }}>
          <Text style={{ fontSize: 54 }}>👷</Text>
          <Text style={{ color: '#fff', fontSize: 28, fontWeight: '800', marginTop: 8 }}>Dr Solar Partner</Text>
          <Text style={{ color: '#CBD5E1', marginTop: 4 }}>Technician app</Text>
        </View>
        <View style={{ backgroundColor: '#fff', borderRadius: 20, padding: 20 }}>
          {!sent ? (
            <>
              <T.h2>Log in</T.h2>
              <Input label="Registered mobile number" placeholder="10-digit mobile" keyboardType="phone-pad" maxLength={10} value={phone} onChangeText={setPhone} />
              <Btn
                title="Get OTP"
                kind="brand"
                busy={busy}
                disabled={phone.length !== 10}
                onPress={() =>
                  run(async () => {
                    const r = await api.post('/auth/otp/request', { phone, role: 'worker' });
                    setSent(true);
                    setDemoOtp(r.demoOtp || null);
                  })
                }
              />
              {demoMode && <T.muted style={{ marginTop: 10, textAlign: 'center' }}>Demo technicians: 9876500001, 9876500002, 9876500003</T.muted>}
            </>
          ) : (
            <>
              <T.h2>Enter OTP</T.h2>
              <Input placeholder="6-digit OTP" keyboardType="number-pad" maxLength={6} value={code} onChangeText={setCode} style={{ fontSize: 22, letterSpacing: 6, textAlign: 'center' }} autoFocus />
              {demoOtp && (
                <Pressable onPress={() => setCode(demoOtp)} style={{ backgroundColor: '#FEF3C7', padding: 10, borderRadius: 10, marginBottom: 12 }}>
                  <Text style={{ color: '#92400E', textAlign: 'center' }}>
                    Demo OTP: <Text style={{ fontWeight: '800' }}>{demoOtp}</Text> (tap to fill)
                  </Text>
                </Pressable>
              )}
              <Btn
                title="Log in"
                kind="brand"
                busy={busy}
                disabled={code.length < 6}
                onPress={() =>
                  run(async () => {
                    const r = await api.post('/auth/otp/verify', { phone, code, role: 'worker' });
                    await signIn(r.token, r.user);
                  })
                }
              />
              <Pressable onPress={() => { setSent(false); setCode(''); }} style={{ marginTop: 14 }}>
                <Text style={{ textAlign: 'center', color: C.blue, fontWeight: '600' }}>Change number</Text>
              </Pressable>
            </>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeTop>
  );
}
