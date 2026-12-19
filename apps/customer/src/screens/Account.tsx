import { useEffect, useState } from 'react';
import { Alert, Linking, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { api, useAuth, useBusy, useLoad, Screen, SafeTop, Card, Btn, Input, T, apiHost } from '../kit';

export default function Account() {
  const nav = useNavigation<any>();
  const { user, setUser, signOut } = useAuth();
  const cat = useLoad<any>('/catalog');
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const { busy, run } = useBusy();

  useEffect(() => {
    setName(user?.name || '');
    setEmail(user?.email || '');
  }, [user?.name, user?.email]);

  const [deleting, setDeleting] = useState(false);

  const deleteNow = async () => {
    setDeleting(true);
    try {
      await api.del('/auth/me');
      Alert.alert('Account deleted', 'Your Dr Solar account and personal data have been deleted.');
      await signOut();
    } catch (e: any) {
      Alert.alert('Could not delete account', e?.message || 'Please try again.');
    } finally {
      setDeleting(false);
    }
  };

  const confirmDelete = () => {
    const title = 'Delete your account?';
    const msg =
      'This permanently deletes your profile, saved sites, photos and notifications. Upcoming visits and AMC plans will be cancelled. ' +
      'Invoices and payment records are kept without your personal details, as tax law requires. This cannot be undone.';
    if (Platform.OS === 'web') {
      if (window.confirm(`${title}\n\n${msg}`)) deleteNow();
      return;
    }
    Alert.alert(title, msg, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete account', style: 'destructive', onPress: deleteNow },
    ]);
  };

  const support = cat.data?.settings?.support_phone;
  const demoMode = !!cat.data?.settings?.demo_mode;

  return (
    <SafeTop>
      <Screen>
        <T.h1>Account</T.h1>
        <Card>
          <T.muted>Mobile</T.muted>
          <T.p style={{ marginBottom: 12 }}>{user?.phone ? `+91 ${user.phone}` : 'Not linked'}</T.p>
          <Input label="Name" value={name} onChangeText={setName} />
          <Input label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
          <Btn
            title="Save"
            busy={busy}
            onPress={() =>
              run(async () => {
                const updated = await api.patch('/auth/me', { name, email });
                setUser(updated);
                Alert.alert('Saved', 'Your profile has been updated.');
              })
            }
          />
        </Card>
        <Card onPress={() => nav.navigate('Notifications')}>
          <T.p>🔔 Notifications ›</T.p>
        </Card>
        {support && (
          <Card onPress={() => Linking.openURL(`tel:${support.replace(/\s/g, '')}`)}>
            <T.p>📞 Call support: {support}</T.p>
          </Card>
        )}
        <Card onPress={() => Linking.openURL(`${apiHost()}/privacy`)}>
          <T.p>🔒 Privacy policy ›</T.p>
        </Card>
        <Btn title="Log out" kind="danger" onPress={signOut} />
        <Btn title="Delete account" kind="ghost" style={{ marginTop: 12 }} busy={deleting} onPress={confirmDelete} />
        <T.muted style={{ textAlign: 'center', marginTop: 16 }}>
          {demoMode ? `Dr Solar demo · server ${apiHost()}` : 'Dr Solar v1.0.0'}
        </T.muted>
      </Screen>
    </SafeTop>
  );
}
