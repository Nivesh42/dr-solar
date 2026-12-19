import { Text, View } from 'react-native';
import { formatINR } from '@shared';
import { useAuth, useLoad, Screen, Card, T, Row, Btn, Divider, C, apiHost } from '../kit';

export default function Earnings() {
  const { user, signOut } = useAuth();
  const { data: e, refresh, refreshing } = useLoad<any>('/worker/earnings', 15000);
  const cat = useLoad<any>('/catalog');
  const demoMode = !!cat.data?.settings?.demo_mode;
  const Stat = ({ v, l, color }: { v: any; l: string; color?: string }) => (
    <View style={{ flex: 1, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.line, padding: 14 }}>
      <Text style={{ fontSize: 22, fontWeight: '900', color: color || C.ink }}>{v}</Text>
      <Text style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{l}</Text>
    </View>
  );
  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <T.h1>{user?.name}</T.h1>
      <T.muted style={{ marginBottom: 14 }}>+91 {user?.phone}</T.muted>
      {e && (
        <>
          <Row style={{ marginBottom: 10 }}>
            <Stat v={e.jobs_this_month} l="Jobs this month" />
            <Stat v={e.jobs_done} l="Jobs total" />
            <Stat v={e.avg_rating ? `${e.avg_rating}★` : '—'} l={`${e.ratings} ratings`} />
          </Row>
          <Row style={{ marginBottom: 14 }}>
            <Stat v={formatINR(e.to_handover)} l="Cash/UPI to hand over" color={e.to_handover ? C.bad : C.ok} />
            <Stat v={formatINR(e.total_collected)} l="Collected (all time)" />
          </Row>
          <Card>
            <T.h2>Recent collections</T.h2>
            {!e.recent.length && <T.muted>Nothing collected yet.</T.muted>}
            {e.recent.map((p: any) => (
              <Row key={p.id} style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
                <T.p>{p.code} · {p.method.toUpperCase()}</T.p>
                <T.p style={{ color: p.settled ? C.muted : C.ink }}>{formatINR(p.amount)} {p.settled ? '✓' : ''}</T.p>
              </Row>
            ))}
          </Card>
          <Card>
            <T.h2>Customer ratings</T.h2>
            {!e.rating_list.length && <T.muted>No ratings yet.</T.muted>}
            {e.rating_list.map((r: any, i: number) => (
              <View key={i} style={{ paddingVertical: 6 }}>
                <Text style={{ color: C.brand, fontSize: 16 }}>{'★'.repeat(r.rating)} <Text style={{ color: C.muted, fontSize: 13 }}>{r.code}</Text></Text>
                {r.review && <T.muted>“{r.review}”</T.muted>}
              </View>
            ))}
          </Card>
        </>
      )}
      <Divider />
      <Btn title="Log out" kind="danger" onPress={signOut} />
      <T.muted style={{ textAlign: 'center', marginTop: 12 }}>
        {demoMode ? `Dr Solar Partner demo · server ${apiHost()}` : 'Dr Solar Partner v1.0.0'}
      </T.muted>
    </Screen>
  );
}
