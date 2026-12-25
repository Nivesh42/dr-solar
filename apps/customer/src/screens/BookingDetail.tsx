import { useEffect, useState } from 'react';
import { Alert, Linking, Modal, Pressable, Switch, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { formatINR, formatDate, SLOT_LABEL, STATUS_LABELS, isMissed, type BookingStatus } from '@shared';
import { AfterServiceOffer } from '../PartnerConsent';
import SponsorCard from '../SponsorCard';
import { sendAction, useOffline, withPending, type Action } from '../offline';
import PushNotice from '../PushNotice';
import InvoiceButton from '../InvoiceButton';
import { api, confirmAction, useLoad, useBusy, Screen, Card, Btn, Input, T, Row, Pill, StageTracker, PhotoStrip, pickPhotos, LoadState, Divider, C, Notice, ServiceIcon, IconText, Stars, TickBox } from '../kit';
import { Calendar, CalendarClock, Camera, Check, Circle, CircleCheck, CircleDot, CreditCard, FileText, Flag, HardHat, History, House, ImagePlus, KeyRound, Landmark, ListChecks, Phone, Receipt, Smartphone, Star, Wallet } from 'lucide-react-native';

export default function BookingDetail() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const path = `/bookings/${params.id}`;
  const group = `booking:${params.id}`;
  const { data: saved, error, reload, refresh, refreshing } = useLoad<any>(path, 5000);
  const { items } = useOffline();
  const b = withPending(saved, group);
  const refused = items.find((i) => i.group === group && i.state === 'refused');
  const cat = useLoad<any>('/catalog');
  const onlinePay = !!cat.data?.settings?.online_payments;
  const autoCompleteHours = cat.data?.settings?.auto_complete_hours ?? 48;
  const { busy, run } = useBusy();
  const [rating, setRating] = useState(0);
  const [review, setReview] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [autoPayHandled, setAutoPayHandled] = useState(false);
  useEffect(() => {
    if (params.autoPay && onlinePay && !autoPayHandled && b && (b.amount_due?.total || 0) > 0) {
      setAutoPayHandled(true);
      setPayOpen(true);
    }
  }, [params.autoPay, onlinePay, autoPayHandled, b]);
  if (!b) return <Screen><LoadState q={{ data: saved, error, reload }} /></Screen>;

  // Saved on the phone first, then sent when the server answers (see offline.ts).
  const send = (to: string, label: string, set: Record<string, any>, body?: any, more?: Partial<Action>) =>
    run(() => sendAction({ method: 'POST', path: `${path}/${to}`, group, kind: to, label: `${label} · ${b.code}`, body, returns: path, patch: { set }, ...more }));
  const complete = () => send('complete', 'Rating', { status: 'completed', rating, review }, { rating, review });
  const due = b.amount_due?.total || 0;
  const canCancel = ['booked', 'assigned', 'unscheduled'].includes(b.status);
  const canReschedule = ['booked', 'unscheduled'].includes(b.status); // once assigned, the office moves it
  const showOtp = ['booked', 'assigned', 'on_the_way'].includes(b.status);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {params.justBooked && b.status === 'booked' && (
        <Notice icon={CircleCheck} tone="ok" title="Booking confirmed">We'll assign a technician and notify you.</Notice>
      )}
      {!['completed', 'cancelled'].includes(b.status) && <PushNotice ask text="Turn them on to hear when a technician is assigned, on the way, or when a price needs your approval." />}
      {refused && <Notice icon={Flag} tone="bad" title={`Not accepted: ${refused.label.split(' · ')[0]}`}>{`${refused.error || ''} Please check and try again.`}</Notice>}

      <Card>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <Row>
              <ServiceIcon code={b.service_code} size={20} />
              <Text style={{ fontSize: 19, fontWeight: '600', color: C.ink, flexShrink: 1, letterSpacing: -0.2 }}>{b.service_name}</Text>
            </Row>
            <T.muted style={{ marginTop: 4 }}>{b.code}{b.plan_name ? ` · ${b.plan_name} · visit ${b.visit_no}` : ''}{b.is_redo ? ' · Free redo' : ''}</T.muted>
          </View>
          <Pill status={b.status} />
        </Row>
        <Divider />
        <IconText icon={Calendar}>{b.date ? `${formatDate(b.date)} · ${SLOT_LABEL(b.slot)}` : `Due around ${formatDate(b.due_date)} – pick a date`}</IconText>
        <IconText icon={House} muted>{b.site_label} · {b.address}</IconText>
        {canCancel && (
          <Row style={{ marginTop: 12 }}>
            {canReschedule && <Btn small kind={b.status === 'unscheduled' ? 'brand' : 'ghost'} title={b.status === 'unscheduled' ? 'Pick date & time' : 'Reschedule'} onPress={() => nav.navigate('ScheduleVisit', { id: b.id })} />}
            {b.status !== 'unscheduled' && (
              <Btn small kind="danger" title="Cancel" onPress={() => confirmAction('Cancel booking?', 'Are you sure?', 'Yes, cancel', () => send('cancel', 'Cancel booking', { status: 'cancelled' }), true)} />
            )}
          </Row>
        )}
      </Card>

      {isMissed(b) && (
        <Notice icon={CalendarClock} tone="bad" title="Sorry, we missed this slot">
          <T.muted style={{ marginTop: 2, marginBottom: 10 }}>No technician was free in time. Please pick a new date and time.</T.muted>
          <Btn small title="Pick a new time" style={{ alignSelf: 'flex-start' }} onPress={() => nav.navigate('ScheduleVisit', { id: b.id })} />
        </Notice>
      )}
      {showOtp && b.status !== 'booked' && (
        <Card style={{ backgroundColor: C.heroBg, borderColor: C.heroLine }}>
          <Row style={{ gap: 6 }}>
            <KeyRound size={15} color={C.heroMuted} strokeWidth={2} />
            <Text style={{ color: C.heroText, opacity: 0.85, fontWeight: '500', flexShrink: 1 }}>Share this code with the technician when they arrive</Text>
          </Row>
          <Text style={{ color: C.heroText, fontSize: 38, fontWeight: '700', letterSpacing: 14, marginTop: 8 }}>{b.start_otp}</Text>
          <Text style={{ color: C.heroMuted, fontSize: 12.5 }}>Work can only start after this code is verified.</Text>
        </Card>
      )}

      {b.worker_name && (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row>
              <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.subtle, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }}>
                <HardHat size={20} color={C.ink} strokeWidth={1.75} />
              </View>
              <View>
                <Text style={{ fontWeight: '600', fontSize: 15.5, color: C.ink }}>{b.worker_name}</Text>
                <T.muted>Your Dr Solar technician</T.muted>
              </View>
            </Row>
            <Btn small kind="ghost" title="Call" icon={Phone} onPress={() => Linking.openURL(`tel:${b.worker_phone}`)} />
          </Row>
        </Card>
      )}

      {b.quote_status === 'pending' && b.status !== 'cancelled' && (
        <Card style={{ borderColor: C.ink, borderWidth: 1.5 }}>
          <T.h2 icon={Receipt}>{b.payment_mode === 'amc' ? 'Approve extra charges' : 'Approve the final price'}</T.h2>
          <T.muted style={{ marginBottom: 8 }}>Dr Solar has set the {b.payment_mode === 'amc' ? 'extra charges' : 'final price'} for this service:</T.muted>
          {b.quote_items.map((i: any, k: number) => (
            <Row key={k} style={{ justifyContent: 'space-between', marginBottom: 4 }}>
              <T.p style={{ flex: 1 }}>{i.label}</T.p>
              <T.p>{formatINR(i.amount)}</T.p>
            </Row>
          ))}
          <Divider />
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '600', fontSize: 15.5, color: C.ink }}>Total</Text>
            <Text style={{ fontWeight: '700', fontSize: 18, color: C.ink }}>{formatINR(b.final_amount)}</Text>
          </Row>
          {b.payment_mode !== 'amc' && <T.muted style={{ marginTop: 4 }}>Estimate was {formatINR(b.estimate_min)}–{formatINR(b.estimate_max)}</T.muted>}
          <Row style={{ marginTop: 12 }}>
            <Btn title="Reject" kind="danger" style={{ flex: 1 }} busy={busy} onPress={() => send('quote/reject', 'Price rejected', { quote_status: 'rejected' }, { amount: b.final_amount }, { kind: 'quote' })} />
            <Btn title="Approve" kind="ok" style={{ flex: 2 }} busy={busy} onPress={() => send('quote/approve', `Price ${formatINR(b.final_amount)} approved`, { quote_status: 'approved' }, { amount: b.final_amount }, { kind: 'quote' })} />
          </Row>
        </Card>
      )}

      {b.status !== 'cancelled' && b.stages?.length > 0 && (
        <Card>
          <T.h2>Progress</T.h2>
          <StageTracker stages={b.stages} status={b.status === 'issue_raised' ? 'work_submitted' : b.status} />
          {b.status === 'issue_raised' && <IconText icon={Flag} style={{ marginTop: 10 }}>You raised an issue – our team will contact you.</IconText>}
        </Card>
      )}

      {(b.before_photos.length > 0 || b.after_photos.length > 0) && (
        <Card>
          <T.h2 icon={Camera}>Before</T.h2>
          <PhotoStrip urls={b.before_photos} size={110} />
          <T.h2 icon={Camera} style={{ marginTop: 14 }}>After</T.h2>
          <PhotoStrip urls={b.after_photos} size={110} />
          {Object.keys(b.checklist_results || {}).length > 0 && (
            <>
              <Divider />
              <T.h2 icon={ListChecks}>Work checklist</T.h2>
              {(b.checklist || []).map((c: string) => (
                <Row key={c} style={{ marginBottom: 8, alignItems: 'flex-start' }}>
                  <TickBox on={!!b.checklist_results[c]} size={18} />
                  <T.p style={{ flex: 1, color: b.checklist_results[c] ? C.ink : C.muted }}>{c}</T.p>
                </Row>
              ))}
            </>
          )}
          {b.worker_notes && <IconText icon={FileText} muted style={{ marginTop: 8 }}>{b.worker_notes}</IconText>}
        </Card>
      )}

      <Card>
        <T.h2 icon={Wallet}>Payment</T.h2>
        {b.payment_mode === 'amc' ? (
          <T.p>Covered by your AMC plan{b.quote_items.length ? ' (extras below)' : ''}</T.p>
        ) : b.quote_status === 'approved' ? (
          <T.p>Final price: <Text style={{ fontWeight: '700' }}>{formatINR(b.final_amount)}</Text></T.p>
        ) : (
          <T.p>Estimate: {formatINR(b.estimate_min)} – {formatINR(b.estimate_max)} (we confirm the final price after the visit)</T.p>
        )}
        {b.paid_amount > 0 && (
          <Row style={{ marginTop: 6 }}>
            <CircleCheck size={16} color={C.ok} strokeWidth={2} />
            <T.p style={{ color: C.ok, fontWeight: '600' }}>Paid {formatINR(b.paid_amount)}</T.p>
          </Row>
        )}
        {(b.invoices || []).map((i: any) => <InvoiceButton key={i.id} invoice={i} />)}
        {due > 0 && (
          <>
            <T.muted style={{ marginTop: 6 }}>
              Due now: {formatINR(due)}{b.amount_due.subscription ? ` (incl. AMC fee ${formatINR(b.amount_due.subscription)})` : ''}
            </T.muted>
            {onlinePay ? (
              <>
                <Btn title={`Pay ${formatINR(due)} online`} style={{ marginTop: 10 }} onPress={() => setPayOpen(true)} />
                <T.muted style={{ marginTop: 6, textAlign: 'center' }}>or pay cash / UPI to the technician</T.muted>
              </>
            ) : (
              <T.muted style={{ marginTop: 6 }}>Pay the technician by cash or UPI.</T.muted>
            )}
          </>
        )}
      </Card>

      {['work_submitted', 'completed'].includes(b.status) && <SponsorCard sponsor={cat.data?.sponsor} />}

      {b.status === 'work_submitted' && (
        <Card style={{ borderColor: C.ink, borderWidth: 1.5 }}>
          <T.h2 icon={Star}>How did we do?</T.h2>
          <T.muted>Check the before/after photos above, rate the job and mark it complete. It will auto-complete in {autoCompleteHours} hours if there's no response.</T.muted>
          <Stars value={rating} onChange={setRating} size={34} />
          <Input placeholder="Write a review (optional)" value={review} onChangeText={setReview} />
          <Btn title="Mark as complete" icon={Check} kind="ok" busy={busy} disabled={!rating} onPress={complete} />
          <Btn title="Something's not right" icon={Flag} kind="danger" style={{ marginTop: 8 }} onPress={() => setIssueOpen(true)} />
        </Card>
      )}
      {b.status === 'completed' && !b.rating && (
        <Card>
          <T.h2 icon={Star}>Rate this service</T.h2>
          <Stars value={rating} onChange={setRating} size={34} />
          <Input placeholder="Write a review (optional)" value={review} onChangeText={setReview} />
          <Btn title="Submit rating" busy={busy} disabled={!rating} onPress={complete} />
        </Card>
      )}
      {b.rating && (
        <Card>
          <T.h2>Your rating</T.h2>
          <Stars value={b.rating} size={22} />
          {b.review && <T.p style={{ marginTop: 4 }}>“{b.review}”</T.p>}
          {b.status === 'completed' && !b.issues?.length && <Btn small kind="ghost" title="Report a problem" style={{ marginTop: 10, alignSelf: 'flex-start' }} onPress={() => setIssueOpen(true)} />}
        </Card>
      )}
      {/* Asked once, after a happy visit (rated, no complaint) */}
      {b.status === 'completed' && !!b.rating && !b.issues?.length && <AfterServiceOffer partner={cat.data?.partner} />}

      <Card>
        <T.h2 icon={History}>History</T.h2>
        {b.events.map((e: any) => (
          <View key={e.id} style={{ marginBottom: 8 }}>
            <T.p>{STATUS_LABELS[e.status as BookingStatus] || e.status}{e.note ? ` – ${e.note}` : ''}</T.p>
            <T.muted>{new Date(e.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</T.muted>
          </View>
        ))}
      </Card>

      <PaySheet
        open={payOpen}
        amount={due}
        orderTarget={{ bookingId: b.id }}
        onClose={() => setPayOpen(false)}
        onPaid={() => {
          setPayOpen(false);
          reload();
        }}
      />
      <IssueSheet open={issueOpen} onClose={() => setIssueOpen(false)} onSubmit={async ({ photos, ...body }) => { await send('issue', 'Problem report', { status: 'issue_raised' }, { ...body, photos: [] }, { files: photos, filesTo: 'photos' }); setIssueOpen(false); }} busy={busy} />
    </Screen>
  );
}

