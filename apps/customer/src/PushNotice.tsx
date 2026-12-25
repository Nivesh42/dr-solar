import { useEffect, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { Bell } from 'lucide-react-native';
import { Btn, Notice, T } from './kit';
import { registerPush } from './push';
import type { PushState } from './push.native';

/** Reminder shown only while phone notifications are off. `ask` shows the phone's permission question right away. */
export default function PushNotice({ text, ask = false }: { text: string; ask?: boolean }) {
  const [state, setState] = useState<PushState | null>(null);
  useEffect(() => {
    registerPush({ ask }).then(setState);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') registerPush({ ask: false }).then(setState); // back from the phone's settings
    });
    return () => sub.remove();
  }, [ask]);
  if (state !== 'off' && state !== 'blocked') return null;
  return (
    <Notice icon={Bell} title="Notifications are off">
      <T.muted style={{ marginTop: 2, marginBottom: 10 }}>{text}</T.muted>
      <Btn small title="Turn on" style={{ alignSelf: 'flex-start' }} onPress={() => (state === 'off' ? registerPush({ ask: true }).then(setState) : Linking.openSettings())} />
    </Notice>
  );
}
