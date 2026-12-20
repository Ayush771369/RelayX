import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';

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
 * Request interceptor: attaches the x-api-key header when available.
 * Can be extended to attach auth tokens, etc.
 */
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const token = localStorage.getItem('api_key');
  if (token) {
    config.headers['x-api-key'] = token;
  }
  return config;
});

export default api;
