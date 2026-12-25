import { useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { formatDate, formatINR, SLOT_LABEL } from '@shared';
import { useLoad, Screen, SafeTop, Card, T, Row, Pill, Btn, Divider, C, ServiceIcon, LoadState } from '../kit';
import { CircleCheck, Repeat } from 'lucide-react-native';
import { PaySheet } from './BookingDetail';
import InvoiceButton from '../InvoiceButton';

export default function Amc() {
  const nav = useNavigation<any>();
  const { data, error, refresh, refreshing, reload } = useLoad<any[]>('/subscriptions');
  const onlinePay = !!useLoad<any>('/catalog').data?.settings?.online_payments;
  const [paying, setPaying] = useState<any>(null);
  return (
    <SafeTop>
      <Screen refreshing={refreshing} onRefresh={refresh}>
        <T.h1>My AMC</T.h1>
        <LoadState q={{ data, error, reload }} rows={2} />
        {data && !data.length && (
          <Card>
            <T.h2 icon={Repeat}>Never worry about dusty panels</T.h2>
            <T.muted>Annual plans with regular cleaning + maintenance visits, scheduled automatically through the year.</T.muted>
            <Btn title="See AMC plans" kind="brand" style={{ marginTop: 12 }} onPress={() => nav.navigate('Book')} />
          </Card>
        )}
        {data?.map((s) => {
          const done = s.visits.filter((v: any) => v.status === 'completed').length;
          return (
            <Card key={s.id}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Text style={{ fontWeight: '600', fontSize: 16.5, flex: 1, color: C.ink }}>{s.plan_name}</Text>
                {s.payment_status === 'paid' ? (
                  <Row style={{ gap: 4 }}>
                    <CircleCheck size={15} color={C.ok} strokeWidth={2} />
                    <Text style={{ fontWeight: '600', color: C.ok }}>Paid</Text>
                  </Row>
                ) : (
                  <Text style={{ fontWeight: '600', color: C.bad }}>Unpaid</Text>
                )}
              </Row>
              <T.muted>{s.site_label} · {formatDate(s.start_date)} → {formatDate(s.end_date)} · {formatINR(s.price)}</T.muted>
              <View style={{ height: 6, backgroundColor: C.line, borderRadius: 3, marginTop: 12 }}>
                <View style={{ height: 6, width: `${(100 * done) / s.visits.length}%`, backgroundColor: C.ink, borderRadius: 3 }} />
              </View>
              <T.muted style={{ marginTop: 4 }}>{done} of {s.visits.length} visits done</T.muted>
              {s.payment_status !== 'paid' &&
                (onlinePay ? (
                  <Btn small title={`Pay ${formatINR(s.price)} online`} style={{ marginTop: 10, alignSelf: 'flex-start' }} onPress={() => setPaying(s)} />
                ) : (
                  <T.muted style={{ marginTop: 8 }}>Pay {formatINR(s.price)} to the technician by cash or UPI at your first visit.</T.muted>
                ))}
              {(s.invoices || []).map((i: any) => <InvoiceButton key={i.id} invoice={i} />)}
              <Divider />
              {s.visits.map((v: any) => (
                <Row key={v.id} style={{ justifyContent: 'space-between', paddingVertical: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Row style={{ gap: 6 }}>
                      <ServiceIcon code={v.service_code} size={15} />
                      <Text style={{ fontWeight: '600', color: C.ink }} onPress={() => nav.navigate('BookingDetail', { id: v.id })}>
                        {v.visit_no}. {v.service_name}
                      </Text>
                    </Row>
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
