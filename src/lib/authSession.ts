import type { AuthUser } from '../components/LoginScreen.tsx';
import { ApiError, apiFetch, setAuthToken } from './api.ts';
import {
  clearOfflineSession,
  loadOfflineSession,
  setOfflineCacheScope,
} from './offlineStore.ts';

interface CurrentUserResponse extends Partial<AuthUser> {
  nursery_id?: number | null;
}

export async function restorePersistedAuthUser(backendReachable: boolean): Promise<AuthUser | null> {
  const session = await loadOfflineSession();
  if (!session) return null;

  setAuthToken(session.token);
  setOfflineCacheScope(session.user);
  if (!backendReachable) return session.user;

  try {
    const response = await apiFetch<{ user?: CurrentUserResponse }>('/api/auth/me');
    const currentUser = response.user;
    const nurseryId = currentUser?.nurseryId ?? currentUser?.nursery_id;
    if (
      !currentUser ||
      currentUser.id !== session.user.id ||
      nurseryId !== session.user.nurseryId
    ) {
      setAuthToken(null);
      setOfflineCacheScope(null);
      await clearOfflineSession();
      return null;
    }

    const user: AuthUser = {
      ...session.user,
      ...currentUser,
      nurseryId,
      nurseryName: session.user.nurseryName,
      nurseries: session.user.nurseries,
    };
    setOfflineCacheScope(user);
    return user;
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      setAuthToken(null);
      setOfflineCacheScope(null);
      await clearOfflineSession();
      return null;
    }
    return session.user;
  }
}