export { Stars };

const PAY_ICONS: Record<string, any> = { UPI: Smartphone, Card: CreditCard, Netbanking: Landmark, Wallet: Wallet };
const PayIcon = ({ m }: { m: string }) => {
  const I = PAY_ICONS[m] || Wallet;
  return <View style={{ marginRight: 12 }}><I size={18} color={C.ink} strokeWidth={1.75} /></View>;
};

/** Online checkout sheet supporting live Razorpay Checkout and local signed Demo verification. */
export function PaySheet({
  open,
  amount,
  orderTarget,
  onClose,
  onPaid,
}: {
  open: boolean;
  amount: number;
  orderTarget: { bookingId?: number; subscriptionId?: number } | null;
  onClose: () => void;
  onPaid: () => void;
}) {
  const [method, setMethod] = useState('UPI');
  const [awaitingBrowser, setAwaitingBrowser] = useState(false);
  const { busy, run } = useBusy();

  useEffect(() => {
    if (!open) setAwaitingBrowser(false);
  }, [open]);

  const startPayment = () => {
    if (!orderTarget) return;
    run(async () => {
      const order = await api.post<any>('/payments/orders', orderTarget);
      if (order.provider === 'demo' && order.demoCheckout) {
        await api.post('/payments/verify', {
          orderId: order.orderId,
          paymentId: order.demoCheckout.paymentId,
          signature: order.demoCheckout.signature,
        });
        onPaid();
        return;
      }
      // Live Razorpay: open hosted Razorpay Checkout in browser; webhook/callback confirms payment
      setAwaitingBrowser(true);
      await Linking.openURL(order.checkoutUrl);
    });
  };

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, paddingBottom: 40 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '600', fontSize: 17, color: C.ink }}>Dr Solar</Text>
            <Text style={{ fontSize: 11, color: C.muted }}>Secured by Razorpay</Text>
          </Row>
          <Text style={{ fontSize: 30, fontWeight: '700', marginVertical: 12, color: C.ink, letterSpacing: -0.5 }}>{formatINR(amount)}</Text>
          {awaitingBrowser ? (
            <>
              <T.p style={{ marginBottom: 12 }}>Complete your payment in the Razorpay window, then tap below to refresh your status.</T.p>
              <Btn title="I've completed payment" kind="ok" onPress={onPaid} />
              <Btn title="Cancel" kind="ghost" onPress={onClose} style={{ marginTop: 8 }} />
            </>
          ) : (
            <>
              {['UPI', 'Card', 'Netbanking', 'Wallet'].map((m) => (
                <Pressable
                  key={m}
                  onPress={() => setMethod(m)}
                  style={{ flexDirection: 'row', alignItems: 'center', padding: 14, borderColor: method === m ? C.ink : C.line, borderWidth: method === m ? 1.5 : 1, borderRadius: 10, marginBottom: 8 }}
                >
                  <PayIcon m={m} />
                  <Text style={{ fontWeight: '500', flex: 1, color: C.ink }}>{m}</Text>
                  {method === m ? <CircleDot size={18} color={C.ink} /> : <Circle size={18} color={C.faint} />}
                </Pressable>
              ))}
              <Btn title={`Pay ${formatINR(amount)}`} busy={busy} onPress={startPayment} style={{ marginTop: 8 }} />
              <Btn title="Cancel" kind="ghost" onPress={onClose} style={{ marginTop: 8 }} />
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

function IssueSheet({ open, onClose, onSubmit, busy }: { open: boolean; onClose: () => void; onSubmit: (b: any) => void; busy: boolean }) {
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [wantsRedo, setWantsRedo] = useState(true);

  useEffect(() => {
    if (!open) {
      setDescription('');
      setPhotos([]);
      setWantsRedo(true);
    }
  }, [open]);

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
        <View style={{ backgroundColor: C.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, paddingBottom: 40 }}>
          <T.h2 icon={Flag}>Report a problem</T.h2>
          <Input placeholder="What went wrong?" multiline value={description} onChangeText={setDescription} style={{ minHeight: 90 }} />
          <PhotoStrip urls={photos} />
          <Btn
            small
            kind="ghost"
            title="Add photo"
            icon={ImagePlus}
            style={{ alignSelf: 'flex-start', marginTop: 8 }}
            onPress={async () => {
              try {
                setPhotos([...photos, ...(await pickPhotos('library'))]);
              } catch (e: any) {
                Alert.alert('Upload failed', e.message);
              }
            }}
          />
          <Row style={{ justifyContent: 'space-between', marginVertical: 12 }}>
            <T.p>Request a free redo visit</T.p>
            <Switch value={wantsRedo} onValueChange={setWantsRedo} />
          </Row>
          <Btn title="Submit" kind="danger" busy={busy} disabled={!description.trim()} onPress={() => onSubmit({ description: description.trim(), photos, wantsRedo })} />
          <Btn title="Cancel" kind="ghost" onPress={onClose} style={{ marginTop: 8 }} />
        </View>
      </View>
    </Modal>
  );
}
