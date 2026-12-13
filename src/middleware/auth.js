const jwt = require('jsonwebtoken');
const { db } = require('../db');
const { unauthorized, forbidden } = require('../utils/errors');

const JWT_SECRET = process.env.JWT_SECRET || 'medpulse-development-secret';
const COOKIE_NAME = 'medpulse_token';

const getToken = (req) => {
  if (req.cookies && req.cookies[COOKIE_NAME]) return req.cookies[COOKIE_NAME];
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7);
  return null;
};

const requireAuth = (req, res, next) => {
  const token = getToken(req);
  if (!token) return next(unauthorized());

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?').get(payload.sub);
    if (!user) return next(unauthorized('Account no longer exists'));
    req.user = user;
    req.authPayload = payload;
    return next();
  } catch (error) {
    return next(unauthorized('Invalid or expired session'));
  }
};

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden());
  return next();
};

const signToken = (user) => jwt.sign(
  { sub: user.id, email: user.email, role: user.role },
  JWT_SECRET,
  { expiresIn: '12h' }
);

const setAuthCookie = (res, token) => {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 12 * 60 * 60 * 1000,
    path: '/',
  });
};

const clearAuthCookie = (res) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
};

module.exports = {
  JWT_SECRET,
  COOKIE_NAME,
  requireAuth,
  requireRole,
  signToken,
  setAuthCookie,
  clearAuthCookie,
};
