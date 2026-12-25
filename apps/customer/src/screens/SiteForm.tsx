import { useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { api, useBusy, useLoad, Screen, Card, Btn, Input, T, Row, Chip, PhotoStrip, pickPhotos, C } from '../kit';
import { deleteFiles, isLocal, sendAction } from '../offline';
import { BatteryCharging, Camera, CircleAlert, CircleCheck, Image as ImageIcon, MapPin, Sun } from 'lucide-react-native';
import { ConsentTick, usePartnerConsent } from '../PartnerConsent';
import MapPicker from '../MapPicker';

const ROOFS = ['RCC flat roof', 'Tin shed', 'Sloped roof', 'Ground mounted'];
const HEIGHTS = ['Ground floor', '1–2 floors', '3+ floors'];
const SYSTEM_TYPES = [
  { v: 'on_grid', l: 'On-grid (net meter)' },
  { v: 'off_grid', l: 'Off-grid' },
  { v: 'hybrid', l: 'Hybrid' },
];
const BATTERY = [
  { v: true, l: 'Yes' },
  { v: false, l: 'No' },
];

export default function SiteForm() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const existing = params?.site;
  const [f, setF] = useState<any>(
    existing
      ? {
          ...existing,
          system_kw: String(existing.system_kw),
          panel_count: String(existing.panel_count),
          install_year: existing.install_year ? String(existing.install_year) : '',
          monthly_bill: existing.monthly_bill ? String(existing.monthly_bill) : '',
        }
      : { label: 'Home', address: '', pincode: '', system_kw: '', panel_count: '', panel_brand: '', inverter_brand: '', roof_type: 'RCC flat roof', roof_height: '1–2 floors', water_available: true, install_year: '', photos: [], notes: '', system_type: null, has_battery: null, monthly_bill: '' },
  );
  const [pinInfo, setPinInfo] = useState<string | null>(null);
  const { busy, run } = useBusy();
  const partner = useLoad<any>('/catalog').data?.partner;
  const consent = usePartnerConsent();
  const [share, setShare] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const set = (k: string) => (v: any) => setF((p: any) => ({ ...p, [k]: v }));

  const checkPin = async (pin: string) => {
    set('pincode')(pin);
    if (pin.length === 6) {
      const r = await api.get(`/pincode/${pin}`).catch(() => null);
      setPinInfo(r?.serviceable ? `ok:We serve ${r.zone.name}` : 'bad:Sorry, we don’t serve this pincode yet');
    } else setPinInfo(null);
  };

  const save = () =>
    run(async () => {
      const body = { ...f, system_kw: Number(f.system_kw), panel_count: Number(f.panel_count), monthly_bill: Number(f.monthly_bill) || null };
      const files = (f.photos || []).filter(isLocal);
      const sent = await sendAction({
        method: existing ? 'PATCH' : 'POST',
        path: existing ? `/sites/${existing.id}` : '/sites',
        group: existing ? `site:${existing.id}` : `new-site:${Date.now()}`,
        kind: 'site',
        label: `${existing ? 'Changes to' : 'New solar system'}: ${f.label || 'Home'}`,
        body: { ...body, photos: (f.photos || []).filter((u: string) => !isLocal(u)) },
        files,
        filesTo: 'photos',
      });
      if (share && !consent.sharing) await consent.save(true, 'site_form').catch((e: any) => Alert.alert('Sharing choice not saved', `${e.message} You can set it in Account.`));
      if (!sent) Alert.alert('Saved on this phone', 'It will be sent as soon as we are connected.');
      if (params?.thenBook && sent) nav.replace('Book');
      else nav.goBack();
    });

  const addPhotos = async (src: 'camera' | 'library') => {
    try {
      const urls = await pickPhotos(src);
      set('photos')([...(f.photos || []), ...urls]);
    } catch (e: any) {
      Alert.alert('Upload failed', e.message);
    }
  };

  return (
    <Screen>
      <MapPicker
        open={mapOpen}
        initial={f.lat != null && f.lng != null ? { lat: f.lat, lng: f.lng } : null}
        onClose={() => setMapOpen(false)}
        onPick={(p) => {
          setF((prev: any) => ({ ...prev, lat: p.lat, lng: p.lng }));
          setMapOpen(false);
        }}
      />
      <Card>
        <T.h2 icon={MapPin}>Location</T.h2>
        <Input label="Name this site" value={f.label} onChangeText={set('label')} placeholder="Home / Office / Factory" />
        <Input label="Full address" value={f.address} onChangeText={set('address')} multiline placeholder="House no, street, area, landmark" style={{ minHeight: 70 }} />
        <Input label="Pincode" value={f.pincode} onChangeText={checkPin} keyboardType="number-pad" maxLength={6} />
        <T.muted style={{ marginBottom: 8 }}>
          {f.lat != null ? 'The technician will be guided to this exact spot.' : 'Put a pin on the map so the technician reaches the right roof, not just the right street.'}
        </T.muted>
        <Btn
          small
          kind={f.lat != null ? 'ghost' : 'primary'}
          icon={f.lat != null ? CircleCheck : MapPin}
          title={f.lat != null ? 'Exact location set · change' : 'Set exact location on map'}
          style={{ alignSelf: 'flex-start', marginBottom: 12 }}
          onPress={() => setMapOpen(true)}
        />
        {pinInfo && (
          <Row style={{ marginTop: -6, marginBottom: 8, gap: 6 }}>
            {pinInfo.startsWith('ok:') ? <CircleCheck size={15} color={C.ok} strokeWidth={2} /> : <CircleAlert size={15} color={C.bad} strokeWidth={2} />}
            <Text style={{ color: pinInfo.startsWith('ok:') ? C.ok : C.bad }}>{pinInfo.slice(pinInfo.indexOf(':') + 1)}</Text>
          </Row>
        )}
      </Card>
      <Card>
        <T.h2 icon={Sun}>Solar system</T.h2>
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
        <T.h2 icon={BatteryCharging}>Power setup (optional)</T.h2>
        <T.muted style={{ marginBottom: 6 }}>System type</T.muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {SYSTEM_TYPES.map((t) => <Chip key={t.v} label={t.l} on={f.system_type === t.v} onPress={() => set('system_type')(f.system_type === t.v ? null : t.v)} />)}
        </View>
        <T.muted style={{ marginVertical: 6 }}>Battery backup?</T.muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {BATTERY.map((t) => <Chip key={t.l} label={t.l} on={f.has_battery === t.v} onPress={() => set('has_battery')(f.has_battery === t.v ? null : t.v)} />)}
        </View>
        <Input label="Monthly electricity bill (₹, approx.)" value={f.monthly_bill} onChangeText={set('monthly_bill')} keyboardType="number-pad" maxLength={7} placeholder="e.g. 2500" style={{ marginTop: 6 }} />
        {!consent.sharing && <ConsentTick partner={partner} value={share} onChange={setShare} />}
      </Card>
      <Card>
        <T.h2 icon={Camera}>Photos of your panels (optional)</T.h2>
        <PhotoStrip urls={f.photos || []} onRemove={(u) => {
            deleteFiles([u]);
            set('photos')(f.photos.filter((x: string) => x !== u));
          }} />
        <Row style={{ marginTop: 10 }}>
          <Btn small title="Camera" icon={Camera} kind="ghost" onPress={() => addPhotos('camera')} />
          <Btn small title="Gallery" icon={ImageIcon} kind="ghost" onPress={() => addPhotos('library')} />
        </Row>
        <Input label="Notes for technician" value={f.notes} onChangeText={set('notes')} placeholder="e.g. ladder needed, gate code" style={{ marginTop: 10 }} />
      </Card>
      <Btn title={existing ? 'Save changes' : 'Save solar system'} kind="brand" busy={busy} disabled={!f.address || f.pincode.length !== 6 || !f.panel_count} onPress={save} />
    </Screen>
  );
}
