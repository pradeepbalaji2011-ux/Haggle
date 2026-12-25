/**
 * auth.js — JWT authentication middleware
 * Reads the Authorization: Bearer <token> header.
 * Attaches req.user = { id, email, name } on success.
 */

import jwt from 'jsonwebtoken';
import { JWT_SECRET } from '../auth.js';
import { getUserById } from '../users.js';

export async function requireAuth(req, res, next) {
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (!decoded || !decoded.id) {
      return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    }
    const user = await getUserById(decoded.id);
    if (!user || (decoded.tv || 0) !== (user.tokenVersion || 0)) {
      return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
    }
    req.user = { id: user.id, email: user.email, name: user.name };
    req.userId = user.id;
    next();
  } catch {
    return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
  }
}
