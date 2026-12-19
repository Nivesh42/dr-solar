import { useEffect, useState } from 'react';
import { Alert, Linking, Modal, Pressable, Switch, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { formatINR, formatDate, SLOT_LABEL, STATUS_LABELS, type BookingStatus } from '@shared';
import { AfterServiceOffer } from '../PartnerConsent';
import { api, useLoad, useBusy, Screen, Card, Btn, Input, T, Row, Pill, StageTracker, PhotoStrip, pickAndUpload, Loading, Divider, C } from '../kit';

export default function BookingDetail() {
  const nav = useNavigation<any>();
  const { params } = useRoute<any>();
  const { data: b, reload, refresh, refreshing } = useLoad<any>(`/bookings/${params.id}`, 5000);
  const cat = useLoad<any>('/catalog');
  const autoCompleteHours = cat.data?.settings?.auto_complete_hours ?? 48;
  const { busy, run } = useBusy();
  const [rating, setRating] = useState(0);
  const [review, setReview] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [autoPayHandled, setAutoPayHandled] = useState(false);
  useEffect(() => {
    if (params.autoPay && !autoPayHandled && b && (b.amount_due?.total || 0) > 0) {
      setAutoPayHandled(true);
      setPayOpen(true);
    }
  }, [params.autoPay, autoPayHandled, b]);
  if (!b) return <Loading />;

  const act = async (fn: () => Promise<any>) => {
    await run(fn);
    reload();
  };
  const due = b.amount_due?.total || 0;
  const canReschedule = ['booked', 'assigned', 'unscheduled'].includes(b.status);
  const showOtp = ['booked', 'assigned', 'on_the_way'].includes(b.status);

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {params.justBooked && b.status === 'booked' && (
        <Card style={{ backgroundColor: '#DCFCE7', borderColor: '#86EFAC' }}>
          <Text style={{ fontWeight: '800', fontSize: 16, color: '#166534' }}>🎉 Booking confirmed!</Text>
          <Text style={{ color: '#166534', marginTop: 4 }}>We'll assign a technician and notify you.</Text>
        </Card>
      )}

      <Card>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 20, fontWeight: '800' }}>{b.service_icon} {b.service_name}</Text>
            <T.muted>{b.code}{b.plan_name ? ` · ${b.plan_name} · visit ${b.visit_no}` : ''}{b.is_redo ? ' · Free redo' : ''}</T.muted>
          </View>
          <Pill status={b.status} />
        </Row>
        <Divider />
        <T.p>📅 {b.date ? `${formatDate(b.date)} · ${SLOT_LABEL(b.slot)}` : `Due around ${formatDate(b.due_date)} – pick a date`}</T.p>
        <T.muted style={{ marginTop: 4 }}>🏠 {b.site_label} · {b.address}</T.muted>
        {canReschedule && (
          <Row style={{ marginTop: 12 }}>
            <Btn small kind={b.status === 'unscheduled' ? 'brand' : 'ghost'} title={b.status === 'unscheduled' ? 'Pick date & time' : 'Reschedule'} onPress={() => nav.navigate('ScheduleVisit', { id: b.id })} />
            {b.status !== 'unscheduled' && (
              <Btn small kind="danger" title="Cancel" onPress={() => Alert.alert('Cancel booking?', 'Are you sure?', [{ text: 'No' }, { text: 'Yes, cancel', style: 'destructive', onPress: () => act(() => api.post(`/bookings/${b.id}/cancel`)) }])} />
            )}
          </Row>
        )}
      </Card>

      {showOtp && b.status !== 'booked' && (
        <Card style={{ backgroundColor: C.navy, borderColor: C.navy }}>
          <Text style={{ color: '#CBD5E1', fontWeight: '600' }}>Share this OTP with the technician when they arrive</Text>
          <Text style={{ color: '#FCD34D', fontSize: 40, fontWeight: '900', letterSpacing: 12, marginTop: 6 }}>{b.start_otp}</Text>
          <Text style={{ color: '#94A3B8', fontSize: 12 }}>Work can only start after the OTP is verified.</Text>
        </Card>
      )}

      {b.worker_name && (
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row>
              <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: '#FEF3C7', alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 22 }}>👷</Text>
              </View>
              <View>
                <Text style={{ fontWeight: '800', fontSize: 16 }}>{b.worker_name}</Text>
                <T.muted>Your Dr Solar technician</T.muted>
              </View>
            </Row>
            <Btn small kind="ghost" title="📞 Call" onPress={() => Linking.openURL(`tel:${b.worker_phone}`)} />
          </Row>
        </Card>
      )}

      {b.status === 'quote_pending' && (
        <Card style={{ borderColor: '#EC4899', borderWidth: 2 }}>
          <T.h2>🧾 Approve the final price</T.h2>
          <T.muted style={{ marginBottom: 8 }}>{b.worker_name} has checked your system and proposed:</T.muted>
          {b.quote_items.map((i: any, k: number) => (
            <Row key={k} style={{ justifyContent: 'space-between', marginBottom: 4 }}>
              <T.p style={{ flex: 1 }}>{i.label}</T.p>
              <T.p>{formatINR(i.amount)}</T.p>
            </Row>
          ))}
          <Divider />
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '800', fontSize: 16 }}>Total</Text>
            <Text style={{ fontWeight: '800', fontSize: 18 }}>{formatINR(b.final_amount)}</Text>
          </Row>
          {b.payment_mode !== 'amc' && <T.muted style={{ marginTop: 4 }}>Estimate was {formatINR(b.estimate_min)}–{formatINR(b.estimate_max)}</T.muted>}
          <Row style={{ marginTop: 12 }}>
            <Btn title="Reject" kind="danger" style={{ flex: 1 }} busy={busy} onPress={() => act(() => api.post(`/bookings/${b.id}/quote/reject`))} />
            <Btn title="Approve" kind="ok" style={{ flex: 2 }} busy={busy} onPress={() => act(() => api.post(`/bookings/${b.id}/quote/approve`))} />
          </Row>
        </Card>
      )}

      {b.status !== 'cancelled' && b.stages?.length > 0 && (
        <Card>
          <T.h2>Progress</T.h2>
          <StageTracker stages={b.stages} status={b.status === 'issue_raised' ? 'work_submitted' : b.status} />
          {b.status === 'issue_raised' && <Text style={{ color: C.bad, marginTop: 8, fontWeight: '700' }}>🚩 You raised an issue – our team will contact you.</Text>}
        </Card>
      )}

      {b.status === 'work_submitted' && (
        <Card style={{ borderColor: C.brand, borderWidth: 2 }}>
          <T.h2>⭐ How did we do?</T.h2>
          <T.muted>Check the before/after photos below, rate the job and mark it complete. It will auto-complete in {autoCompleteHours} hours if there's no response.</T.muted>
          <Stars value={rating} onChange={setRating} />
          <Input placeholder="Write a review (optional)" value={review} onChangeText={setReview} />
          <Btn title="✅ Mark as complete" kind="ok" busy={busy} disabled={!rating} onPress={() => act(() => api.post(`/bookings/${b.id}/complete`, { rating, review }))} />
          <Btn title="🚩 Something's not right" kind="danger" style={{ marginTop: 8 }} onPress={() => setIssueOpen(true)} />
        </Card>
      )}
      {b.status === 'completed' && !b.rating && (
        <Card>
          <T.h2>⭐ Rate this service</T.h2>
          <Stars value={rating} onChange={setRating} />
          <Input placeholder="Write a review (optional)" value={review} onChangeText={setReview} />
          <Btn title="Submit rating" busy={busy} disabled={!rating} onPress={() => act(() => api.post(`/bookings/${b.id}/complete`, { rating, review }))} />
        </Card>
      )}
      {b.rating && (
        <Card>
          <T.h2>Your rating</T.h2>
          <Text style={{ fontSize: 26, color: C.brand }}>{'★'.repeat(b.rating)}<Text style={{ color: C.line }}>{'★'.repeat(5 - b.rating)}</Text></Text>
          {b.review && <T.p style={{ marginTop: 4 }}>“{b.review}”</T.p>}
          {b.status === 'completed' && !b.issues?.length && <Btn small kind="ghost" title="Report a problem" style={{ marginTop: 10, alignSelf: 'flex-start' }} onPress={() => setIssueOpen(true)} />}
        </Card>
      )}
      {/* Asked once, after a happy visit (rated, no complaint) */}
      {b.status === 'completed' && !!b.rating && !b.issues?.length && <AfterServiceOffer partner={cat.data?.partner} />}

      {(b.before_photos.length > 0 || b.after_photos.length > 0) && (
        <Card>
          <T.h2>📷 Before</T.h2>
          <PhotoStrip urls={b.before_photos} size={110} />
          <T.h2 style={{ marginTop: 14 }}>📷 After</T.h2>
          <PhotoStrip urls={b.after_photos} size={110} />
          {Object.keys(b.checklist_results || {}).length > 0 && (
            <>
              <Divider />
              <T.h2>✅ Work checklist</T.h2>
              {(b.checklist || []).map((c: string) => (
                <T.p key={c}>{b.checklist_results[c] ? '✅' : '⬜️'} {c}</T.p>
              ))}
            </>
          )}
          {b.worker_notes && <T.muted style={{ marginTop: 8 }}>📝 {b.worker_notes}</T.muted>}
        </Card>
      )}

      <Card>
        <T.h2>💰 Payment</T.h2>
        {b.payment_mode === 'amc' ? (
          <T.p>Covered by your AMC plan{b.quote_items.length ? ' (extras below)' : ''}</T.p>
        ) : b.quote_status === 'approved' ? (
          <T.p>Final price: <Text style={{ fontWeight: '800' }}>{formatINR(b.final_amount)}</Text></T.p>
        ) : (
          <T.p>Estimate: {formatINR(b.estimate_min)} – {formatINR(b.estimate_max)} (final price confirmed on site)</T.p>
        )}
        {b.paid_amount > 0 && <T.p style={{ color: C.ok, marginTop: 4 }}>✅ Paid {formatINR(b.paid_amount)}</T.p>}
        {due > 0 && (
          <>
            <T.muted style={{ marginTop: 6 }}>
              Due now: {formatINR(due)}{b.amount_due.subscription ? ` (incl. AMC fee ${formatINR(b.amount_due.subscription)})` : ''}
            </T.muted>
            <Btn title={`Pay ${formatINR(due)} online`} style={{ marginTop: 10 }} onPress={() => setPayOpen(true)} />
            <T.muted style={{ marginTop: 6, textAlign: 'center' }}>or pay cash / UPI to the technician</T.muted>
          </>
        )}
      </Card>

      <Card>
        <T.h2>🕒 History</T.h2>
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
      <IssueSheet open={issueOpen} onClose={() => setIssueOpen(false)} onSubmit={async (body) => { await act(() => api.post(`/bookings/${b.id}/issue`, body)); setIssueOpen(false); }} busy={busy} />
    </Screen>
  );
}

