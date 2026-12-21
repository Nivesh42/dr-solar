// Web build (browser demo): the Google Sign-In package only works in phone builds.
// Phone builds use googleSignIn.native.ts, which has the same exports.

export const googleSignInAvailable = false;

export async function googleIdToken(_webClientId: string): Promise<string | null> {
  return null;
}

export async function googleSignOut() {}
