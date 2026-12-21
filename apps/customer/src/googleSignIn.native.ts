// Phone builds (Android/iOS): real Google Sign-In. The web build uses googleSignIn.ts instead.
import { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } from '@react-native-google-signin/google-signin';

export const googleSignInAvailable = true;

let configuredFor: string | null = null;

/**
 * Opens Google's account picker and returns an ID token for our server to verify,
 * or null if the user closed the picker. `webClientId` is the Web OAuth client ID
 * (the server sends it in /api/auth/config, so no rebuild is needed if it changes).
 */
export async function googleIdToken(webClientId: string): Promise<string | null> {
  if (configuredFor !== webClientId) {
    GoogleSignin.configure({ webClientId });
    configuredFor = webClientId;
  }
  try {
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Always show the account picker (so someone who logged out can choose a different account).
    await GoogleSignin.signOut().catch(() => {});
    const res = await GoogleSignin.signIn();
    if (!isSuccessResponse(res)) return null; // user closed the picker
    if (!res.data.idToken) throw new Error('Google did not return a sign-in token. Please try again.');
    return res.data.idToken;
  } catch (e) {
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.IN_PROGRESS) return null;
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        throw new Error('Google Play services is missing or out of date on this phone. Update it, or log in with your mobile number.');
      }
      if (String(e.code) === '10' || String(e.code) === 'DEVELOPER_ERROR') {
        throw new Error('Google sign-in is not set up correctly for this version of the app (code 10). Please log in with your mobile number and tell Dr Solar support.');
      }
    }
    throw e instanceof Error ? e : new Error('Google sign-in failed. Please try again.');
  }
}

/** Forget the Google account on this phone so the picker shows again next time. */
export async function googleSignOut() {
  try {
    await GoogleSignin.signOut();
  } catch {
    // not signed in with Google – nothing to do
  }
}
