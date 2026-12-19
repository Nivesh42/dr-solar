import { useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { formatDate, formatINR, SLOT_LABEL } from '@shared';
import { useLoad, Screen, SafeTop, Card, T, Row, Pill, Btn, Divider, C } from '../kit';
import { PaySheet } from './BookingDetail';

export default function Amc() {
  const nav = useNavigation<any>();
  const { data, refresh, refreshing, reload } = useLoad<any[]>('/subscriptions');
  const [paying, setPaying] = useState<any>(null);
  return (
    <SafeTop>
      <Screen refreshing={refreshing} onRefresh={refresh}>
        <T.h1>My AMC</T.h1>
        {data && !data.length && (
          <Card>
            <T.h2>🔁 Never worry about dusty panels</T.h2>
            <T.muted>Annual plans with regular cleaning + maintenance visits, scheduled automatically through the year.</T.muted>
            <Btn title="See AMC plans" kind="brand" style={{ marginTop: 12 }} onPress={() => nav.navigate('Book')} />
          </Card>
        )}
        {data?.map((s) => {
          const done = s.visits.filter((v: any) => v.status === 'completed').length;
          return (
            <Card key={s.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '800', fontSize: 17, flex: 1 }}>{s.plan_name}</Text>
                <Text style={{ fontWeight: '700', color: s.payment_status === 'paid' ? C.ok : C.bad }}>{s.payment_status === 'paid' ? '✅ Paid' : 'Unpaid'}</Text>
              </Row>
              <T.muted>{s.site_label} · {formatDate(s.start_date)} → {formatDate(s.end_date)} · {formatINR(s.price)}</T.muted>
              <View style={{ height: 8, backgroundColor: C.line, borderRadius: 4, marginTop: 12 }}>
                <View style={{ height: 8, width: `${(100 * done) / s.visits.length}%`, backgroundColor: C.ok, borderRadius: 4 }} />
              </View>
              <T.muted style={{ marginTop: 4 }}>{done} of {s.visits.length} visits done</T.muted>
              {s.payment_status !== 'paid' && <Btn small title={`Pay ${formatINR(s.price)} online`} style={{ marginTop: 10, alignSelf: 'flex-start' }} onPress={() => setPaying(s)} />}
              <Divider />
              {s.visits.map((v: any) => (
                <Row key={v.id} style={{ justifyContent: 'space-between', paddingVertical: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontWeight: '700' }} onPress={() => nav.navigate('BookingDetail', { id: v.id })}>
                      {v.visit_no}. {v.service_icon} {v.service_name}
                    </Text>
                    <T.muted>{v.date ? `${formatDate(v.date)} · ${SLOT_LABEL(v.slot)}` : `Due ~${formatDate(v.due_date)}`}</T.muted>
                  </View>
                  {v.status === 'unscheduled' ? (
                    <Btn small kind="brand" title="Schedule" onPress={() => nav.navigate('ScheduleVisit', { id: v.id })} />
                  ) : (
                    <Pill status={v.status} />
                  )}
                </Row>
              ))}
            </Card>
          );
        })}
      </Screen>
      <PaySheet
        open={!!paying}
        amount={paying?.price || 0}
        orderTarget={paying ? { subscriptionId: paying.id } : null}
        onClose={() => setPaying(null)}
        onPaid={() => {
          setPaying(null);
          reload();
        }}
      />
    </SafeTop>
  );
}
