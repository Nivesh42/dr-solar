import { useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { formatDate } from '@shared';
import { api, useLoad, useBusy, Screen, Card, Btn, T, Loading, ServiceIcon, Row } from '../kit';
import SlotGrid from '../SlotGrid';

export default function ScheduleVisit() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const { data: b } = useLoad<any>(`/bookings/${params.id}`);
  const [when, setWhen] = useState<{ date?: string; slot?: string }>({});
  const { busy, run } = useBusy();
  if (!b) return <Loading />;
  return (
    <Screen>
      <Card>
        <Row style={{ marginBottom: 6 }}>
          <ServiceIcon code={b.service_code} />
          <T.h2 style={{ marginBottom: 0 }}>{b.service_name}</T.h2>
        </Row>
        <T.muted>
          {b.code}
          {b.plan_name ? ` · ${b.plan_name} visit ${b.visit_no}` : ''}
          {b.due_date ? ` · due around ${formatDate(b.due_date)}` : ''}
        </T.muted>
      </Card>
      <Card>
        <SlotGrid siteId={b.site_id} value={when} onChange={setWhen} near={b.status === 'unscheduled' ? b.due_date : undefined} />
      </Card>
      <Btn
        title="Confirm date & time"
        kind="brand"
        busy={busy}
        disabled={!when.slot}
        onPress={() =>
          run(async () => {
            await api.post(`/bookings/${b.id}/schedule`, when);
            nav.replace('BookingDetail', { id: b.id });
          })
        }
      />
    </Screen>
  );
}
