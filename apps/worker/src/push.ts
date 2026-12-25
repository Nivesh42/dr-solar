// Phone notifications do not exist in the browser build (see push.native.ts).
import type { PushState } from './push.native';
export const registerPush = async (_opts: { ask: boolean }): Promise<PushState> => 'unavailable';
export const forgetPush = async (): Promise<void> => {};
export const usePushTaps = (_open: (bookingId: number) => void): void => {};
