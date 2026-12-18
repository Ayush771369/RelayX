import { register, login, refresh, logout, getProfile, changePassword } from '../services/auth.service.js';
import { AppError } from '../utils/appError.js';

/**
 * Register a new user
 * POST /api/auth/register
 */
export async function registerController(req, res, next) {
  try {
    const { email, password, name } = req.body;
    const result = await register({ email, password, name });

    res.status(201).json({
      success: true,
      data: result,
      message: 'Registration successful',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Login user
 * POST /api/auth/login
 */
export async function loginController(req, res, next) {
  try {
    const { email, password } = req.body;
    const meta = {
      userAgent: req.get('User-Agent'),
      ip: req.ip,
    };
    const result = await login({ email, password, meta });

    res.json({
      success: true,
      data: result,
      message: 'Login successful',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Refresh access token
 * POST /api/auth/refresh
 */
export async function refreshController(req, res, next) {
  try {
    const { refreshToken } = req.body;
    const result = await refresh(refreshToken);

    res.json({
      success: true,
      data: result,
      message: 'Token refreshed successfully',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Logout user
 * POST /api/auth/logout
 */
export async function logoutController(req, res, next) {
  try {
    const { refreshToken } = req.body;
    await logout(refreshToken);

    res.json({
      success: true,
      message: 'Logout successful',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Get current user profile
 * GET /api/auth/me
 */
export async function meController(req, res, next) {
  try {
    const user = await getProfile(req.user.userId);

    res.json({
      success: true,
      data: user,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * Change password
 * POST /api/auth/change-password
 */
export async function changePasswordController(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body;
    await changePassword({ userId: req.user.userId, currentPassword, newPassword });

    res.json({
      success: true,
      message: 'Password changed successfully. Please log in again.',
    });
  } catch (error) {
    next(error);
  }
}