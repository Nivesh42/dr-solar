import { Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { formatDate, SLOT_LABEL } from '@shared';
import { useLoad, Screen, Card, T, Row, Pill, C } from '../kit';

export default function Jobs() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const scope = params?.scope || 'today';
  const { data, refresh, refreshing } = useLoad<any[]>(`/worker/jobs?scope=${scope}`, 10000);
  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {data && !data.length && (
        <Card>
          <T.p>{scope === 'today' ? '☕ No jobs for today.' : scope === 'upcoming' ? 'No upcoming jobs assigned yet.' : 'No completed jobs yet.'}</T.p>
        </Card>
      )}
      {data?.map((j) => (
        <Card key={j.id} onPress={() => nav.navigate('JobDetail', { id: j.id })} style={j.status === 'assigned' && scope === 'today' ? { borderLeftWidth: 5, borderLeftColor: C.brand } : undefined}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '900', fontSize: 18 }}>{SLOT_LABEL(j.slot)}</Text>
            <Pill status={j.status} />
          </Row>
          {scope !== 'today' && <T.muted>{formatDate(j.date)}</T.muted>}
          <Text style={{ fontWeight: '700', fontSize: 16, marginTop: 6 }}>
            {j.service_icon} {j.service_name} {j.is_redo ? '· REDO' : ''}
          </Text>
          <T.p style={{ marginTop: 2 }}>👤 {j.customer_name}</T.p>
          <T.muted>📍 {j.address}</T.muted>
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 6 }}>
            <T.muted>☀️ {j.panel_count} panels · {Number(j.system_kw)} kW</T.muted>
            <T.muted>{j.code}</T.muted>
          </View>
        </Card>
      ))}
    </Screen>
  );
}
