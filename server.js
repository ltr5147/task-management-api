require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const { createDatabase } = require('./database/setup');

function createApp(database, secret = process.env.SESSION_SECRET) {
  if (!secret || secret.length < 32 || secret.startsWith('replace-this')) {
    throw new Error('Set SESSION_SECRET in .env to a random value of at least 32 characters.');
  }
  const { User, Project, Task } = database;
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '20kb' }));
  app.use(session({
    name: 'task.sid', secret, resave: false, saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', maxAge: 60 * 60 * 1000 }
  }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const fail = (res, status, message) => res.status(status).json({ error: message });
  const publicUser = user => ({ id: user.id, username: user.username, email: user.email });
  const text = value => typeof value === 'string' && value.trim().length > 0;
  const email = value => typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  const validId = value => /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value));
  const bodyObject = (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return fail(res, 400, 'Provide a JSON object.');
    next();
  };

  app.post('/api/register', bodyObject, async (req, res) => {
    const { username, password } = req.body;
    if (!text(username) || username.trim().length > 100 || !email(req.body.email) ||
        typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
      return fail(res, 400, 'Provide a username (1–100 characters), valid email, and password of at least 8 characters and at most 72 UTF-8 bytes.');
    }
    const normalizedEmail = req.body.email.trim().toLowerCase();
    if (await User.findOne({ where: { email: normalizedEmail } })) return fail(res, 400, 'An account with that email already exists.');
    const user = await User.create({ username: username.trim(), email: normalizedEmail, password: await bcrypt.hash(password, 12) });
    res.status(201).json({ message: 'Account created. Log in to continue.', user: publicUser(user) });
  });

  app.post('/api/login', bodyObject, async (req, res) => {
    if (!email(req.body.email) || typeof req.body.password !== 'string' || Buffer.byteLength(req.body.password) > 72) return fail(res, 401, 'Incorrect email or password.');
    const user = await User.findOne({ where: { email: req.body.email.trim().toLowerCase() } });
    if (!user || !await bcrypt.compare(req.body.password, user.password)) return fail(res, 401, 'Incorrect email or password.');
    await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    req.session.userId = user.id;
    await new Promise((resolve, reject) => req.session.save(error => error ? reject(error) : resolve()));
    res.json({ message: 'Login successful.', user: publicUser(user) });
  });

  app.post('/api/logout', async (req, res) => {
    await new Promise((resolve, reject) => req.session.destroy(error => error ? reject(error) : resolve()));
    res.clearCookie('task.sid', { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' });
    res.json({ message: 'Logged out successfully.' });
  });

  async function requireAuthentication(req, res, next) {
    if (!req.session.userId) return fail(res, 401, 'Log in to access this resource.');
    const user = await User.findByPk(req.session.userId, { attributes: ['id', 'username', 'email'] });
    if (!user) return fail(res, 401, 'Your account is no longer available. Log in again.');
    req.user = user;
    next();
  }
  app.use('/api/projects', requireAuthentication);
  app.use('/api/tasks', requireAuthentication);
  app.get('/api/me', requireAuthentication, (req, res) => res.json({ user: publicUser(req.user) }));

  async function ownedProject(id, userId) {
    return validId(id) ? Project.findOne({ where: { id: Number(id), userId } }) : null;
  }
  async function ownedTask(id, userId) {
    return validId(id) ? Task.findOne({ where: { id: Number(id) }, include: [{ model: Project, attributes: [], where: { userId }, required: true }] }) : null;
  }
  function projectFields(body) {
    return text(body.name) && body.name.trim().length <= 200 && (body.description === undefined || typeof body.description === 'string');
  }
  function taskFields(body) {
    return text(body.title) && body.title.trim().length <= 200 && validId(body.projectId) &&
      (body.description === undefined || typeof body.description === 'string') &&
      (body.completed === undefined || typeof body.completed === 'boolean');
  }
  app.get('/api/projects', async (req, res) => res.json(await Project.findAll({ where: { userId: req.user.id }, order: [['id', 'ASC']] })));
  app.get('/api/projects/:id', async (req, res) => {
    const project = await ownedProject(req.params.id, req.user.id);
    if (!project) return fail(res, 404, 'Project not found.');
    res.json(project);
  });
  app.post('/api/projects', bodyObject, async (req, res) => {
    if (!projectFields(req.body)) return fail(res, 400, 'Provide a name (1–200 characters) and an optional description string.');
    res.status(201).json(await Project.create({ name: req.body.name.trim(), description: req.body.description ?? '', userId: req.user.id }));
  });
  app.put('/api/projects/:id', bodyObject, async (req, res) => {
    const project = await ownedProject(req.params.id, req.user.id);
    if (!project) return fail(res, 404, 'Project not found.');
    if (!projectFields(req.body)) return fail(res, 400, 'Provide a name (1–200 characters) and an optional description string.');
    res.json(await project.update({ name: req.body.name.trim(), description: req.body.description ?? '' }));
  });
  app.delete('/api/projects/:id', async (req, res) => {
    const project = await ownedProject(req.params.id, req.user.id);
    if (!project) return fail(res, 404, 'Project not found.');
    await project.destroy();
    res.json({ message: 'Project and its tasks deleted.' });
  });
  app.get('/api/tasks', async (req, res) => res.json(await Task.findAll({ include: [{ model: Project, attributes: [], where: { userId: req.user.id }, required: true }], order: [['id', 'ASC']] })));
  app.get('/api/tasks/:id', async (req, res) => {
    const task = await ownedTask(req.params.id, req.user.id);
    if (!task) return fail(res, 404, 'Task not found.');
    res.json(task);
  });
  app.post('/api/tasks', bodyObject, async (req, res) => {
    if (!taskFields(req.body)) return fail(res, 400, 'Provide a title (1–200 characters), positive projectId, optional description string, and optional completed boolean.');
    if (!await ownedProject(req.body.projectId, req.user.id)) return fail(res, 404, 'Project not found.');
    res.status(201).json(await Task.create({ title: req.body.title.trim(), description: req.body.description ?? '', completed: req.body.completed ?? false, projectId: Number(req.body.projectId) }));
  });
  app.put('/api/tasks/:id', bodyObject, async (req, res) => {
    const task = await ownedTask(req.params.id, req.user.id);
    if (!task) return fail(res, 404, 'Task not found.');
    if (!taskFields(req.body)) return fail(res, 400, 'Provide a title (1–200 characters), positive projectId, optional description string, and optional completed boolean.');
    if (!await ownedProject(req.body.projectId, req.user.id)) return fail(res, 404, 'Project not found.');
    res.json(await task.update({ title: req.body.title.trim(), description: req.body.description ?? '', completed: req.body.completed ?? false, projectId: Number(req.body.projectId) }));
  });
  app.delete('/api/tasks/:id', async (req, res) => {
    const task = await ownedTask(req.params.id, req.user.id);
    if (!task) return fail(res, 404, 'Task not found.');
    await task.destroy();
    res.json({ message: 'Task deleted.' });
  });
  app.use((req, res) => fail(res, 404, 'Endpoint not found.'));
  app.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed') return fail(res, 400, 'Request body must be valid JSON.');
    if (error.type === 'entity.too.large') return fail(res, 413, 'Request body is too large.');
    if (error.name === 'SequelizeUniqueConstraintError') return fail(res, 400, 'An account with that email already exists.');
    if (error.name === 'SequelizeValidationError' || error.name === 'SequelizeForeignKeyConstraintError') return fail(res, 400, 'Invalid data or related resource.');
    console.error('Request failed:', error.message);
    fail(res, 500, 'Something went wrong. Please try again.');
  });
  return app;
}

if (require.main === module) {
  const database = createDatabase();
  (async () => {
    try {
      const app = createApp(database);
      await database.sequelize.authenticate();
      await database.sequelize.sync();
      const server = app.listen(process.env.PORT || 3000, () => console.log(`Task API listening on port ${process.env.PORT || 3000}`));
      const shutdown = () => server.close(async () => { await database.sequelize.close(); process.exit(0); });
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    } catch (error) {
      console.error('Startup failed:', error.message);
      await database.sequelize.close();
      process.exitCode = 1;
    }
  })();
}
module.exports = { createApp };
