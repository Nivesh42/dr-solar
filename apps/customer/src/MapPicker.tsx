import { useCallback, useEffect, useState } from 'react';
import { Linking, Modal, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ExternalLink, LocateFixed } from 'lucide-react-native';
import { apiHost, Btn, C, T } from './kit';
import { currentPosition } from './location';
import MapFrame from './MapFrame';

export type Pin = { lat: number; lng: number };
export const googleMapsUrl = (p: Pin) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;

/** Full-screen map: the phone's location places the pin, the customer drags the map to fine-tune, then confirms. */
export default function MapPicker({ open, initial, onClose, onPick }: { open: boolean; initial: Pin | null; onClose: () => void; onPick: (p: Pin) => void }) {
  const [origin, setOrigin] = useState<Pin | null>(initial); // where the map page opens
  const [pin, setPin] = useState<Pin | null>(initial); // where the pin is now
  const [placed, setPlaced] = useState(!!initial); // false while the map still shows the default city view
  const [note, setNote] = useState('');
  const [locating, setLocating] = useState(false);

  const locate = useCallback(async () => {
    setLocating(true);
    setNote('Finding your location…');
    try {
      const p = await currentPosition();
      setOrigin({ lat: p.lat, lng: p.lng });
      setPin({ lat: p.lat, lng: p.lng });
      setPlaced(true);
      setNote(p.accuracy && p.accuracy > 30 ? `GPS is accurate to about ${p.accuracy} m. Move the map so the pin is on your roof.` : 'Check the pin is on your roof. Move the map to adjust it.');
    } catch (e: any) {
      setNote(e.message);
    } finally {
      setLocating(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setOrigin(initial);
    setPin(initial);
    setPlaced(!!initial);
    setNote(initial ? 'Move the map to adjust the pin.' : '');
    if (!initial) locate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const uri = `${apiHost()}/map-picker${origin ? `?lat=${origin.lat}&lng=${origin.lng}` : ''}`;
  const onMessage = useCallback(
    (raw: string) => {
      try {
        const m = JSON.parse(raw);
        if (m?.type !== 'pin') return;
        setPin((prev) => {
          // The first message after opening the default city view is not a choice; any move after it is.
          if (prev && (prev.lat !== m.lat || prev.lng !== m.lng)) setPlaced(true);
          return { lat: m.lat, lng: m.lng };
        });
      } catch {}
    },
    [],
  );

  return (
    <Modal visible={open} animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider>
        <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
          <View style={{ padding: 16, paddingBottom: 12 }}>
            <T.h2 style={{ marginBottom: 2 }}>Put the pin on your solar panels</T.h2>
            <T.muted>{note || 'Move the map until the pin is on your roof.'}</T.muted>
          </View>
          <View style={{ flex: 1, borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.line }}>
            <MapFrame uri={uri} onMessage={onMessage} />
          </View>
          <View style={{ padding: 16, gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Btn small kind="ghost" icon={LocateFixed} title="My location" busy={locating} style={{ flex: 1 }} onPress={locate} />
              <Btn small kind="ghost" icon={ExternalLink} title="Check in Maps" disabled={!placed || !pin} style={{ flex: 1 }} onPress={() => pin && Linking.openURL(googleMapsUrl(pin))} />
            </View>
            <Btn title="Use this location" disabled={!placed || !pin || locating} onPress={() => pin && onPick(pin)} />
            <Btn kind="ghost" title="Cancel" onPress={onClose} />
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}
