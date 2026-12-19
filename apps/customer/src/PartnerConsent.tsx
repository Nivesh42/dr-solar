import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { api, useAuth, Card, Btn, Row, T, C } from './kit';

export type Partner = { name: string; offer: string; text: string } | null | undefined;

/** Saves a consent decision and refreshes the signed-in user. */
export function usePartnerConsent() {
  const { user, setUser } = useAuth();
  const save = async (granted: boolean, source: 'site_form' | 'after_service' | 'account') => {
    const updated = await api.post('/partner-consent', { granted, source });
    setUser({ ...user, ...updated });
  };
  return { sharing: !!user?.partner_share, prompted: !!user?.partner_prompted_at, save };
}

/** Tick box, never pre-ticked (the law needs an active "yes"). */
export function ConsentTick({ partner, value, onChange }: { partner: Partner; value: boolean; onChange: (v: boolean) => void }) {
  if (!partner) return null;
  return (
    <Pressable
      onPress={() => onChange(!value)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 8 }}
    >
      <View
        style={{
          width: 22, height: 22, borderRadius: 5, borderWidth: 2, marginRight: 10, marginTop: 1,
          borderColor: value ? C.brand : C.line, backgroundColor: value ? C.brand : 'transparent',
          alignItems: 'center', justifyContent: 'center',
        }}
      >
        {value && <Text style={{ color: '#fff', fontWeight: '900', fontSize: 14 }}>✓</Text>}
      </View>
      <Text style={{ flex: 1, color: C.ink, lineHeight: 20 }}>{partner.text}</Text>
    </Pressable>
  );
}

/** Shown once, on a completed visit, to customers who have not decided yet. */
export function AfterServiceOffer({ partner }: { partner: Partner }) {
  const { sharing, prompted, save } = usePartnerConsent();
  const [busy, setBusy] = useState(false);
  if (!partner || sharing || prompted) return null;
  const decide = async (granted: boolean) => {
    setBusy(true);
    try {
      await save(granted, 'after_service');
      if (granted) Alert.alert('Thank you', `${partner.name} may contact you about ${partner.offer}. You can turn this off in Account.`);
    } catch (e: any) {
      Alert.alert('Could not save', e?.message || 'Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card style={{ backgroundColor: '#FFFBEB', borderColor: '#FCD34D' }}>
      <T.h2>⚡ Get more from your solar system</T.h2>
      <T.p style={{ marginBottom: 10 }}>{partner.text}</T.p>
      <Row>
        <Btn small title="Yes, share" kind="brand" busy={busy} onPress={() => decide(true)} />
        <Btn small title="No thanks" kind="ghost" disabled={busy} onPress={() => decide(false)} />
      </Row>
    </Card>
  );
}