export function Stars({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <Row style={{ justifyContent: 'center', marginVertical: 14 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Pressable key={n} onPress={() => onChange(n)} hitSlop={6}>
          <Text style={{ fontSize: 40, color: n <= value ? C.brand : '#E2E8F0' }}>★</Text>
        </Pressable>
      ))}
    </Row>
  );
}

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
        <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 40 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Text style={{ fontWeight: '800', fontSize: 18 }}>Dr Solar</Text>
            <Text style={{ fontSize: 11, color: C.muted }}>Secured by Razorpay</Text>
          </Row>
          <Text style={{ fontSize: 30, fontWeight: '900', marginVertical: 12 }}>{formatINR(amount)}</Text>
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
                  style={{ flexDirection: 'row', alignItems: 'center', padding: 14, borderWidth: 1, borderColor: method === m ? C.blue : C.line, borderRadius: 12, marginBottom: 8 }}
                >
                  <Text style={{ fontSize: 18, marginRight: 10 }}>{{ UPI: '📱', Card: '💳', Netbanking: '🏦', Wallet: '👛' }[m]}</Text>
                  <Text style={{ fontWeight: '700', flex: 1 }}>{m}</Text>
                  <Text>{method === m ? '🔵' : '⚪️'}</Text>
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
        <View style={{ backgroundColor: '#fff', borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 20, paddingBottom: 40 }}>
          <T.h2>🚩 Report a problem</T.h2>
          <Input placeholder="What went wrong?" multiline value={description} onChangeText={setDescription} style={{ minHeight: 90 }} />
          <PhotoStrip urls={photos} />
          <Btn
            small
            kind="ghost"
            title="📷 Add photo"
            style={{ alignSelf: 'flex-start', marginTop: 8 }}
            onPress={async () => {
              try {
                setPhotos([...photos, ...(await pickAndUpload('library'))]);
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
