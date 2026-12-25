import { useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { formatDate, SLOT_LABEL, formatINR } from '@shared';
import { useLoad, Screen, SafeTop, Card, T, Row, Pill, Chip, Btn, ServiceIcon, Stars, LoadState, Notice, C } from '../kit';
import { removeAction, useOffline, withPending } from '../offline';
import { CircleAlert, CloudUpload } from 'lucide-react-native';

export default function Bookings() {
  const nav = useNavigation<any>();
  const { data, error, reload, refresh, refreshing } = useLoad<any[]>('/bookings', 15000);
  const sites = useLoad<any[]>('/sites');
  const [tab, setTab] = useState<'active' | 'past'>('active');
  const { items } = useOffline();
  const unsent = items.filter((i) => i.kind === 'book');
  const list = (data || []).map((b) => withPending(b, `booking:${b.id}`)).filter((b) =>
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
        {unsent.map((i) => (
          <Notice key={i.id} icon={i.state === 'refused' ? CircleAlert : CloudUpload} tone={i.state === 'refused' ? 'bad' : undefined} title={i.state === 'refused' ? 'Booking not accepted' : 'Waiting to send'}>
            <T.muted style={{ marginTop: 2 }}>{i.label}</T.muted>
            <T.muted style={{ marginTop: 4 }}>{i.state === 'refused' ? i.error : 'Saved on this phone. We confirm it as soon as we are connected.'}</T.muted>
            {i.state === 'refused' && (
              <Btn
                small
                title="Book again"
                style={{ alignSelf: 'flex-start', marginTop: 10 }}
                onPress={() => {
                  removeAction(i.id);
                  nav.navigate('Book');
                }}
              />
            )}
          </Notice>
        ))}
        <LoadState q={{ data, error, reload }} />
        {data && !list.length && !unsent.length && (
          <Card>
            <T.p>{tab === 'active' ? 'No upcoming services.' : 'No past services yet.'}</T.p>
            {tab === 'active' && <Btn title="Book a service" kind="brand" style={{ marginTop: 12 }} onPress={startBooking} />}
          </Card>
        )}
        {list.map((b) => (
          <Card key={b.id} onPress={() => nav.navigate('BookingDetail', { id: b.id })}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Row style={{ flex: 1 }}>
                <ServiceIcon code={b.service_code} />
                <Text style={{ fontWeight: '600', fontSize: 15.5, color: C.ink, flexShrink: 1 }}>{b.service_name}</Text>
              </Row>
              <Pill status={b.status} />
            </Row>
            <T.muted style={{ marginTop: 6 }}>
              {formatDate(b.date)} · {SLOT_LABEL(b.slot)} · {b.code}
            </T.muted>
            <Row style={{ justifyContent: 'space-between', marginTop: 6 }}>
              <T.muted>{b.subscription_id ? `AMC visit ${b.visit_no}` : b.final_amount != null ? formatINR(b.final_amount) : `Est. ${formatINR(b.estimate_min)}–${formatINR(b.estimate_max)}`}</T.muted>
              {b.rating ? <Stars value={b.rating} size={13} /> : null}
            </Row>
          </Card>
        ))}
      </Screen>
    </SafeTop>
  );
}
