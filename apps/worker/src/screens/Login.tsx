import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, Text, View } from 'react-native';
import { api, useAuth, useBusy, Btn, Input, T, C, SafeTop } from '../kit';
import { HardHat } from 'lucide-react-native';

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
    <SafeTop bg={C.heroBg}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
        <View style={{ alignItems: 'center', marginBottom: 28 }}>
          <View style={{ width: 64, height: 64, borderRadius: 16, backgroundColor: C.heroText, alignItems: 'center', justifyContent: 'center' }}>
            <HardHat size={32} color={C.heroBg} strokeWidth={1.75} />
          </View>
          <Text style={{ color: C.heroText, fontSize: 26, fontWeight: '700', marginTop: 16, letterSpacing: -0.5 }}>Dr Solar Partner</Text>
          <Text style={{ color: C.heroMuted, marginTop: 4 }}>Technician app</Text>
        </View>
        <View style={{ backgroundColor: C.card, borderRadius: 14, padding: 20, borderWidth: 1, borderColor: C.heroLine }}>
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
                <Pressable onPress={() => setCode(demoOtp)} style={{ backgroundColor: C.subtle, borderWidth: 1, borderColor: C.line, padding: 10, borderRadius: 10, marginBottom: 12 }}>
                  <Text style={{ color: C.text2, textAlign: 'center' }}>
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
