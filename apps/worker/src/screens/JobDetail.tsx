import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, Text, TextInput, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { formatDate, formatINR, isOverdue, SLOT_LABEL } from '@shared';
import { currentPosition } from '../location';
import { isLocal, removeLocalPhoto, sendAction, useOffline, withPending, type Action } from '../offline';
import { confirmAction, useAuth, useLoad, useBusy, Screen, Card, Btn, Input, T, Row, Pill, PhotoStrip, pickPhotos, sampleUpload, LoadState, Divider, C, ServiceIcon, IconText, Notice, Stars, TickBox } from '../kit';
import { Banknote, Camera, CircleAlert, CircleCheck, Droplet, FileText, Flag, FlaskConical, Hourglass, Image as ImageIcon, KeyRound, ListChecks, LocateFixed, MessageSquarePlus, Navigation, PartyPopper, Phone, Send, Smartphone, Sun, Truck, UserRound, Wallet } from 'lucide-react-native';

const WORKING = ['started', 'in_progress', 'quote_pending'];

export default function JobDetail() {
  const { params } = useRoute<any>();
  const path = `/worker/jobs/${params.id}`;
  const group = `job:${params.id}`;
  const { user } = useAuth();
  const { data: saved, error, reload, refresh, refreshing } = useLoad<any>(path, 6000);
  const { items } = useOffline();
  const j = withPending(saved, group);
  const refused = items.find((i) => i.group === group && i.state === 'refused');
  const demoMode = !!useLoad<any>('/catalog').data?.settings?.demo_mode;
  const { busy, run } = useBusy();
  const [otp, setOtp] = useState('');
  const [extraNote, setExtraNote] = useState('');
  const [extraOpen, setExtraOpen] = useState(false);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState('');
  const [uploading, setUploading] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  const syncedJobId = useRef<number | null>(null);
  const notesDirty = useRef(false);

  useEffect(() => {
    if (!j) return;
    const isNewJob = syncedJobId.current !== j.id;
    if (isNewJob) {
      syncedJobId.current = j.id;
      notesDirty.current = false;
      setExtraOpen(false);
      setExtraNote('');
      setOtp('');
      setChecks(j.checklist_results || {});
      setNotes(j.worker_notes || '');
      return;
    }

    if (j.checklist_results) {
      setChecks(j.checklist_results);
    }
    if (!notesDirty.current && j.worker_notes !== undefined) {
      setNotes(j.worker_notes || '');
    }
  }, [j?.id, j?.checklist_results, j?.worker_notes]);

  if (!j) return <Screen><LoadState q={{ data: saved, error, reload }} /></Screen>;

  // Every step is saved on the phone first and sent when the server answers (see offline.ts).
  const step = (a: Omit<Action, 'path' | 'group' | 'returns' | 'method'> & { to: string; method?: Action['method'] }) => {
    const { to, ...rest } = a;
    return sendAction({ method: 'POST', ...rest, label: `${a.label} · ${j.code}`, path: `${path}/${to}`, group, returns: path });
  };
  const doStep = (a: Parameters<typeof step>[0]) => run(() => step(a));
  const working = WORKING.includes(j.status);
  const isAmc = j.payment_mode === 'amc' || j.is_redo;
  const priceApproved = isAmc || j.quote_status === 'approved';
  const due = j.amount_due?.total || 0;
  const lastPay = (j.payments || []).filter((p: any) => p.status === 'success').slice(-1)[0];
  const paidText = lastPay
    ? `${lastPay.collected_by ? `You collected` : 'Customer paid online'} ${formatINR(j.paid_amount)}${lastPay.collected_by ? ` by ${lastPay.method.toUpperCase()}` : ''} – don't collect again`
    : '';
  const missing = [
    !j.before_photos.length && 'Add at least 1 BEFORE photo',
    !j.after_photos.length && 'Add at least 1 AFTER photo',
  ].filter(Boolean) as string[];

  const addPhotos = async (kind: 'before' | 'after', src: 'camera' | 'library' | 'sample') => {
    setUploading(kind);
    try {
      const field = `${kind}_photos`;
      const add = { to: 'photos', label: `${kind === 'before' ? 'Before' : 'After'} photo` };
      if (src === 'sample') {
        const urls = await sampleUpload(kind);
        await step({ ...add, kind: `photo:${Date.now()}`, body: { kind, add: urls }, patch: { append: { [field]: urls } } });
      } else {
        // One step per photo, so a weak connection never has to repeat the ones already sent.
        const uris = await pickPhotos(src);
        const sent = uris.map((uri) => step({ ...add, kind: `photo:${uri}`, body: { kind, add: [] }, files: [uri], filesTo: 'add', patch: { append: { [field]: [uri] } } }));
        await Promise.all(sent);
      }
    } catch (e: any) {
      Alert.alert('Upload failed', e.message);
    } finally {
      setUploading(null);
    }
  };
  const removePhoto = (kind: 'before' | 'after', u: string) =>
    confirmAction('Remove photo?', '', 'Remove', () => {
      if (isLocal(u)) {
        if (!removeLocalPhoto(u)) Alert.alert('Photo is being sent', 'Try again in a moment.');
        return;
      }
      void doStep({ to: 'photos', label: 'Remove photo', kind: `photo-remove:${u}`, body: { kind, remove: [u] }, patch: { remove: { [`${kind}_photos`]: [u] } } });
    }, true);
  const toggleCheck = async (c: string) => {
    const next = { ...checks, [c]: !checks[c] };
    setChecks(next);
    try {
      await step({ to: 'checklist', method: 'PATCH', label: 'Checklist', kind: 'checklist', latestOnly: true, body: { results: next }, patch: { set: { checklist_results: next } } });
    } catch (e: any) {
      setChecks(saved?.checklist_results || {});
      Alert.alert('Could not save checklist', e?.message || 'Please try again.');
    }
  };
  const hasPin = j.lat != null && j.lng != null;
  const mapsUrl = hasPin
    ? `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${j.lat},${j.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${j.address} ${j.pincode}`)}`;
  const savePin = () =>
    confirmAction('Save location?', 'Stand next to the solar panels. Your current position becomes the exact location for this customer.', 'Save', async () => {
      setLocating(true);
      try {
        const p = await currentPosition();
        await step({ to: 'location', label: 'Exact location', kind: 'location', latestOnly: true, body: p, patch: { set: { lat: p.lat, lng: p.lng, location_source: 'technician' } } });
      } catch (e: any) {
        Alert.alert('Location not saved', e.message);
      } finally {
        setLocating(false);
      }
    });
  const sendExtra = () =>
    run(async () => {
      const r = await sendAction({ method: 'POST', path: `${path}/request-extra`, group, kind: `extra:${Date.now()}`, label: `Extra work request · ${j.code}`, body: { note: extraNote.trim() } });
      setExtraNote('');
      setExtraOpen(false);
      Alert.alert(r ? 'Sent to office' : 'Saved on this phone', r ? 'The office will add it to the booking and ask the customer to approve.' : 'It will be sent to the office when connected.');
    });
  const collect = (method: 'cash' | 'upi') =>
    confirmAction('Confirm', `Received ${formatINR(due)} ${method === 'cash' ? 'in cash' : 'by UPI'}?`, 'Yes', () =>
      void doStep({
        to: 'collect',
        label: `${formatINR(due)} received (${method})`,
        kind: 'collect',
        body: { method, amount: due },
        patch: {
          set: { amount_due: { booking: 0, subscription: 0, total: 0 }, paid_amount: (j.paid_amount || 0) + due },
          append: { payments: [{ status: 'success', method, amount: due, collected_by: user?.id || -1 }] },
        },
      }),
    );


  // plain function (not a component) so the 6-second refresh updates it in place instead of remounting it mid-tap
  const photoBlock = (kind: 'before' | 'after', title: string) => (
    <Card key={kind}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T.h2 icon={Camera} style={{ marginBottom: 0, flex: 1 }}>{title}</T.h2>
        <T.muted style={{ marginLeft: 8 }}>{(kind === 'before' ? j.before_photos : j.after_photos).length} {(kind === 'before' ? j.before_photos : j.after_photos).length === 1 ? 'photo' : 'photos'}</T.muted>
      </Row>
      <PhotoStrip urls={kind === 'before' ? j.before_photos : j.after_photos} onRemove={working ? (u) => removePhoto(kind, u) : undefined} />
      {working && (
        <Row style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <Btn small icon={Camera} title={uploading === kind ? 'Uploading…' : 'Take photo'} busy={uploading === kind} onPress={() => addPhotos(kind, 'camera')} />
          <Btn small kind="ghost" icon={ImageIcon} title="Gallery" disabled={!!uploading} onPress={() => addPhotos(kind, 'library')} />
          {demoMode && <Btn small kind="ghost" icon={FlaskConical} title="Sample photo (demo)" disabled={!!uploading} onPress={() => addPhotos(kind, 'sample')} />}
        </Row>
      )}
    </Card>
  );


  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      {refused && (
        <Notice icon={CircleAlert} tone="bad" title={`Not accepted: ${refused.label.split(' · ')[0]}`}>
          {`${refused.error} Do this step again; anything you saved after it stays on this phone and is sent next.`}
        </Notice>
      )}
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Row style={{ flex: 1 }}>
            <ServiceIcon code={j.service_code} size={20} />
            <Text style={{ fontWeight: '600', fontSize: 19, color: C.ink, flexShrink: 1, letterSpacing: -0.2 }}>{j.service_name}</Text>
          </Row>
          <Pill status={j.status} />
        </Row>
        <T.muted style={{ marginTop: 6 }}>
          {j.code} · {formatDate(j.date)} · {SLOT_LABEL(j.slot)}
          {j.plan_name ? ` · AMC visit ${j.visit_no}` : ''}
          {j.is_redo ? ' · FREE REDO' : ''}
        </T.muted>
      </Card>

      <Card>
        <T.h2 icon={UserRound}>{j.customer_name}</T.h2>
        <T.p>{j.address} – {j.pincode}</T.p>
        <Row style={{ marginTop: 8, gap: 6 }}>
          {hasPin ? <CircleCheck size={15} color={C.ok} strokeWidth={2} /> : <CircleAlert size={15} color={C.bad} strokeWidth={2} />}
          <Text style={{ flex: 1, color: hasPin ? C.text2 : C.bad, fontWeight: hasPin ? '400' : '600' }}>
            {hasPin
              ? `Exact location ${j.location_source === 'technician' ? 'saved by a technician on site' : 'pinned by the customer'}`
              : 'No exact pin. Navigate searches the written address and may be wrong: call the customer to confirm.'}
          </Text>
        </Row>
        <Row style={{ marginTop: 12, flexWrap: 'wrap' }}>
          <Btn small kind="ghost" icon={Phone} title="Call" onPress={() => Linking.openURL(`tel:${j.customer_phone}`)} />
          <Btn small kind={hasPin ? 'primary' : 'ghost'} icon={Navigation} title={hasPin ? 'Navigate' : 'Search address'} onPress={() => Linking.openURL(mapsUrl)} />
          {(working || j.status === 'work_submitted') && (
            <Btn small kind="ghost" icon={LocateFixed} busy={locating} title={hasPin ? 'Correct the pin' : 'Save this spot as the pin'} onPress={savePin} />
          )}
        </Row>
        <Divider />
        <IconText icon={Sun}>{Number(j.system_kw)} kW · {j.panel_count} panels</IconText>
        <T.muted style={{ marginTop: 4 }}>{j.panel_brand} panels · {j.inverter_brand} inverter</T.muted>
        <T.muted>{j.roof_type} · {j.roof_height}</T.muted>
        <Row style={{ marginTop: 6, gap: 6 }}>
          {j.water_available ? <Droplet size={15} color={C.text2} strokeWidth={1.75} /> : <CircleAlert size={15} color={C.bad} strokeWidth={2} />}
          <Text style={{ color: j.water_available ? C.text2 : C.bad, fontWeight: j.water_available ? '400' : '600' }}>
            {j.water_available ? 'Water available on site' : 'No water on site – carry water'}
          </Text>
        </Row>
        {j.customer_notes && <IconText icon={FileText} style={{ marginTop: 6 }}>{j.customer_notes}</IconText>}
        {j.site_photos?.length > 0 && <View style={{ marginTop: 8 }}><PhotoStrip urls={j.site_photos} size={70} /></View>}
      </Card>

      {isOverdue(j) && (
        <Notice icon={CircleAlert} tone="bad" title="This slot is over">Call the customer and the office before you go. The office may need to reschedule.</Notice>
      )}
      {/* ---------- before arrival ---------- */}
      {j.status === 'assigned' && <Btn title="I'm on my way" icon={Truck} kind="brand" busy={busy} style={{ marginBottom: 12 }} onPress={() => doStep({ to: 'on-the-way', label: 'On my way', kind: 'on-the-way', patch: { set: { status: 'on_the_way' } } })} />}
      {['assigned', 'on_the_way'].includes(j.status) && (
        <Card style={{ borderColor: C.ink, borderWidth: 1.5 }}>
          <T.h2 icon={KeyRound}>Start job</T.h2>
          <T.muted style={{ marginBottom: 10 }}>Ask the customer for the 4-digit code shown in their Dr Solar app.</T.muted>
          <TextInput
            value={otp}
            onChangeText={setOtp}
            keyboardType="number-pad"
            maxLength={4}
            placeholder="• • • •"
            placeholderTextColor={C.faint}
            style={{ fontSize: 32, letterSpacing: 18, textAlign: 'center', borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingVertical: 10, marginBottom: 12, color: C.ink, fontWeight: '600' }}
          />
          <Btn title="Verify code & start" busy={busy} disabled={otp.length !== 4} onPress={() => doStep({ to: 'start', label: 'Start job', kind: 'start', body: { otp }, patch: { set: { status: isAmc ? 'in_progress' : 'started' } } })} />
        </Card>
      )}

      {/* ---------- working ---------- */}
      {working && photoBlock('before', 'Before photos')}

      {working && (
        <Card>
          <T.h2 icon={MessageSquarePlus}>Extra work needed?</T.h2>
          <T.muted style={{ marginBottom: 10 }}>
            Prices are set by the office. If the site needs more than this booking (for example an inspection or a repair), tell the office and they will add it for the customer to approve.
          </T.muted>
          {extraOpen ? (
            <>
              <Input placeholder="e.g. Inverter fan noisy – needs inspection" value={extraNote} onChangeText={setExtraNote} multiline style={{ minHeight: 70 }} />
              <Row>
                <Btn small title="Send to office" icon={Send} busy={busy} disabled={extraNote.trim().length < 3} onPress={sendExtra} />
                <Btn small kind="ghost" title="Cancel" onPress={() => setExtraOpen(false)} />
              </Row>
            </>
          ) : (
            <Btn small kind="ghost" icon={MessageSquarePlus} title="Ask office to add a service" style={{ alignSelf: 'flex-start' }} onPress={() => setExtraOpen(true)} />
          )}
        </Card>
      )}
      {j.quote_status === 'pending' && !['completed', 'cancelled'].includes(j.status) && (
        <Notice icon={Hourglass} title={`Office set ${isAmc ? 'extra charges' : 'the final price'}: ${formatINR(j.final_amount)}`}>Waiting for the customer to approve it in their app.</Notice>
      )}
      {j.quote_status === 'approved' && j.quote_items?.length > 0 && working && (
        <Notice icon={CircleCheck} tone="ok" title={`Customer approved ${formatINR(j.final_amount)}`} />
      )}

      {working && (j.checklist || []).length > 0 && (
        <Card>
          <T.h2 icon={ListChecks}>Checklist</T.h2>
          {j.checklist.map((c: string) => (
            <Pressable key={c} onPress={() => toggleCheck(c)} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 9 }}>
              <View style={{ marginRight: 12 }}>
                <TickBox on={!!checks[c]} size={24} />
              </View>
              <Text style={{ fontSize: 15, flex: 1, color: C.ink }}>{c}</Text>
            </Pressable>
          ))}
          <Input
            label="Notes / readings"
            value={notes}
            onChangeText={(v) => {
              notesDirty.current = true;
              setNotes(v);
            }}
            placeholder="e.g. generation 18.4 kWh, inverter OK"
            multiline
          />
        </Card>
      )}

      {working && photoBlock('after', 'After photos')}

      {working && (
        <Card style={{ borderColor: missing.length ? C.line : C.ink, borderWidth: missing.length ? 1 : 1.5 }}>
          <T.h2 icon={Send}>Submit work</T.h2>
          {missing.length > 0 ? (
            <>
              <T.muted style={{ marginBottom: 6 }}>Before you can submit:</T.muted>
              {missing.map((m) => (
                <Row key={m} style={{ marginBottom: 4, gap: 6 }}>
                  <CircleAlert size={14} color={C.bad} strokeWidth={2} />
                  <Text style={{ color: C.bad, fontSize: 14.5, flex: 1 }}>{m}</Text>
                </Row>
              ))}
            </>
          ) : (
            <T.muted style={{ marginBottom: 6 }}>All set. The customer will get your photos & checklist to review and rate.</T.muted>
          )}
          <Btn
            title="Submit work"
            kind="ok"
            busy={busy}
            disabled={missing.length > 0}
            style={{ marginTop: 8 }}
            onPress={() =>
              run(async () => {
                await step({ to: 'submit', label: 'Submit work', kind: 'submit', body: { notes }, patch: { set: { status: 'work_submitted', worker_notes: notes } } });
                notesDirty.current = false;
              })
            }
          />
          <T.muted style={{ marginTop: 8, textAlign: 'center' }}>
            {lastPay ? paidText : due > 0 ? `Payment of ${formatINR(due)} is collected after you submit.` : priceApproved ? '' : 'The office sets the final price after your photos.'}
          </T.muted>
        </Card>
      )}

      {/* ---------- after submission ---------- */}
      {['work_submitted', 'completed', 'issue_raised'].includes(j.status) && (
        <>
          <Notice
            icon={j.status === 'completed' ? PartyPopper : j.status === 'issue_raised' ? Flag : CircleCheck}
            tone={j.status === 'issue_raised' ? 'bad' : 'ok'}
            title={j.status === 'completed' ? 'Job completed' : j.status === 'issue_raised' ? 'Customer raised an issue' : 'Work submitted – waiting for customer review'}
          >
            {j.rating ? <View style={{ marginTop: 8 }}><Stars value={j.rating} size={18} /></View> : null}
            {j.review ? <T.p style={{ marginTop: 6 }}>“{j.review}”</T.p> : null}
          </Notice>
          <Card>
            <T.h2 icon={Camera}>Before / After</T.h2>
            <PhotoStrip urls={j.before_photos} />
            <View style={{ height: 8 }} />
            <PhotoStrip urls={j.after_photos} />
          </Card>
        </>
      )}

      {['work_submitted', 'completed', 'issue_raised'].includes(j.status) && (
        <Card>
          <T.h2 icon={Wallet}>Payment</T.h2>
          {due > 0 ? (
            <>
              <Text style={{ fontSize: 28, fontWeight: '700', color: C.ink, letterSpacing: -0.5 }}>{formatINR(due)}</Text>
              <T.muted style={{ marginBottom: 12 }}>
                to collect{j.amount_due.subscription ? ` (incl. AMC fee ${formatINR(j.amount_due.subscription)})` : ''} · or the customer can pay in their app
              </T.muted>
              <Row>
                <Btn title="Cash received" icon={Banknote} kind="ok" style={{ flex: 1 }} busy={busy} onPress={() => collect('cash')} />
                <Btn title="UPI received" icon={Smartphone} kind="ghost" style={{ flex: 1 }} busy={busy} onPress={() => collect('upi')} />
              </Row>
            </>
          ) : (
            <Row style={{ gap: 6 }}>
              {(lastPay || isAmc || priceApproved) && <CircleCheck size={16} color={C.ok} strokeWidth={2} />}
              <Text style={{ color: lastPay || isAmc || priceApproved ? C.ok : C.muted, fontWeight: '600', flex: 1 }}>{lastPay ? paidText : isAmc ? 'Covered by AMC' : priceApproved ? 'Nothing due' : 'Waiting for the office to set the final price'}</Text>
            </Row>
          )}
        </Card>
      )}
    </Screen>
  );
}
