import { Linking } from 'react-native';
import { WebView } from 'react-native-webview';

/** Shows our /map-picker page and reports the pin position whenever the map stops moving. */
export default function MapFrame({ uri, onMessage }: { uri: string; onMessage: (data: string) => void }) {
  return (
    <WebView
      source={{ uri }}
      style={{ flex: 1 }}
      onMessage={(e) => onMessage(e.nativeEvent.data)}
      // Links such as the OpenStreetMap credit open in the browser instead of replacing the map.
      onShouldStartLoadWithRequest={(r) => {
        if (r.url === uri || r.url === 'about:blank') return true;
        if (/^https:/.test(r.url)) Linking.openURL(r.url);
        return false;
      }}
      setSupportMultipleWindows={false}
    />
  );
}
