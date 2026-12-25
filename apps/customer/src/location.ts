import * as Location from 'expo-location';

/** Reads the phone's position once, only when the user taps a button. Throws a message that can be shown as is. */
export async function currentPosition(): Promise<{ lat: number; lng: number; accuracy: number | null }> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') throw new Error('Location permission is off. Allow it in your phone settings, or move the map by hand.');
  if (!(await Location.hasServicesEnabledAsync())) throw new Error('Location is turned off on this phone. Turn it on and try again.');
  const pos = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest }),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Could not get your location. Step outside or near a window and try again.')), 25_000)),
  ]);
  return {
    lat: Number(pos.coords.latitude.toFixed(6)),
    lng: Number(pos.coords.longitude.toFixed(6)),
    accuracy: pos.coords.accuracy == null ? null : Math.round(pos.coords.accuracy),
  };
}
