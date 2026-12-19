import { useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { formatDate, SLOT_LABEL, formatINR } from '@shared';
import { useLoad, Screen, SafeTop, Card, T, Row, Pill, Chip, Btn } from '../kit';

export default function Bookings() {
  const nav = useNavigation<any>();
  const { data, refresh, refreshing } = useLoad<any[]>('/bookings', 15000);
  const sites = useLoad<any[]>('/sites');
  const [tab, setTab] = useState<'active' | 'past'>('active');
  const list = (data || []).filter((b) =>
    tab === 'active' ? !['completed', 'cancelled', 'unscheduled'].includes(b.status) : ['completed', 'cancelled'].includes(b.status),
  );
  const startBooking = () => {
    if (sites.data && !sites.data.length) nav.navigate('SiteForm');
    else nav.navigate('Book');
  };
  return (
    <SafeTop>
      <Screen refreshing={refreshing} onRefresh={refresh}>
        <T.h1>My services</T.h1>
        <View style={{ flexDirection: 'row', marginBottom: 6 }}>
          <Chip label="Upcoming & ongoing" on={tab === 'active'} onPress={() => setTab('active')} />
          <Chip label="Past" on={tab === 'past'} onPress={() => setTab('past')} />
        </View>
        {data && !list.length && (
          <Card>
            <T.p>{tab === 'active' ? 'No upcoming services.' : 'No past services yet.'}</T.p>
            {tab === 'active' && <Btn title="Book a service" kind="brand" style={{ marginTop: 12 }} onPress={startBooking} />}
          </Card>
        )}
        {list.map((b) => (
          <Card key={b.id} onPress={() => nav.navigate('BookingDetail', { id: b.id })}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: '800', fontSize: 16, flex: 1 }}>{b.service_icon} {b.service_name}</Text>
              <Pill status={b.status} />
            </Row>
            <T.muted style={{ marginTop: 6 }}>
              {formatDate(b.date)} · {SLOT_LABEL(b.slot)} · {b.code}
            </T.muted>
            <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
              <T.muted>{b.subscription_id ? `AMC visit ${b.visit_no}` : b.final_amount != null ? formatINR(b.final_amount) : `Est. ${formatINR(b.estimate_min)}–${formatINR(b.estimate_max)}`}</T.muted>
              {b.rating ? <Text style={{ color: '#F59E0B' }}>{'★'.repeat(b.rating)}</Text> : null}
            </Row>
          </Card>
        ))}
      </Screen>
    </SafeTop>
  );
}
