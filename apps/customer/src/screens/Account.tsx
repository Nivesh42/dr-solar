import { useEffect, useState } from 'react';
import { Alert, Linking, Platform, Switch, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { api, useAuth, useBusy, useLoad, Screen, SafeTop, Card, Btn, Input, T, Row, ListRow, apiHost, ThemePicker } from '../kit';
import { Bell, CalendarX, FileText, Lock, LogOut, Mail, Phone, Trash2 } from 'lucide-react-native';
import { usePartnerConsent } from '../PartnerConsent';

export default function Account() {
  const nav = useNavigation<any>();
  const { user, setUser, signOut, askSignOut } = useAuth();
  const cat = useLoad<any>('/catalog');
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  // Google users' numbers are not checked by SMS, so they can correct them here.
  const phoneEditable = user?.phone_verified === false;
  const [phone, setPhone] = useState(user?.phone || '');
  const { busy, run } = useBusy();

  useEffect(() => {
    setName(user?.name || '');
    setEmail(user?.email || '');
  }, [user?.name, user?.email]);

  const [deleting, setDeleting] = useState(false);
  const partner = cat.data?.partner;
  const consent = usePartnerConsent();
  const [sharingBusy, setSharingBusy] = useState(false);
  const toggleSharing = async (on: boolean) => {
    setSharingBusy(true);
    try {
      await consent.save(on, 'account');
    } catch (e: any) {
      Alert.alert('Could not save', e?.message || 'Please try again.');
    } finally {
      setSharingBusy(false);
    }
  };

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
  const supportEmail = cat.data?.settings?.support_email;
  const demoMode = !!cat.data?.settings?.demo_mode;

  return (
    <SafeTop>
      <Screen>
        <T.h1>Account</T.h1>
        <Card>
          {phoneEditable ? (
            <Input label="Mobile number (for the technician to call)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={10} />
          ) : (
            <>
              <T.label>Mobile</T.label>
              <T.p style={{ marginBottom: 14, marginTop: 4 }}>+91 {user?.phone}</T.p>
            </>
          )}
          <Input label="Name" value={name} onChangeText={setName} />
          <Input label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
          <Btn
            title="Save"
            busy={busy}
            onPress={() =>
              run(async () => {
                const updated = await api.patch('/auth/me', { name, email, phone: phoneEditable ? phone : undefined });
                setUser(updated);
                Alert.alert('Saved', 'Your profile has been updated.');
              })
            }
          />
        </Card>
        {(partner || consent.sharing) && (
          <Card>
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <T.p style={{ fontWeight: '600' }}>Share with {partner?.name || 'our partner'}</T.p>
                <T.muted>{partner?.text || 'Your details are shared with our partner.'}</T.muted>
              </View>
              <Switch value={consent.sharing} disabled={sharingBusy} onValueChange={toggleSharing} />
            </Row>
          </Card>
        )}
        <Card>
          <T.label style={{ marginBottom: 8 }}>Appearance</T.label>
          <ThemePicker />
        </Card>
        <ListRow icon={Bell} title="Notifications" onPress={() => nav.navigate('Notifications')} />
        {support && <ListRow icon={Phone} title={`Call support · ${support}`} onPress={() => Linking.openURL(`tel:${support.replace(/\s/g, '')}`)} />}
        {supportEmail && <ListRow icon={Mail} title={`Email support · ${supportEmail}`} onPress={() => Linking.openURL(`mailto:${supportEmail}`)} />}
        <ListRow icon={FileText} title="Terms of service" onPress={() => Linking.openURL(`${apiHost()}/terms`)} />
        <ListRow icon={CalendarX} title="Cancellation & refunds" onPress={() => Linking.openURL(`${apiHost()}/cancellation-policy`)} />
        <ListRow icon={Lock} title="Privacy policy" onPress={() => Linking.openURL(`${apiHost()}/privacy`)} />
        <Btn title="Log out" kind="ghost" icon={LogOut} style={{ marginTop: 8 }} onPress={askSignOut} />
        <Btn title="Delete account" kind="danger" icon={Trash2} style={{ marginTop: 10 }} busy={deleting} onPress={confirmDelete} />
        <T.muted style={{ textAlign: 'center', marginTop: 16 }}>
          {demoMode ? `Dr Solar demo · server ${apiHost()}` : 'Dr Solar v1.0.0'}
        </T.muted>
      </Screen>
    </SafeTop>
  );
}
