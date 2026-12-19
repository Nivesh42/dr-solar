import { useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { api, useBusy, Screen, Card, Btn, Input, T, Row, Chip, PhotoStrip, pickAndUpload, C } from '../kit';

const ROOFS = ['RCC flat roof', 'Tin shed', 'Sloped roof', 'Ground mounted'];
const HEIGHTS = ['Ground floor', '1–2 floors', '3+ floors'];

export default function SiteForm() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const existing = params?.site;
  const [f, setF] = useState<any>(
    existing
      ? { ...existing, system_kw: String(existing.system_kw), panel_count: String(existing.panel_count), install_year: existing.install_year ? String(existing.install_year) : '' }
      : { label: 'Home', address: '', pincode: '', system_kw: '', panel_count: '', panel_brand: '', inverter_brand: '', roof_type: 'RCC flat roof', roof_height: '1–2 floors', water_available: true, install_year: '', photos: [], notes: '' },
  );
  const [pinInfo, setPinInfo] = useState<string | null>(null);
  const { busy, run } = useBusy();
  const set = (k: string) => (v: any) => setF((p: any) => ({ ...p, [k]: v }));

  const checkPin = async (pin: string) => {
    set('pincode')(pin);
    if (pin.length === 6) {
      const r = await api.get(`/pincode/${pin}`).catch(() => null);
      setPinInfo(r?.serviceable ? `✅ We serve ${r.zone.name}` : '❌ Sorry, we don’t serve this pincode yet');
    } else setPinInfo(null);
  };

  const save = () =>
    run(async () => {
      const body = { ...f, system_kw: Number(f.system_kw), panel_count: Number(f.panel_count) };
      if (existing) await api.patch(`/sites/${existing.id}`, body);
      else await api.post('/sites', body);
      if (params?.thenBook) nav.replace('Book');
      else nav.goBack();
    });

  const addPhotos = async (src: 'camera' | 'library') => {
    try {
      const urls = await pickAndUpload(src);
      set('photos')([...(f.photos || []), ...urls]);
    } catch (e: any) {
      Alert.alert('Upload failed', e.message);
    }
  };

  return (
    <Screen>
      <Card>
        <T.h2>📍 Location</T.h2>
        <Input label="Name this site" value={f.label} onChangeText={set('label')} placeholder="Home / Office / Factory" />
        <Input label="Full address" value={f.address} onChangeText={set('address')} multiline placeholder="House no, street, area, landmark" style={{ minHeight: 70 }} />
        <Input label="Pincode" value={f.pincode} onChangeText={checkPin} keyboardType="number-pad" maxLength={6} />
        {pinInfo && <Text style={{ marginTop: -6, marginBottom: 8, color: pinInfo.startsWith('✅') ? C.ok : C.bad }}>{pinInfo}</Text>}
      </Card>
      <Card>
        <T.h2>☀️ Solar system</T.h2>
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <Input label="System size (kW)" value={f.system_kw} onChangeText={set('system_kw')} keyboardType="decimal-pad" placeholder="e.g. 5" />
          </View>
          <View style={{ flex: 1 }}>
            <Input label="No. of panels" value={f.panel_count} onChangeText={set('panel_count')} keyboardType="number-pad" placeholder="e.g. 12" />
          </View>
        </Row>
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <Input label="Panel brand" value={f.panel_brand} onChangeText={set('panel_brand')} placeholder="Waaree, Adani…" />
          </View>
          <View style={{ flex: 1 }}>
            <Input label="Inverter brand" value={f.inverter_brand} onChangeText={set('inverter_brand')} placeholder="Growatt, Havells…" />
          </View>
        </Row>
        <Input label="Year installed" value={f.install_year} onChangeText={set('install_year')} keyboardType="number-pad" maxLength={4} />
        <T.muted style={{ marginBottom: 6 }}>Roof type</T.muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {ROOFS.map((r) => <Chip key={r} label={r} on={f.roof_type === r} onPress={() => set('roof_type')(r)} />)}
        </View>
        <T.muted style={{ marginVertical: 6 }}>Panels are on</T.muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {HEIGHTS.map((r) => <Chip key={r} label={r} on={f.roof_height === r} onPress={() => set('roof_height')(r)} />)}
        </View>
        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <T.p>Water tap available near panels?</T.p>
          <Switch value={!!f.water_available} onValueChange={set('water_available')} />
        </Row>
      </Card>
      <Card>
        <T.h2>📷 Photos of your panels (optional)</T.h2>
        <PhotoStrip urls={f.photos || []} onRemove={(u) => set('photos')(f.photos.filter((x: string) => x !== u))} />
        <Row style={{ marginTop: 10 }}>
          <Btn small title="📸 Camera" kind="ghost" onPress={() => addPhotos('camera')} />
          <Btn small title="🖼️ Gallery" kind="ghost" onPress={() => addPhotos('library')} />
        </Row>
        <Input label="Notes for technician" value={f.notes} onChangeText={set('notes')} placeholder="e.g. ladder needed, gate code" style={{ marginTop: 10 }} />
      </Card>
      <Btn title={existing ? 'Save changes' : 'Save solar system'} kind="brand" busy={busy} disabled={!f.address || f.pincode.length !== 6 || !f.panel_count} onPress={save} />
    </Screen>
  );
}
