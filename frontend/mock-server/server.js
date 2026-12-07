import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'hackathon-secret-dev-only';
const TOKEN_TTL = '15m';

const users = [
  { id: 'u1', username: 'author',    password: 'password', fullName: 'Иванов И.И.',  role: 'AUTHOR',    blocked: false },
  { id: 'u2', username: 'secretary', password: 'password', fullName: 'Петрова П.П.', role: 'SECRETARY', blocked: false },
  { id: 'u3', username: 'expert',    password: 'password', fullName: 'Сидоров С.С.',  role: 'EXPERT',    blocked: false },
  { id: 'u4', username: 'admin',     password: 'password', fullName: 'Админов А.А.',  role: 'ADMIN',     blocked: false },
  { id: 'u5', username: 'blocked',   password: 'password', fullName: 'Заблокированный', role: 'AUTHOR', blocked: true },
  { id: 'u6', username: 'norole',    password: 'password', fullName: 'Без роли',     role: null,        blocked: false },
];

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body ?? {};
  const user = users.find((u) => u.username === username);

  if (!user || user.password !== password) {
    return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Неверный логин или пароль' });
  }
  if (user.blocked) {
    return res.status(403).json({ error: 'USER_BLOCKED', message: 'Доступ заблокирован, обратитесь к администратору' });
  }
  if (!user.role) {
    return res.status(403).json({ error: 'NO_ROLE', message: 'Обратитесь к администратору для назначения роли' });
  }

  const token = jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, { expiresIn: TOKEN_TTL });
  res.json({ token, user: { id: user.id, fullName: user.fullName, role: user.role } });
});

function authRequired(req, res, next) {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Требуется авторизация' });
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = users.find((u) => u.id === payload.sub);
    if (!user) return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Пользователь не найден' });
    if (user.blocked) return res.status(403).json({ error: 'USER_BLOCKED', message: 'Доступ заблокирован' });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'TOKEN_EXPIRED', message: 'Сессия истекла' });
  }
}

app.get('/api/auth/me', authRequired, (req, res) => {
  res.json({ id: req.user.id, fullName: req.user.fullName, role: req.user.role });
});

app.post('/api/auth/logout', authRequired, (_req, res) => res.status(204).end());

app.get('/api/requests/my', authRequired, (_req, res) => res.json({ items: [] }));

app.listen(PORT, () => console.log(`Mock backend → http://localhost:${PORT}`));