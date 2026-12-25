import { Text, View } from 'react-native';
import { formatINR } from '@shared';
import { useAuth, useLoad, Screen, Card, T, Row, Btn, Divider, C, apiHost, Stars, ThemePicker } from '../kit';
import { Check, LogOut } from 'lucide-react-native';

export default function Earnings() {
  const { user, askSignOut } = useAuth();
  const { data: e, refresh, refreshing } = useLoad<any>('/worker/earnings', 15000);
  const cat = useLoad<any>('/catalog');
  const demoMode = !!cat.data?.settings?.demo_mode;
  const Stat = ({ v, l, color }: { v: any; l: string; color?: string }) => (
    <View style={{ flex: 1, backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: C.line, padding: 14 }}>
      <Text style={{ fontSize: 21, fontWeight: '700', color: color || C.ink, letterSpacing: -0.3 }}>{v}</Text>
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
            <Stat v={formatINR(e.to_handover)} l="Cash/UPI to hand over" color={e.to_handover ? C.bad : C.ink} />
            <Stat v={formatINR(e.total_collected)} l="Collected (all time)" />
          </Row>
          <Card>
            <T.h2>Recent collections</T.h2>
            {!e.recent.length && <T.muted>Nothing collected yet.</T.muted>}
            {e.recent.map((p: any) => (
              <Row key={p.id} style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
                <T.p>{p.code} · {p.method.toUpperCase()}</T.p>
                <Row style={{ gap: 4 }}>
                  <T.p style={{ color: p.settled ? C.muted : C.ink }}>{formatINR(p.amount)}</T.p>
                  {p.settled ? <Check size={14} color={C.muted} strokeWidth={2.5} /> : null}
                </Row>
              </Row>
            ))}
          </Card>
          <Card>
            <T.h2>Customer ratings</T.h2>
            {!e.rating_list.length && <T.muted>No ratings yet.</T.muted>}
            {e.rating_list.map((r: any, i: number) => (
              <View key={i} style={{ paddingVertical: 6 }}>
                <Row>
                  <Stars value={r.rating} size={14} />
                  <T.muted>{r.code}</T.muted>
                </Row>
                {r.review && <T.muted>“{r.review}”</T.muted>}
              </View>
            ))}
          </Card>
        </>
      )}
      <Card>
        <T.label style={{ marginBottom: 8 }}>Appearance</T.label>
        <ThemePicker />
      </Card>
      <Btn title="Log out" kind="ghost" icon={LogOut} onPress={askSignOut} />
      <T.muted style={{ textAlign: 'center', marginTop: 12 }}>
        {demoMode ? `Dr Solar Partner demo · server ${apiHost()}` : 'Dr Solar Partner v1.0.0'}
      </T.muted>
    </Screen>
  );
}
