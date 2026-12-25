import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { formatINR, formatDate, SLOT_LABEL } from '@shared';
import { useLoad, useBusy, Screen, Card, Btn, Input, T, Row, Chip, C, LoadState, ServiceIcon, IconText } from '../kit';
import { sendAction } from '../offline';
import { Banknote, Calendar, CreditCard, House, Info, Repeat } from 'lucide-react-native';
import SlotGrid from '../SlotGrid';

export default function Book() {
  const nav = useNavigation<any>();
  const sites = useLoad<any[]>('/sites');
  const cat = useLoad<any>('/catalog');
  const onlinePay = !!cat.data?.settings?.online_payments;
  const [siteId, setSiteId] = useState<number | null>(null);
  const [mode, setMode] = useState<'once' | 'amc'>('once');
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [planId, setPlanId] = useState<number | null>(null);
  const [when, setWhen] = useState<{ date?: string; slot?: string }>({});
  const [pay, setPay] = useState<'online' | 'later'>('later');
  const [notes, setNotes] = useState('');
  const est = useLoad<any>(siteId ? `/estimate?siteId=${siteId}` : null).data;
  const { busy, run } = useBusy();

  useEffect(() => {
    if (sites.data?.length && !siteId) setSiteId(sites.data[0].id);
  }, [sites.data]);

  if (!sites.data || !cat.data) return <Screen><LoadState q={sites.data ? cat : sites} /></Screen>;
  const site = sites.data.find((s) => s.id === siteId);
  const services: any[] = cat.data.serviceTypes;
  const plans: any[] = cat.data.plans;
  const range = (id: number) => est?.services.find((x: any) => x.id === id);
  const planPrice = (id: number) => est?.plans.find((x: any) => x.id === id)?.price;
  const svc = services.find((s) => s.id === serviceId);
  const plan = plans.find((p) => p.id === planId);
  const ready = siteId && when.date && when.slot && (mode === 'once' ? serviceId : planId);

  const confirm = () =>
    run(async () => {
      const at = `${formatDate(when.date)}, ${SLOT_LABEL(when.slot)}`;
      const common = { method: 'POST' as const, group: `new-booking:${Date.now()}`, kind: 'book' };
      const r =
        mode === 'once'
          ? await sendAction({ ...common, path: '/bookings', label: `Booking: ${svc?.name}, ${at}`, body: { siteId, serviceTypeId: serviceId, date: when.date, slot: when.slot, paymentMode: pay, notes } })
          : await sendAction({ ...common, path: '/subscriptions', label: `AMC: ${plan?.name}, first visit ${at}`, body: { siteId, planId, date: when.date, slot: when.slot } });
      // No answer yet: the booking is saved on the phone; "My services" shows it until it has been sent.
      if (!r) nav.replace('Main', { screen: 'Bookings' });
      else if (mode === 'once') nav.replace('BookingDetail', { id: r.id, justBooked: true });
      else nav.replace('BookingDetail', { id: r.firstBookingId, justBooked: true, autoPay: pay === 'online' });
    });

  const Step = ({ n, title }: { n: number; title: string }) => (
    <Row style={{ marginBottom: 10 }}>
      <View style={{ width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: C.ink, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: C.ink, fontWeight: '600', fontSize: 12.5 }}>{n}</Text>
      </View>
      <T.h2 style={{ marginBottom: 0 }}>{title}</T.h2>
    </Row>
  );

  return (
    <Screen>
      {sites.data.length > 1 && (
        <Card>
          <Step n={0} title="Which solar system?" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {sites.data.map((s) => <Chip key={s.id} label={`${s.label} · ${s.panel_count} panels`} on={s.id === siteId} onPress={() => { setSiteId(s.id); setWhen({}); }} />)}
          </View>
        </Card>
      )}

      <Card>
        <Step n={1} title="One-time or AMC plan?" />
        <Row>
          <Pressable onPress={() => setMode('once')} style={[seg(), mode === 'once' && segOn()]}>
            <Text style={[segT(), mode === 'once' && { color: C.onInk }]}>One-time</Text>
          </Pressable>
          <Pressable onPress={() => setMode('amc')} style={[seg(), mode === 'amc' && segOn()]}>
            <Text style={[segT(), mode === 'amc' && { color: C.onInk }]}>Periodic (AMC)</Text>
          </Pressable>
        </Row>
      </Card>

      <Card>
        <Step n={2} title={mode === 'once' ? 'Choose service' : 'Choose AMC plan'} />
        {mode === 'once'
          ? services.map((s) => {
              const r = range(s.id);
              const on = s.id === serviceId;
              return (
                <Pressable key={s.id} onPress={() => setServiceId(s.id)} style={[opt(), on && optOn()]}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Row style={{ flex: 1 }}>
                      <ServiceIcon code={s.code} />
                      <Text style={{ fontWeight: '600', fontSize: 15.5, color: C.ink, flexShrink: 1 }}>{s.name}</Text>
                    </Row>
                    {r && <Text style={{ fontWeight: '600', color: C.ink }}>{r.min === r.max ? formatINR(r.min) : `${formatINR(r.min)}–${formatINR(r.max)}`}</Text>}
                  </Row>
                  <T.muted style={{ marginTop: 4 }}>{s.description}</T.muted>
                </Pressable>
              );
            })
          : plans.map((p) => {
              const on = p.id === planId;
              return (
                <Pressable key={p.id} onPress={() => setPlanId(p.id)} style={[opt(), on && optOn()]}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Text style={{ fontWeight: '600', fontSize: 15.5, flex: 1, color: C.ink }}>{p.name}</Text>
                    <Text style={{ fontWeight: '600', color: C.ink }}>{formatINR(planPrice(p.id))}/yr</Text>
                  </Row>
                  <T.muted style={{ marginTop: 4 }}>{p.description}</T.muted>
                </Pressable>
              );
            })}
        {mode === 'once' ? (
          <IconText icon={Info} muted style={{ marginTop: 6 }}>Rough estimate for {site?.panel_count} panels. We confirm the final price after the visit and you approve it in the app. You pay nothing before that.</IconText>
        ) : (
          <IconText icon={Info} muted style={{ marginTop: 6 }}>All visits are pre-scheduled through the year. You pick the date for each visit. Parts (if needed) are charged separately with your approval.</IconText>
        )}
      </Card>

      {siteId && (
        <Card>
          <Step n={3} title={mode === 'once' ? 'Pick date & time' : 'Pick date for first visit'} />
          <SlotGrid key={siteId} siteId={siteId} value={when} onChange={setWhen} />
        </Card>
      )}

      <Card>
        <Step n={4} title="Payment" />
        <Pressable onPress={() => setPay('later')} style={[opt(), pay === 'later' && optOn()]}>
          <Row style={{ marginBottom: 4 }}>
            <Banknote size={18} color={C.ink} strokeWidth={1.75} />
            <Text style={{ fontWeight: '600', color: C.ink }}>Pay after service</Text>
          </Row>
          <T.muted>
            {onlinePay
              ? 'Cash or UPI to the technician, or pay in the app after approving the final price.'
              : 'Pay the technician by cash or UPI after the work is done.'}
          </T.muted>
        </Pressable>
        {onlinePay && (
        <Pressable onPress={() => setPay('online')} style={[opt(), pay === 'online' && optOn()]}>
          <Row style={{ marginBottom: 4 }}>
            <CreditCard size={18} color={C.ink} strokeWidth={1.75} />
            <Text style={{ fontWeight: '600', color: C.ink }}>Pay online {mode === 'amc' ? 'now' : 'in app'}</Text>
          </Row>
          <T.muted>
            {mode === 'amc'
              ? planId
                ? `Pay ${formatINR(planPrice(planId) || 0)} now via UPI / card (Razorpay)`
                : 'Select an AMC plan above to see the amount payable via Razorpay'
              : 'UPI / card / netbanking via Razorpay once the final price is approved.'}
          </T.muted>
        </Pressable>
        )}
        <Input label="Anything we should know? (optional)" value={notes} onChangeText={setNotes} placeholder="e.g. call before coming" />
      </Card>

      {ready && (
        <Card style={{ backgroundColor: C.subtle }}>
          <T.label style={{ marginBottom: 6 }}>Summary</T.label>
          {mode === 'once' ? (
            <Row>
              <ServiceIcon code={svc?.code} size={16} />
              <T.p style={{ fontWeight: '600' }}>{svc?.name}</T.p>
            </Row>
          ) : (
            <IconText icon={Repeat}>{plan?.name}</IconText>
          )}
          <IconText icon={Calendar}>{formatDate(when.date)} · {SLOT_LABEL(when.slot)}</IconText>
          <IconText icon={House}>{site?.label} – {site?.address}</IconText>
        </Card>
      )}
      <Btn title={mode === 'amc' && pay === 'online' ? 'Pay & activate AMC' : 'Confirm booking'} kind="brand" busy={busy} disabled={!ready} onPress={confirm} />
    </Screen>
  );
}

// Functions, not constants, so they pick up the current light/dark palette.
const seg = () => ({ flex: 1, paddingVertical: 12, borderRadius: 10, borderWidth: 1, borderColor: C.line, alignItems: 'center' as const, backgroundColor: C.card });
const segOn = () => ({ backgroundColor: C.ink, borderColor: C.ink });
const segT = () => ({ fontWeight: '600' as const, color: C.ink });
const opt = () => ({ borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 14, marginBottom: 10, backgroundColor: C.card });
const optOn = () => ({ borderColor: C.ink, borderWidth: 1.5, backgroundColor: C.subtle });
