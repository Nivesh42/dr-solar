import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { Bell, CalendarClock, ChevronRight, HardHat, House, MapPin, Plus, Sun } from 'lucide-react-native';
import { formatDate, isMissed, SLOT_LABEL } from '@shared';
import { useAuth, useLoad, Screen, SafeTop, Card, Btn, T, Row, Pill, ServiceIcon, IconText, LoadState, C } from '../kit';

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
        <Row style={{ justifyContent: 'space-between', marginBottom: 18, marginTop: 4 }}>
          <View>
            <T.muted>Namaste</T.muted>
            <T.h1 style={{ marginBottom: 0 }}>{user?.name?.split(' ')[0] || 'there'}</T.h1>
          </View>
          <Pressable
            onPress={() => nav.navigate('Notifications')}
            accessibilityLabel="Notifications"
            style={({ pressed }) => ({ backgroundColor: pressed ? C.subtle : C.card, borderRadius: 999, padding: 11, borderWidth: 1, borderColor: C.line })}
          >
            <Bell size={20} color={C.ink} strokeWidth={1.75} />
          </Pressable>
        </Row>

        <View style={{ backgroundColor: C.heroBg, borderRadius: 14, padding: 20, marginBottom: 20, borderWidth: 1, borderColor: C.heroLine }}>
          <Row style={{ gap: 6 }}>
            <Sun size={14} color={C.heroMuted} strokeWidth={2} />
            <Text style={{ color: C.heroMuted, fontWeight: '600', fontSize: 11.5, letterSpacing: 0.8 }}>DUSTY PANELS LOSE UP TO 25% OUTPUT</Text>
          </Row>
          <Text style={{ color: C.heroText, fontSize: 21, fontWeight: '600', marginTop: 8, lineHeight: 28, letterSpacing: -0.3 }}>
            Get your panels cleaned by trained technicians
          </Text>
          <Pressable
            onPress={() => (sites.data?.length ? nav.navigate('Book') : nav.navigate('SiteForm', { thenBook: true }))}
            style={({ pressed }) => ({ marginTop: 16, backgroundColor: C.heroText, opacity: pressed ? 0.85 : 1, borderRadius: 10, paddingVertical: 13, alignItems: 'center' })}
          >
            <Text style={{ color: C.heroBg, fontWeight: '600', fontSize: 15.5 }}>Book a service</Text>
          </Pressable>
        </View>

        <LoadState q={bookings} rows={2} />
        {active.length > 0 && (
          <>
            <T.label style={{ marginBottom: 8 }}>Ongoing services</T.label>
            {active.map((b) => (
              <Card key={b.id} onPress={() => nav.navigate('BookingDetail', { id: b.id })}>
                <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <Row style={{ flex: 1 }}>
                    <ServiceIcon code={b.service_code} />
                    <Text style={{ fontWeight: '600', fontSize: 15.5, color: C.ink, flexShrink: 1 }}>{b.service_name}</Text>
                  </Row>
                  <Pill status={b.status} />
                </Row>
                <T.muted style={{ marginTop: 8 }}>
                  {formatDate(b.date)} · {SLOT_LABEL(b.slot)} · {b.code}
                </T.muted>
                {b.worker_name && <IconText icon={HardHat}>{b.worker_name}</IconText>}
                {isMissed(b) && <Text style={{ color: C.bad, fontWeight: '600', marginTop: 6 }}>Slot missed · tap to pick a new time</Text>}
              </Card>
            ))}
          </>
        )}

        {nextAmc && (
          <Card onPress={() => nav.navigate('ScheduleVisit', { id: nextAmc.id })} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <CalendarClock size={20} color={C.ink} strokeWidth={1.75} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: '600', color: C.ink }}>Next AMC visit due around {formatDate(nextAmc.due_date)}</Text>
              <T.muted style={{ marginTop: 2 }}>{nextAmc.service_name} · tap to pick a date & time</T.muted>
            </View>
            <ChevronRight size={18} color={C.faint} />
          </Card>
        )}

        <Row style={{ justifyContent: 'space-between', marginTop: 12, marginBottom: 8 }}>
          <T.label>My solar systems</T.label>
          <Pressable onPress={() => nav.navigate('SiteForm')} hitSlop={8}>
            <Row style={{ gap: 4 }}>
              <Plus size={15} color={C.ink} strokeWidth={2} />
              <Text style={{ color: C.ink, fontWeight: '600' }}>Add</Text>
            </Row>
          </Pressable>
        </Row>
        {sites.data?.length === 0 && (
          <Card onPress={() => nav.navigate('SiteForm')}>
            <Row>
              <Sun size={18} color={C.ink} strokeWidth={1.75} />
              <T.p style={{ fontWeight: '600' }}>Add your solar system details</T.p>
            </Row>
            <T.muted style={{ marginTop: 4 }}>System size, number of panels, roof type – so we can give you an accurate estimate.</T.muted>
          </Card>
        )}
        {sites.data?.map((s) => (
          <Card key={s.id} onPress={() => nav.navigate('SiteForm', { site: s })}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Row style={{ flex: 1 }}>
                <House size={18} color={C.ink} strokeWidth={1.75} />
                <Text style={{ fontWeight: '600', fontSize: 15.5, color: C.ink }}>{s.label}</Text>
              </Row>
              <Row style={{ gap: 2 }}>
                <Text style={{ color: C.muted, fontSize: 13.5 }}>Edit</Text>
                <ChevronRight size={16} color={C.faint} />
              </Row>
            </Row>
            <T.muted style={{ marginTop: 4 }}>{s.address}</T.muted>
            {s.lat == null && <IconText icon={MapPin} style={{ marginTop: 6 }}>Tap to add the exact map location</IconText>}
            <View style={{ flexDirection: 'row', marginTop: 14, borderTopWidth: 1, borderTopColor: C.line, paddingTop: 12 }}>
              <Stat v={`${Number(s.system_kw)} kW`} l="System" />
              <Stat v={s.panel_count} l="Panels" />
              <Stat v={s.inverter_brand || '—'} l="Inverter" />
            </View>
          </Card>
        ))}
      </Screen>
    </SafeTop>
  );
}

const Stat = ({ v, l }: { v: any; l: string }) => (
  <View style={{ flex: 1 }}>
    <Text style={{ fontSize: 16, fontWeight: '600', color: C.ink }} numberOfLines={1}>{v}</Text>
    <Text style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{l}</Text>
  </View>
);
