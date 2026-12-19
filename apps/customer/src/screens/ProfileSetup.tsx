import { useState } from 'react';
import { api, useAuth, useBusy, Btn, Input, T, Screen } from '../kit';

export default function ProfileSetup() {
  const { user, setUser, signOut } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const { busy, run } = useBusy();
  return (
    <Screen>
      <T.h1>Welcome! 👋</T.h1>
      <T.muted style={{ marginBottom: 16 }}>Tell us a little about you so our technicians can reach you.</T.muted>
      <Input label="Full name" value={name} onChangeText={setName} placeholder="e.g. Priya Sharma" />
      {!user?.phone && <Input label="Mobile number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={10} placeholder="10-digit mobile" />}
      <Input label="Email (for invoices, optional)" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
      <Btn
        title="Continue"
        kind="brand"
        busy={busy}
        disabled={!name.trim() || (!user?.phone && phone.length !== 10)}
        onPress={() => run(async () => setUser(await api.patch('/auth/me', { name, email, phone: user?.phone ? undefined : phone })))}
      />
      <Btn title="Log out" kind="ghost" style={{ marginTop: 10 }} onPress={signOut} />
    </Screen>
  );
}
