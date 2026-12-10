const request = require('supertest');
const { PASSWORD, buildTestApp } = require('../helpers');

describe('Auth API', () => {
  let app;
  let db;

  beforeEach(() => {
    ({ app, db } = buildTestApp());
  });

  afterEach(() => db.close());

  it('POST /api/auth/signup creates a Citizen', async () => {
    const res = await request(app).post('/api/auth/signup')
      .send({ name: 'Sara', email: 'sara@x.test', password: 'rescue2026' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: 'sara@x.test', role: 'Citizen' });
    expect(res.body.user.passwordHash).toBeUndefined();
  });

  it('POST /api/auth/signup returns field errors', async () => {
    const res = await request(app).post('/api/auth/signup').send({ email: 'x' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details)).toEqual(expect.arrayContaining(['name', 'email', 'password']));
  });

  it('POST /api/auth/login returns a token usable on /api/auth/me', async () => {
    const login = await request(app).post('/api/auth/login')
      .send({ email: 'admin@demo.test', password: PASSWORD });
    expect(login.status).toBe(200);

    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user).toMatchObject({ email: 'admin@demo.test', role: 'Admin' });
  });

  it('accepts a login through the matching sign-in option', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'admin@demo.test', password: PASSWORD, role: 'Admin' });
    expect(res.status).toBe(200);
  });

  it('refuses a login through another role\'s sign-in option', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'citizen@demo.test', password: PASSWORD, role: 'Admin' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('This is not an Admin account. Choose the "Citizen" sign-in option instead.');
    expect(res.body.token).toBeUndefined();
  });

  it('does not reveal the role check to someone with a wrong password', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'citizen@demo.test', password: 'wrong-pass1', role: 'Admin' });
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Invalid email or password');
  });

  it('rejects an unknown sign-in option', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: 'admin@demo.test', password: PASSWORD, role: 'Superuser' });
    expect(res.status).toBe(400);
  });

  it('crew login carries the unit id', async () => {
    const login = await request(app).post('/api/auth/login')
      .send({ email: 'amb-1@demo.test', password: PASSWORD });
    expect(login.body.user).toMatchObject({ role: 'Unit Crew', unitId: 1 });
  });

  it('rejects requests without a valid token', async () => {
    expect((await request(app).get('/api/auth/me')).status).toBe(401);
    expect((await request(app).get('/api/auth/me').set('Authorization', 'Bearer junk')).status).toBe(401);
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await request(app).post('/api/auth/login')
      .set('Content-Type', 'application/json').send('{"email":');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Request body is not valid JSON');
  });

  it('treats SQL injection attempts as plain data', async () => {
    const res = await request(app).post('/api/auth/login')
      .send({ email: "admin@demo.test' OR '1'='1", password: PASSWORD });
    expect(res.status).toBe(400);
    const res2 = await request(app).post('/api/auth/login')
      .send({ email: 'admin@demo.test', password: "' OR '1'='1" });
    expect(res2.status).toBe(401);
  });
});
