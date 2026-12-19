import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { formatDate, SLOT_LABEL } from '@shared';
import { useAuth, useLoad, Screen, SafeTop, Card, Btn, T, Row, Pill, C } from '../kit';

export default function Home() {
  const nav = useNavigation<any>();
  const { user } = useAuth();
  const sites = useLoad<any[]>('/sites');
  const bookings = useLoad<any[]>('/bookings', 15000);
  const active = (bookings.data || []).filter((b) => !['completed', 'cancelled', 'unscheduled'].includes(b.status));
  const nextAmc = (bookings.data || []).filter((b) => b.status === 'unscheduled').sort((a, b) => (a.due_date || '').localeCompare(b.due_date || ''))[0];
  const refresh = () => { sites.refresh(); bookings.refresh(); };

  return (
    <SafeTop>
      <Screen refreshing={sites.refreshing || bookings.refreshing} onRefresh={refresh}>
        <Row style={{ justifyContent: 'space-between', marginBottom: 14 }}>
          <View>
            <T.muted>Namaste 🙏</T.muted>
            <T.h1 style={{ marginBottom: 0 }}>{user?.name?.split(' ')[0] || 'there'}</T.h1>
          </View>
          <Pressable onPress={() => nav.navigate('Notifications')} style={{ backgroundColor: '#fff', borderRadius: 14, padding: 10, borderWidth: 1, borderColor: C.line }}>
            <Text style={{ fontSize: 20 }}>🔔</Text>
          </Pressable>
        </Row>

        <View style={{ backgroundColor: C.navy, borderRadius: 20, padding: 20, marginBottom: 16 }}>
          <Text style={{ color: '#FCD34D', fontWeight: '700', fontSize: 13 }}>DUSTY PANELS LOSE UP TO 25% OUTPUT</Text>
          <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', marginTop: 6 }}>Get your panels cleaned by trained technicians</Text>
          <Btn
            title="Book a service"
            kind="brand"
            style={{ marginTop: 14 }}
            onPress={() => (sites.data?.length ? nav.navigate('Book') : nav.navigate('SiteForm', { thenBook: true }))}
          />
        </View>

        {active.length > 0 && (
          <>
            <T.h2>Ongoing services</T.h2>
            {active.map((b) => (
              <Card key={b.id} onPress={() => nav.navigate('BookingDetail', { id: b.id })}>
                <Row style={{ justifyContent: 'space-between' }}>
                  <Text style={{ fontWeight: '800', fontSize: 16 }}>
                    {b.service_icon} {b.service_name}
                  </Text>
                  <Pill status={b.status} />
                </Row>
                <T.muted style={{ marginTop: 6 }}>
                  {formatDate(b.date)} · {SLOT_LABEL(b.slot)} · {b.code}
                </T.muted>
                {b.worker_name && <T.p style={{ marginTop: 4 }}>👷 {b.worker_name}</T.p>}
              </Card>
            ))}
          </>
        )}

        {nextAmc && (
          <Card style={{ borderColor: C.brand, backgroundColor: '#FFFBEB' }} onPress={() => nav.navigate('ScheduleVisit', { id: nextAmc.id })}>
            <Text style={{ fontWeight: '800' }}>🔁 Next AMC visit due around {formatDate(nextAmc.due_date)}</Text>
            <T.muted style={{ marginTop: 4 }}>{nextAmc.service_name} · tap to pick a date & time</T.muted>
          </Card>
        )}

        <Row style={{ justifyContent: 'space-between', marginTop: 8 }}>
          <T.h2>My solar systems</T.h2>
          <Pressable onPress={() => nav.navigate('SiteForm')}>
            <Text style={{ color: C.blue, fontWeight: '700' }}>+ Add</Text>
          </Pressable>
        </Row>
        {sites.data?.length === 0 && (
          <Card onPress={() => nav.navigate('SiteForm')}>
            <T.p>☀️ Add your solar system details</T.p>
            <T.muted>System size, number of panels, roof type – so we can give you an accurate estimate.</T.muted>
          </Card>
        )}
        {sites.data?.map((s) => (
          <Card key={s.id} onPress={() => nav.navigate('SiteForm', { site: s })}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', fontSize: 16 }}>🏠 {s.label}</Text>
              <Text style={{ color: C.muted }}>Edit ›</Text>
            </Row>
            <T.muted style={{ marginTop: 4 }}>{s.address}</T.muted>
            <Row style={{ marginTop: 10, gap: 16 }}>
              <Stat v={`${Number(s.system_kw)} kW`} l="System" />
              <Stat v={s.panel_count} l="Panels" />
              <Stat v={s.inverter_brand || '—'} l="Inverter" />
            </Row>
          </Card>
        ))}
      </Screen>
    </SafeTop>
  );
}

const Stat = ({ v, l }: { v: any; l: string }) => (
  <View>
    <Text style={{ fontSize: 17, fontWeight: '800', color: C.ink }}>{v}</Text>
    <Text style={{ fontSize: 12, color: C.muted }}>{l}</Text>
  </View>
);
