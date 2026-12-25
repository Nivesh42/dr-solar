import { useEffect, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloudOff, CloudUpload, TriangleAlert } from 'lucide-react-native';
import { Btn, C, confirmAction, Row, T } from './kit';
import { removeAction, retryAll, useOffline } from './offline';

/** Wraps the app and adds a thin bar at the bottom: only visible when something waits to be sent, was refused, or the server is not answering. */
export default function SyncBar({ children }: { children: ReactNode }) {
  const { items, serverUp, sending } = useOffline();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [late, setLate] = useState(false);
  const refused = items.filter((i) => i.state === 'refused').length;
  const down = serverUp === false;

  // Sending normally takes a moment; only mention it when it takes longer.
  useEffect(() => {
    setLate(false);
    if (!items.length) return;
    const t = setTimeout(() => setLate(true), 1500);
    return () => clearTimeout(t);
  }, [items.length > 0]);
  useEffect(() => {
    if (!items.length) setOpen(false);
  }, [items.length]);

  const visible = refused > 0 || down || (items.length > 0 && late);
  const count = `${items.length} ${items.length === 1 ? 'change' : 'changes'}`;
  const text = refused
    ? `${refused} ${refused === 1 ? 'change needs' : 'changes need'} your attention`
    : items.length
      ? down
        ? `${count} saved on this phone. Will send when connected.`
        : `Sending ${count}…`
      : 'No connection to Dr Solar. Showing saved information.';
  const Icon = refused ? TriangleAlert : items.length ? CloudUpload : CloudOff;
  const fg = refused ? '#FFFFFF' : C.heroText;
  return (
    <>
      {/* the bar takes over the space for the phone's navigation buttons */}
      <SafeAreaInsetsContext.Provider value={visible ? { ...insets, bottom: 0 } : insets}>
        <View style={{ flex: 1 }}>{children}</View>
      </SafeAreaInsetsContext.Provider>
      {visible && <Pressable
        accessibilityRole="button"
        accessibilityLabel={text}
        disabled={!items.length}
        onPress={() => setOpen(true)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10 + insets.bottom, backgroundColor: refused ? '#B91C1C' : C.heroBg }}
      >
        <Icon size={16} color={fg} strokeWidth={2} />
        <Text style={{ color: fg, fontSize: 13, fontWeight: '500', flex: 1 }}>{text}</Text>
        {items.length > 0 && <Text style={{ color: fg, fontSize: 13, fontWeight: '600' }}>View</Text>}
      </Pressable>}
      <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
          <View style={{ backgroundColor: C.card, borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, paddingBottom: 24 + insets.bottom, maxHeight: '80%' }}>
            <T.h2>Saved on this phone</T.h2>
            <T.muted style={{ marginBottom: 12 }}>These are sent in order while the app is open. Keep the app open until this list is empty.</T.muted>
            <ScrollView>
              {items.map((i) => (
                <View key={i.id} style={{ paddingVertical: 10, borderTopWidth: 1, borderColor: C.line }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <View style={{ flex: 1 }}>
                      <T.p style={{ fontWeight: '600' }}>{i.label}</T.p>
                      {i.state === 'refused' ? <Text style={{ color: C.bad, marginTop: 2 }}>{i.error}</Text> : <T.muted>Waiting to send</T.muted>}
                    </View>
                    <Btn small kind="danger" title="Remove" onPress={() => confirmAction('Remove this change?', `"${i.label}" will not be sent.`, 'Remove', () => removeAction(i.id), true)} />
                  </Row>
                </View>
              ))}
            </ScrollView>
            <Btn title={sending ? 'Sending…' : 'Try now'} busy={sending} style={{ marginTop: 14 }} onPress={retryAll} />
            <Btn title="Close" kind="ghost" style={{ marginTop: 8 }} onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}
