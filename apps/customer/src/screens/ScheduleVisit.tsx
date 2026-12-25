import { useState } from 'react';
import { useNavigation, useRoute } from '@react-navigation/native';
import { formatDate } from '@shared';
import { SLOT_LABEL } from '@shared';
import { useLoad, useBusy, Screen, Card, Btn, T, LoadState, ServiceIcon, Row } from '../kit';
import { sendAction } from '../offline';
import SlotGrid from '../SlotGrid';

export default function ScheduleVisit() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const q = useLoad<any>(`/bookings/${params.id}`);
  const b = q.data;
  const [when, setWhen] = useState<{ date?: string; slot?: string }>({});
  const { busy, run } = useBusy();
  if (!b) return <Screen><LoadState q={q} /></Screen>;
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
            await sendAction({
              method: 'POST',
              path: `/bookings/${b.id}/schedule`,
              group: `booking:${b.id}`,
              kind: 'schedule',
              label: `New time ${formatDate(when.date)}, ${SLOT_LABEL(when.slot)} · ${b.code}`,
              body: when,
              returns: `/bookings/${b.id}`,
              patch: { set: { ...when, status: 'booked', worker_id: null, worker_name: null } },
            });
            nav.replace('BookingDetail', { id: b.id });
          })
        }
      />
    </Screen>
  );
}
