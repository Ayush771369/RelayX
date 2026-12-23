import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig, AxiosError } from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000/api';

/**
 * Centralized Axios instance configured with the NotifyX backend base URL.
 * The base URL is read from VITE_API_BASE_URL environment variable.
 */
export const api: AxiosInstance = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

/**
 * Callback invoked when a refresh token refresh fails and the user must
 * be logged out. Set by AuthProvider on mount.
 */
export let onAuthFailure: (() => void) | null = null;

/**
 * Registers the handler invoked when authentication can no longer be
 * recovered (refresh token expired or rejected).
 */
export const setAuthFailureHandler = (handler: () => void) => {
  onAuthFailure = handler;
};

/**
 * Request interceptor: attaches the x-api-key header (for notification
 * routes) and the Bearer access token (for user/project routes) when
 * available. Both can be sent on the same request — the backend routes
 * each expect only their relevant header.
 */
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const apiKey = localStorage.getItem('api_key');
  if (apiKey) {
    config.headers['x-api-key'] = apiKey;
  }

  const accessToken = localStorage.getItem('notifyx_access_token');
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }

  return config;
});

/**
 * Response interceptor: on 401, attempts token rotation using the refresh
 * token. Concurrent 401s are coalesced into a single refresh request so
 * only one rotation call is in flight at a time. If refresh fails, the
 * authenticated state is cleared and the auth-failure handler is invoked.
 */
let isRefreshing = false;
let refreshPromise: Promise<string | null> | null = null;
let failedQueue: Array<{
  resolve: (token: string | null) => void;
  reject: (error: unknown) => void;
}> = [];

const processQueue = (error: unknown, token: string | null) => {
  failedQueue.forEach(({ resolve, reject }) => {
    if (error) reject(error);
    else resolve(token);
  });
  failedQueue = [];
};

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const originalRequest = originalRequestOrConfig(error.config as InternalAxiosRequestConfig);

    if (
      error.response?.status === 401 &&
      !originalRequest._retry &&
      !originalRequest.url?.includes('/auth/login') &&
      !originalRequest.url?.includes('/auth/register')
    ) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        }).then((token) => {
          if (token) {
            originalRequest.headers.Authorization = `Bearer ${token}`;
          }
          return api(originalRequest);
        }).catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      const refreshToken = localStorage.getItem('notifyx_refresh_token');

      if (!refreshToken) {
        localStorage.removeItem('notifyx_access_token');
        localStorage.removeItem('notifyx_refresh_token');
        if (onAuthFailure) onAuthFailure();
        return Promise.reject(error);
      }

      refreshPromise = api
        .post('/auth/refresh', { refreshToken })
        .then((response) => {
          const { accessToken, refreshToken: newRefreshToken } = response.data.data;
          localStorage.setItem('notifyx_access_token', accessToken);
          localStorage.setItem('notifyx_refresh_token', newRefreshToken);
          processQueue(null, accessToken);
          return accessToken;
        })
        .catch((err) => {
          processQueue(err, null);
          localStorage.removeItem('notifyx_access_token');
          localStorage.removeItem('notifyx_refresh_token');
          if (onAuthFailure) onAuthFailure();
          return null;
        })
        .finally(() => {
          isRefreshing = false;
          refreshPromise = null;
        });

      return refreshPromise.then((token) => {
        if (!token) return Promise.reject(error);
        originalRequest.headers.Authorization = `Bearer ${token}`;
        return api(originalRequest);
      });
    }

    return Promise.reject(error);
  }
);

/**
 * Normalises the axios config object so it always has a `url` and
 * `headers` property we can safely read/write.
 */
function originalRequestOrConfig(config: InternalAxiosRequestConfig) {
  return config as InternalAxiosRequestConfig & { _retry?: boolean };
}

export default api;
