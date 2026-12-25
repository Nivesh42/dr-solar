import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { formatDate, isOverdue, SLOT_LABEL } from '@shared';
import { useLoad, Screen, Card, T, Row, Pill, C, ServiceIcon, IconText, LoadState } from '../kit';
import { prefetch, useOffline, withPending } from '../offline';
import PushNotice from '../PushNotice';
import { Coffee, MapPin, Sun, UserRound } from 'lucide-react-native';

export default function Jobs() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const scope = params?.scope || 'today';
  const { data, error, reload, refresh, refreshing } = useLoad<any[]>(`/worker/jobs?scope=${scope}`, 10000);
  useOffline();
  // Keep the details of open jobs on the phone, so they can be done without signal.
  const open = (scope === 'done' ? [] : data || []).filter((j) => !['completed', 'cancelled'].includes(j.status)).map((j) => j.id).join();
  useEffect(() => {
    if (open) void prefetch(open.split(',').map((id) => `/worker/jobs/${id}`));
  }, [open]);
  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {scope === 'today' && <PushNotice ask text="You will not hear about new jobs unless you open the app." />}
      <LoadState q={{ data, error, reload }} />
      {data && !data.length && (
        <Card>
          <Row>
            {scope === 'today' && <Coffee size={18} color={C.muted} strokeWidth={1.75} />}
            <T.p style={{ color: C.text2 }}>{scope === 'today' ? 'No jobs for today.' : scope === 'upcoming' ? 'No upcoming jobs assigned yet.' : 'No completed jobs yet.'}</T.p>
          </Row>
        </Card>
      )}
      {data?.map((row) => withPending(row, `job:${row.id}`)).map((j) => (
        <Card key={j.id} onPress={() => nav.navigate('JobDetail', { id: j.id })} style={j.status === 'assigned' && scope === 'today' ? { borderLeftWidth: 4, borderLeftColor: C.ink } : undefined}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '700', fontSize: 17, color: C.ink, letterSpacing: -0.2 }}>{SLOT_LABEL(j.slot)}</Text>
            <Pill status={j.status} />
          </Row>
          {(scope !== 'today' || isOverdue(j)) && <T.muted>{formatDate(j.date)}</T.muted>}
          {isOverdue(j) && <Text style={{ color: C.bad, fontWeight: '600', marginTop: 4 }}>Slot is over · call the office</Text>}
          <Row style={{ marginTop: 8 }}>
            <ServiceIcon code={j.service_code} size={16} />
            <Text style={{ fontWeight: '600', fontSize: 15, color: C.ink }}>
              {j.service_name}
              {j.is_redo ? <Text style={{ color: C.muted, fontWeight: '500' }}> · Redo</Text> : null}
            </Text>
          </Row>
          <IconText icon={UserRound}>{j.customer_name}</IconText>
          <IconText icon={MapPin} muted>{j.address}</IconText>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
            <IconText icon={Sun} muted>{j.panel_count} panels · {Number(j.system_kw)} kW</IconText>
            <T.muted style={{ marginTop: 4 }}>{j.code}</T.muted>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
