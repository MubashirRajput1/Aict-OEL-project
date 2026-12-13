const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { asyncHandler, publicUser } = require('../utils/http');
const { badRequest, notFound } = require('../utils/errors');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const ROLES = ['admin', 'staff', 'viewer'];
const emailIsValid = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const getUserById = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

router.get('/', asyncHandler(async (req, res) => {
  const users = db.prepare('SELECT id, email, name, role, created_at FROM users ORDER BY name COLLATE NOCASE').all();
  res.json({ users });
}));

router.post('/', asyncHandler(async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const role = String(req.body.role || '').trim();
  const password = String(req.body.password || '');

  if (!name) throw badRequest('Name is required');
  if (!emailIsValid(email)) throw badRequest('A valid email is required');
  if (!ROLES.includes(role)) throw badRequest(`Role must be one of: ${ROLES.join(', ')}`);
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');

  try {
    const result = db.prepare(`
      INSERT INTO users (name, email, role, password_hash)
      VALUES (?, ?, ?, ?)
    `).run(name, email, role, bcrypt.hashSync(password, 10));
    res.status(201).json({ user: publicUser(getUserById(result.lastInsertRowid)) });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw badRequest('Email already exists');
    throw error;
  }
}));

router.put('/:id', asyncHandler(async (req, res) => {
  const current = getUserById(req.params.id);
  if (!current) throw notFound('User not found');

  const name = req.body.name === undefined ? current.name : String(req.body.name || '').trim();
  const email = req.body.email === undefined ? current.email : String(req.body.email || '').trim().toLowerCase();
  const role = req.body.role === undefined ? current.role : String(req.body.role || '').trim();
  const password = req.body.password === undefined ? null : String(req.body.password || '');

  if (!name) throw badRequest('Name is required');
  if (!emailIsValid(email)) throw badRequest('A valid email is required');
  if (!ROLES.includes(role)) throw badRequest(`Role must be one of: ${ROLES.join(', ')}`);
  if (password !== null && password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (current.role === 'admin' && role !== 'admin') {
    const admins = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
    if (admins <= 1) throw badRequest('Cannot demote the last admin');
  }

  try {
    db.prepare(`
      UPDATE users
      SET name = ?, email = ?, role = ?, password_hash = ?
      WHERE id = ?
    `).run(
      name,
      email,
      role,
      password === null ? current.password_hash : bcrypt.hashSync(password, 10),
      current.id
    );
    res.json({ user: publicUser(getUserById(current.id)) });
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw badRequest('Email already exists');
    throw error;
  }
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  const current = getUserById(req.params.id);
  if (!current) throw notFound('User not found');
  if (Number(current.id) === Number(req.user.id)) throw badRequest('You cannot delete your own account');
  if (current.role === 'admin') {
    const admins = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get().count;
    if (admins <= 1) throw badRequest('Cannot delete the last admin');
  }

  db.prepare('DELETE FROM users WHERE id = ?').run(current.id);
  res.json({ ok: true });
}));

module.exports = router;
