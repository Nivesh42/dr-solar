import { useEffect, useRef, useState } from 'react';
import { Alert, Linking, Pressable, Text, TextInput, View } from 'react-native';
import { useRoute } from '@react-navigation/native';
import { formatDate, formatINR, SLOT_LABEL } from '@shared';
import { api, useLoad, useBusy, Screen, Card, Btn, Input, T, Row, Pill, PhotoStrip, pickAndUpload, sampleUpload, Loading, Divider, C } from '../kit';

const WORKING = ['started', 'in_progress', 'quote_pending'];

export default function JobDetail() {
  const { params } = useRoute<any>();
  const { data: j, reload, refresh, refreshing, setData } = useLoad<any>(`/worker/jobs/${params.id}`, 6000);
  const demoMode = !!useLoad<any>('/catalog').data?.settings?.demo_mode;
  const { busy, run } = useBusy();
  const [otp, setOtp] = useState('');
  const [items, setItems] = useState<{ label: string; amount: string }[]>([]);
  const [editQuote, setEditQuote] = useState(false);
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState('');
  const [uploading, setUploading] = useState<string | null>(null);

  const syncedJobId = useRef<number | null>(null);
  const notesDirty = useRef(false);
  const savingCheck = useRef(false);

  useEffect(() => {
    if (!j) return;
    const isNewJob = syncedJobId.current !== j.id;
    if (isNewJob) {
      syncedJobId.current = j.id;
      notesDirty.current = false;
      setEditQuote(false);
      setOtp('');
      setChecks(j.checklist_results || {});
      setNotes(j.worker_notes || '');
      setItems(
        j.quote_items?.length
          ? j.quote_items.map((i: any) => ({ label: i.label, amount: String(i.amount) }))
          : j.payment_mode === 'amc' || j.is_redo
            ? [{ label: '', amount: '' }]
            : [{ label: `${j.service_name} – ${j.panel_count} panels`, amount: String(j.estimate_min || '') }],
      );
      return;
    }

    if (!savingCheck.current && j.checklist_results) {
      setChecks(j.checklist_results);
    }
    if (!notesDirty.current && j.worker_notes !== undefined) {
      setNotes(j.worker_notes || '');
    }
    if (!editQuote && j.quote_items?.length) {
      setItems(j.quote_items.map((i: any) => ({ label: i.label, amount: String(i.amount) })));
    }
  }, [j?.id, j?.checklist_results, j?.worker_notes, j?.quote_items, editQuote]);

  if (!j) return <Loading />;

  const act = async (fn: () => Promise<any>) => {
    const r = await run(fn);
    if (r) setData(r);
    else reload();
  };
  const working = WORKING.includes(j.status);
  const isAmc = j.payment_mode === 'amc' || j.is_redo;
  const needsQuote = !isAmc && j.quote_status !== 'approved';
  const due = j.amount_due?.total || 0;
  const lastPay = (j.payments || []).filter((p: any) => p.status === 'success').slice(-1)[0];
  const paidText = lastPay
    ? `${lastPay.collected_by ? `You collected` : 'Customer paid online'} ${formatINR(j.paid_amount)}${lastPay.collected_by ? ` by ${lastPay.method.toUpperCase()}` : ''} – don't collect again`
    : '';
  const missing = [
    j.status === 'quote_pending' && 'Wait for the customer to approve the price',
    needsQuote && j.status !== 'quote_pending' && (j.quote_status === 'rejected' ? 'Send a revised price (last one was rejected)' : 'Send the final price for approval'),
    !j.before_photos.length && 'Add at least 1 BEFORE photo',
    !j.after_photos.length && 'Add at least 1 AFTER photo',
  ].filter(Boolean) as string[];

  const addPhotos = async (kind: 'before' | 'after', src: 'camera' | 'library' | 'sample') => {
    setUploading(kind);
    try {
      const urls = src === 'sample' ? await sampleUpload(kind) : await pickAndUpload(src);
      if (urls.length) {
        const cur = kind === 'before' ? j.before_photos : j.after_photos;
        setData(await api.post(`/worker/jobs/${j.id}/photos`, { kind, urls: [...cur, ...urls] }));
      }
    } catch (e: any) {
      Alert.alert('Upload failed', e.message);
    } finally {
      setUploading(null);
    }
  };
  const removePhoto = (kind: 'before' | 'after', u: string) =>
    Alert.alert('Remove photo?', '', [
      { text: 'Cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => act(() => api.post(`/worker/jobs/${j.id}/photos`, { kind, urls: (kind === 'before' ? j.before_photos : j.after_photos).filter((x: string) => x !== u) })) },
    ]);
  const toggleCheck = async (c: string) => {
    const prev = checks;
    const next = { ...checks, [c]: !checks[c] };
    setChecks(next);
    savingCheck.current = true;
    try {
      const updated = await api.patch(`/worker/jobs/${j.id}/checklist`, { results: next });
      setData(updated);
    } catch (e: any) {
      setChecks(prev);
      Alert.alert('Could not save checklist', e?.message || 'Check your connection and try again.');
    } finally {
      savingCheck.current = false;
    }
  };
  const quoteTotal = items.reduce((a, i) => a + (Number(i.amount) || 0), 0);
  const sendQuote = () =>
    act(async () => {
      const r = await api.post(`/worker/jobs/${j.id}/quote`, { items: items.map((i) => ({ label: i.label, amount: Number(i.amount) })) });
      setEditQuote(false);
      return r;
    });

  // plain function (not a component) so the 6-second refresh updates it in place instead of remounting it mid-tap
  const photoBlock = (kind: 'before' | 'after', title: string) => (
    <Card key={kind}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T.h2>{title}</T.h2>
        <T.muted>{(kind === 'before' ? j.before_photos : j.after_photos).length} photo(s)</T.muted>
      </Row>
      <PhotoStrip urls={kind === 'before' ? j.before_photos : j.after_photos} onRemove={working ? (u) => removePhoto(kind, u) : undefined} />
      {working && (
        <Row style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <Btn small title={uploading === kind ? 'Uploading…' : '📸 Take photo'} busy={uploading === kind} onPress={() => addPhotos(kind, 'camera')} />
          <Btn small kind="ghost" title="🖼️ Gallery" disabled={!!uploading} onPress={() => addPhotos(kind, 'library')} />
          {demoMode && <Btn small kind="ghost" title="🧪 Sample photo (demo)" disabled={!!uploading} onPress={() => addPhotos(kind, 'sample')} />}
        </Row>
      )}
    </Card>
  );

  return (
    <Screen refreshing={refreshing} onRefresh={refresh}>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Text style={{ fontWeight: '900', fontSize: 20, flex: 1 }}>{j.service_icon} {j.service_name}</Text>
          <Pill status={j.status} />
        </Row>
        <T.muted>
          {j.code} · {formatDate(j.date)} · {SLOT_LABEL(j.slot)}
          {j.plan_name ? ` · AMC visit ${j.visit_no}` : ''}
          {j.is_redo ? ' · FREE REDO' : ''}
        </T.muted>
      </Card>

      <Card>
        <T.h2>👤 {j.customer_name}</T.h2>
        <T.p>{j.address} – {j.pincode}</T.p>
        <Row style={{ marginTop: 12 }}>
          <Btn small kind="ghost" title="📞 Call" onPress={() => Linking.openURL(`tel:${j.customer_phone}`)} />
          <Btn small kind="ghost" title="🧭 Navigate" onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${j.address} ${j.pincode}`)}`)} />
        </Row>
        <Divider />
        <T.p>☀️ {Number(j.system_kw)} kW · {j.panel_count} panels</T.p>
        <T.muted>{j.panel_brand} panels · {j.inverter_brand} inverter</T.muted>
        <T.muted>{j.roof_type} · {j.roof_height} · water {j.water_available ? 'available ✅' : 'NOT available – carry water ⚠️'}</T.muted>
        {j.customer_notes && <T.p style={{ marginTop: 6 }}>📝 {j.customer_notes}</T.p>}
        {j.site_photos?.length > 0 && <View style={{ marginTop: 8 }}><PhotoStrip urls={j.site_photos} size={70} /></View>}
      </Card>

      {/* ---------- before arrival ---------- */}
      {j.status === 'assigned' && <Btn title="🚐 I'm on my way" kind="brand" busy={busy} style={{ marginBottom: 12 }} onPress={() => act(() => api.post(`/worker/jobs/${j.id}/on-the-way`))} />}
      {['assigned', 'on_the_way'].includes(j.status) && (
        <Card style={{ borderColor: C.navy, borderWidth: 2 }}>
          <T.h2>🔐 Start job</T.h2>
          <T.muted style={{ marginBottom: 10 }}>Ask the customer for the 4-digit OTP shown in their Dr Solar app.</T.muted>
          <TextInput
            value={otp}
            onChangeText={setOtp}
            keyboardType="number-pad"
            maxLength={4}
            placeholder="• • • •"
            style={{ fontSize: 34, letterSpacing: 18, textAlign: 'center', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 14, paddingVertical: 10, marginBottom: 12 }}
          />
          <Btn title="Verify OTP & start" busy={busy} disabled={otp.length !== 4} onPress={() => act(() => api.post(`/worker/jobs/${j.id}/start`, { otp }))} />
        </Card>
      )}

      {/* ---------- working ---------- */}
      {working && photoBlock('before', '📷 Before photos')}

      {working && (needsQuote || editQuote || (isAmc && j.status !== 'quote_pending')) && j.status !== 'quote_pending' && (
        <Card style={needsQuote ? { borderColor: '#EC4899', borderWidth: 2 } : undefined}>
          <T.h2>{isAmc ? '➕ Extra charges (parts etc.)' : '🧾 Final price'}</T.h2>
          {j.quote_status === 'rejected' && <Text style={{ color: C.bad, marginBottom: 8, fontWeight: '700' }}>Customer rejected the last quote. Discuss and revise, or call the office.</Text>}
          {!isAmc && <T.muted style={{ marginBottom: 8 }}>Estimate shown to customer: {formatINR(j.estimate_min)}–{formatINR(j.estimate_max)}</T.muted>}
          {isAmc && !editQuote ? (
            <Btn small kind="ghost" title="Add extra charge" style={{ alignSelf: 'flex-start' }} onPress={() => setEditQuote(true)} />
          ) : (
            <>
              {items.map((it, i) => (
                <Row key={i} style={{ alignItems: 'flex-start' }}>
                  <View style={{ flex: 3 }}>
                    <Input placeholder="Item" value={it.label} onChangeText={(v) => setItems(items.map((x, k) => (k === i ? { ...x, label: v } : x)))} />
                  </View>
                  <View style={{ flex: 1.3 }}>
                    <Input placeholder="₹" keyboardType="number-pad" value={it.amount} onChangeText={(v) => setItems(items.map((x, k) => (k === i ? { ...x, amount: v } : x)))} />
                  </View>
                  <Pressable onPress={() => setItems(items.filter((_, k) => k !== i))} style={{ paddingTop: 14 }}>
                    <Text style={{ fontSize: 18 }}>✕</Text>
                  </Pressable>
                </Row>
              ))}
              <Pressable onPress={() => setItems([...items, { label: '', amount: '' }])}>
                <Text style={{ color: C.blue, fontWeight: '700', marginBottom: 12 }}>+ Add line</Text>
              </Pressable>
              <Row style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                <Text style={{ fontWeight: '800', fontSize: 16 }}>Total</Text>
                <Text style={{ fontWeight: '900', fontSize: 20 }}>{formatINR(quoteTotal)}</Text>
              </Row>
              <Btn title="Send to customer for approval" kind="brand" busy={busy} disabled={quoteTotal <= 0} onPress={sendQuote} />
            </>
          )}
        </Card>
      )}

      {j.status === 'quote_pending' && (
        <Card style={{ backgroundColor: '#FDF2F8', borderColor: '#F9A8D4' }}>
          <T.h2>⏳ Waiting for customer approval</T.h2>
          <T.p>Quote of {formatINR(j.final_amount)} sent. Ask the customer to approve it in their app – this screen updates automatically.</T.p>
          <Btn small kind="ghost" title="Edit quote" style={{ marginTop: 10, alignSelf: 'flex-start' }} onPress={() => setEditQuote(true)} />
          {editQuote && <T.muted style={{ marginTop: 6 }}>Re-sending will replace the pending quote.</T.muted>}
        </Card>
      )}
      {j.status === 'quote_pending' && editQuote && (
        <Card>
          {items.map((it, i) => (
            <Row key={i} style={{ alignItems: 'flex-start' }}>
              <View style={{ flex: 3 }}><Input value={it.label} onChangeText={(v) => setItems(items.map((x, k) => (k === i ? { ...x, label: v } : x)))} /></View>
              <View style={{ flex: 1.3 }}><Input keyboardType="number-pad" value={it.amount} onChangeText={(v) => setItems(items.map((x, k) => (k === i ? { ...x, amount: v } : x)))} /></View>
            </Row>
          ))}
          <Btn title={`Re-send ${formatINR(quoteTotal)}`} busy={busy} onPress={sendQuote} />
        </Card>
      )}
      {j.quote_status === 'approved' && j.quote_items?.length > 0 && working && (
        <Card style={{ backgroundColor: '#F0FDF4', borderColor: '#86EFAC' }}>
          <Text style={{ fontWeight: '800', color: '#166534' }}>✅ Customer approved {formatINR(j.final_amount)}</Text>
        </Card>
      )}

      {working && (j.checklist || []).length > 0 && (
        <Card>
          <T.h2>✅ Checklist</T.h2>
          {j.checklist.map((c: string) => (
            <Pressable key={c} onPress={() => toggleCheck(c)} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 9 }}>
              <View style={{ width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: checks[c] ? C.ok : '#CBD5E1', backgroundColor: checks[c] ? C.ok : '#fff', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                {checks[c] && <Text style={{ color: '#fff', fontWeight: '900' }}>✓</Text>}
              </View>
              <Text style={{ fontSize: 15, flex: 1 }}>{c}</Text>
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

      {working && photoBlock('after', '📷 After photos')}

      {working && (
        <Card style={{ borderColor: missing.length ? C.line : C.ok, borderWidth: missing.length ? 1 : 2 }}>
          <T.h2>📤 Submit work</T.h2>
          {missing.length > 0 ? (
            <>
              <T.muted style={{ marginBottom: 6 }}>Before you can submit:</T.muted>
              {missing.map((m) => (
                <Text key={m} style={{ color: C.bad, fontSize: 15, marginBottom: 4 }}>• {m}</Text>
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
              act(async () => {
                const r = await api.post(`/worker/jobs/${j.id}/submit`, { notes });
                notesDirty.current = false;
                return r;
              })
            }
          />
          <T.muted style={{ marginTop: 8, textAlign: 'center' }}>
            {lastPay ? `💳 ${paidText}` : due > 0 ? `Payment of ${formatINR(due)} is collected after you submit.` : ''}
          </T.muted>
        </Card>
      )}

      {/* ---------- after submission ---------- */}
      {['work_submitted', 'completed', 'issue_raised'].includes(j.status) && (
        <>
          <Card style={{ backgroundColor: '#F0FDF4', borderColor: '#86EFAC' }}>
            <Text style={{ fontWeight: '800', fontSize: 16, color: '#166534' }}>
              {j.status === 'completed' ? '🎉 Job completed' : j.status === 'issue_raised' ? '🚩 Customer raised an issue' : '✅ Work submitted – waiting for customer review'}
            </Text>
            {j.rating && <Text style={{ fontSize: 22, color: C.brand, marginTop: 6 }}>{'★'.repeat(j.rating)}<Text style={{ color: C.line }}>{'★'.repeat(5 - j.rating)}</Text></Text>}
            {j.review && <T.p>“{j.review}”</T.p>}
          </Card>
          <Card>
            <T.h2>📷 Before / After</T.h2>
            <PhotoStrip urls={j.before_photos} />
            <View style={{ height: 8 }} />
            <PhotoStrip urls={j.after_photos} />
          </Card>
        </>
      )}

      {['work_submitted', 'completed', 'issue_raised'].includes(j.status) && (
        <Card>
          <T.h2>💰 Payment</T.h2>
          {due > 0 ? (
            <>
              <Text style={{ fontSize: 28, fontWeight: '900' }}>{formatINR(due)}</Text>
              <T.muted style={{ marginBottom: 12 }}>
                to collect{j.amount_due.subscription ? ` (incl. AMC fee ${formatINR(j.amount_due.subscription)})` : ''} · or the customer can pay in their app
              </T.muted>
              <Row>
                <Btn title="💵 Cash received" kind="ok" style={{ flex: 1 }} busy={busy} onPress={() => Alert.alert('Confirm', `Received ${formatINR(due)} in cash?`, [{ text: 'No' }, { text: 'Yes', onPress: () => act(() => api.post(`/worker/jobs/${j.id}/collect`, { method: 'cash' })) }])} />
                <Btn title="📱 UPI received" style={{ flex: 1 }} busy={busy} onPress={() => Alert.alert('Confirm', `Received ${formatINR(due)} by UPI?`, [{ text: 'No' }, { text: 'Yes', onPress: () => act(() => api.post(`/worker/jobs/${j.id}/collect`, { method: 'upi' })) }])} />
              </Row>
            </>
          ) : (
            <Text style={{ color: C.ok, fontWeight: '700' }}>{lastPay ? `✅ ${paidText}` : isAmc ? '✅ Covered by AMC' : 'Nothing due'}</Text>
          )}
        </Card>
      )}
    </Screen>
  );
}
