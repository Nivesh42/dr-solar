import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SLOT_LABEL } from '@shared';
import { api, T, C, Chip, Btn } from './kit';

type Day = { date: string; slots: { slot: string; available: boolean }[] };

function formatDayPartsIST(ymd: string) {
  // Parse at 12:00 UTC so IST (+05:30) always resolves to the exact same calendar date on every device timezone
  const dt = new Date(`${ymd}T12:00:00Z`);
  return {
    weekday: dt.toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }),
    dayNum: dt.toLocaleDateString('en-IN', { day: 'numeric', timeZone: 'Asia/Kolkata' }),
    month: dt.toLocaleDateString('en-IN', { month: 'short', timeZone: 'Asia/Kolkata' }),
  };
}

/** Calendar strip of the next days + available slots for a site. */
export default function SlotGrid({
  siteId,
  value,
  onChange,
  near,
}: {
  siteId: number;
  value: { date?: string; slot?: string };
  onChange: (v: { date: string; slot: string }) => void;
  near?: string;
}) {
  const [days, setDays] = useState<Day[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState<string | undefined>(value.date);

  const loadSlots = useCallback(() => {
    let active = true;
    setDays(null);
    setError(null);
    api
      .get<Day[]>(`/slots?siteId=${siteId}`)
      .then((d) => {
        if (!active) return;
        setDays(d);
        setDate((cur) => {
          if (cur && d.some((x) => x.date === cur && x.slots.some((s) => s.available))) return cur;
          const pref = near ? d.find((x) => x.date >= near && x.slots.some((s) => s.available)) : null;
          return (pref || d.find((x) => x.slots.some((s) => s.available)))?.date;
        });
      })
      .catch((e: any) => {
        if (!active) return;
        setError(e?.message || 'Could not load available slots. Check your connection.');
      });
    return () => {
      active = false;
    };
  }, [siteId, near]);

  useEffect(() => loadSlots(), [loadSlots]);

  if (error) {
    return (
      <View style={{ paddingVertical: 12 }}>
        <T.muted style={{ color: C.bad, marginBottom: 8 }}>{error}</T.muted>
        <Btn small kind="ghost" title="Retry" style={{ alignSelf: 'flex-start' }} onPress={loadSlots} />
      </View>
    );
  }
  if (!days) return <ActivityIndicator color={C.brand} style={{ margin: 20 }} />;

  const day = days.find((d) => d.date === date);
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
        {days.map((d) => {
          const { weekday, dayNum, month } = formatDayPartsIST(d.date);
          const any = d.slots.some((s) => s.available);
          const on = d.date === date;
          return (
            <Pressable
              key={d.date}
              disabled={!any}
              onPress={() => setDate(d.date)}
              style={{
                width: 62,
                paddingVertical: 10,
                marginRight: 8,
                borderRadius: 10,
                alignItems: 'center',
                borderWidth: 1,
                borderColor: on ? C.ink : C.line,
                backgroundColor: on ? C.ink : C.card,
                opacity: any ? 1 : 0.35,
              }}
            >
              <Text style={{ fontSize: 12, color: on ? C.onInk : C.muted, opacity: on ? 0.7 : 1 }}>{weekday}</Text>
              <Text style={{ fontSize: 19, fontWeight: '600', color: on ? C.onInk : C.ink, marginVertical: 1 }}>{dayNum}</Text>
              <Text style={{ fontSize: 11, color: on ? C.onInk : C.muted, opacity: on ? 0.7 : 1 }}>{month}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {day ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {day.slots.map((s) => (
            <Chip
              key={s.slot}
              label={SLOT_LABEL(s.slot) + (s.available ? '' : ' · full')}
              disabled={!s.available}
              on={value.date === day.date && value.slot === s.slot}
              onPress={() => onChange({ date: day.date, slot: s.slot })}
            />
          ))}
        </View>
      ) : (
        <T.muted>No free slots in the next days. Please call us.</T.muted>
      )}
    </View>
  );
}
