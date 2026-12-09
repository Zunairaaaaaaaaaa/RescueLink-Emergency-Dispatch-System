const { openDatabase } = require('../../src/db/database');
const { seed } = require('../../src/db/seed');
const UserRepository = require('../../src/repositories/UserRepository');
const { AuthService } = require('../../src/services/AuthService');
const { PASSWORD, testConfig } = require('../helpers');

describe('AuthService', () => {
  let db;
  let users;
  let clock;
  let auth;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seed(db, PASSWORD);
    users = new UserRepository(db);
    clock = Date.parse('2026-12-01T10:00:00Z');
    auth = new AuthService(users, testConfig, { now: () => clock });
  });

  afterEach(() => db.close());

  describe('passwordProblem', () => {
    it.each([
      ['short1', 'at least 8'],
      ['lettersonly', 'letter and one number'],
      ['12345678', 'letter and one number'],
      [undefined, 'at least 8'],
    ])('rejects %p', (password, message) => {
      expect(AuthService.passwordProblem(password)).toContain(message);
    });

    it('accepts a password with letters and numbers', () => {
      expect(AuthService.passwordProblem('rescue2026')).toBeNull();
    });
  });

  describe('registerUser', () => {
    it('creates a Citizen and stores only a bcrypt hash', async () => {
      const user = await auth.registerUser({ name: 'Ali', email: 'ali@x.test', password: 'rescue2026', role: 'Admin' });
      expect(user).toMatchObject({ name: 'Ali', email: 'ali@x.test', role: 'Citizen' });
      expect(user.passwordHash).toBeUndefined();
      const stored = users.findByEmailWithSecrets('ali@x.test');
      expect(stored.passwordHash).toMatch(/^\$2[ab]\$/);
      expect(stored.passwordHash).not.toContain('rescue2026');
    });

    it('rejects a duplicate email regardless of case', async () => {
      await expect(auth.registerUser({ name: 'Xan', email: 'CITIZEN@demo.test', password: 'rescue2026' }))
        .rejects.toMatchObject({ status: 409 });
    });

    it('reports every invalid field', async () => {
      await expect(auth.registerUser({ name: '', email: 'bad', password: 'weak' }))
        .rejects.toMatchObject({ status: 400, details: {
          name: expect.any(String), email: expect.any(String), password: expect.any(String),
        } });
    });
  });

  describe('authenticateUser', () => {
    it('returns a token that verifies back to the user', async () => {
      const { token, user } = await auth.authenticateUser({ email: 'dispatcher@demo.test', password: PASSWORD });
      expect(user.role).toBe('Dispatcher');
      expect(auth.verifyToken(token)).toMatchObject({ id: user.id, role: 'Dispatcher' });
    });

    it('uses the same message for unknown email and wrong password', async () => {
      const unknown = auth.authenticateUser({ email: 'nobody@demo.test', password: PASSWORD });
      const wrong = auth.authenticateUser({ email: 'citizen@demo.test', password: 'wrong-pass1' });
      await expect(unknown).rejects.toThrow('Invalid email or password');
      await expect(wrong).rejects.toThrow('Invalid email or password');
    });

    it('locks the account for five minutes after five failures', async () => {
      const attempt = (password) => auth.authenticateUser({ email: 'citizen@demo.test', password });
      for (let i = 0; i < 4; i += 1) {
        await expect(attempt('wrong-pass1')).rejects.toMatchObject({ status: 401 });
      }
      await expect(attempt('wrong-pass1')).rejects.toMatchObject({ status: 423 });
      // Correct password is still refused while locked
      await expect(attempt(PASSWORD)).rejects.toMatchObject({ status: 423 });

      clock += 5 * 60_000 + 1;
      await expect(attempt(PASSWORD)).resolves.toHaveProperty('token');
    });

    it('resets the failure count after a successful login', async () => {
      const attempt = (password) => auth.authenticateUser({ email: 'citizen@demo.test', password });
      for (let i = 0; i < 4; i += 1) await expect(attempt('wrong-pass1')).rejects.toThrow();
      await attempt(PASSWORD);
      await expect(attempt('wrong-pass1')).rejects.toMatchObject({ status: 401 });
    });

    it('rejects disabled accounts', async () => {
      db.prepare("UPDATE users SET enabled = 0 WHERE email = 'citizen@demo.test'").run();
      await expect(auth.authenticateUser({ email: 'citizen@demo.test', password: PASSWORD }))
        .rejects.toMatchObject({ status: 401 });
    });
  });

  describe('verifyToken', () => {
    it('rejects tampered tokens', () => {
      expect(() => auth.verifyToken('not.a.token')).toThrow('session has expired');
    });

    it('rejects a valid token once the account is disabled', async () => {
      const { token, user } = await auth.authenticateUser({ email: 'citizen@demo.test', password: PASSWORD });
      db.prepare('UPDATE users SET enabled = 0 WHERE id = ?').run(user.id);
      expect(() => auth.verifyToken(token)).toThrow('not active');
    });
  });

  describe('authorizeRole', () => {
    it('allows listed roles and forbids others', () => {
      expect(() => AuthService.authorizeRole({ role: 'Admin' }, ['Admin'])).not.toThrow();
      expect(() => AuthService.authorizeRole({ role: 'Citizen' }, ['Admin'])).toThrow(expect.objectContaining({ status: 403 }));
      expect(() => AuthService.authorizeRole(null, ['Admin'])).toThrow(expect.objectContaining({ status: 401 }));
    });
  });
});
