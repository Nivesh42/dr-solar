import { createApi } from '@shared';

export const TOKEN_KEY = 'drsolar_admin_token';
export const getToken = () => {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
};
export const setToken = (t: string | null) => {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {}
};
export const api = createApi(() => '/api', getToken);
export const fileUrl = (u: string) => u;
