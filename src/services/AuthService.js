// FR-1 / UC-1: sign-up, login with lockout, JWT tokens and role checks.
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const AppError = require('../utils/AppError');
const { validate } = require('../utils/validate');

const ROLES = ['Citizen', 'Dispatcher', 'Unit Crew', 'Admin'];
const INVALID_LOGIN = 'Invalid email or password';

class AuthService {
  constructor(users, config, { now = () => Date.now() } = {}) {
    this.users = users;
    this.config = config;
    this.now = now;
  }

  // UC-1 A2: at least 8 characters with a letter and a number.
  static passwordProblem(password) {
    if (typeof password !== 'string' || password.length < 8) {
      return 'Password must be at least 8 characters';
    }
    if (password.length > 72) return 'Password must be at most 72 characters';
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      return 'Password must contain at least one letter and one number';
    }
    return null;
  }

  hashPassword(password) {
    return bcrypt.hash(password, this.config.bcryptRounds);
  }

  // Public sign-up always creates a Citizen (UC-1 step 4).
  async registerUser(body) {
    const v = validate(body).string('name', { min: 2, max: 100, label: 'Name' }).email('email');
    const problem = AuthService.passwordProblem(body && body.password);
    if (problem) v.fail('password', problem);
    const { name, email } = v.result();

    if (this.users.findByEmailWithSecrets(email)) {
      throw AppError.conflict('An account with this email already exists');
    }
    const passwordHash = await this.hashPassword(body.password);
    return this.users.create({ name, email, passwordHash, role: 'Citizen' });
  }

  // `role` is optional: the sign-in page sends the portal the user chose, and a
  // login through the wrong portal is refused (for example a Citizen account
  // using "Sign in as Admin").
  async authenticateUser(body) {
    const { email, role } = validate(body)
      .email('email')
      .string('password', { label: 'Password', max: 200 })
      .oneOf('role', ROLES, { optional: true, label: 'Sign-in option' })
      .result();
    const user = this.users.findByEmailWithSecrets(email);

    // Same message for unknown email and wrong password (UC-1 A3).
    if (!user || user.enabled !== 1) {
      // Compare anyway so response time does not reveal whether the email exists.
      this.dummyHash ??= await this.hashPassword('timing-equaliser-1');
      await bcrypt.compare(body.password, this.dummyHash);
      throw AppError.unauthorized(INVALID_LOGIN);
    }

    if (user.lockedUntil && Date.parse(user.lockedUntil) > this.now()) {
      throw new AppError(423, `Account locked after ${this.config.maxFailedLogins} failed attempts. Try again in a few minutes.`);
    }

    if (!(await bcrypt.compare(body.password, user.passwordHash))) {
      const attempts = (user.lockedUntil ? 0 : user.failedAttempts) + 1;
      if (attempts >= this.config.maxFailedLogins) {
        const until = new Date(this.now() + this.config.lockMinutes * 60_000).toISOString();
        this.users.recordFailedLogin(user.id, 0, until);
        throw new AppError(423, `Account locked after ${this.config.maxFailedLogins} failed attempts. Try again in a few minutes.`);
      }
      this.users.recordFailedLogin(user.id, attempts, null);
      throw AppError.unauthorized(INVALID_LOGIN);
    }

    this.users.clearFailedLogins(user.id);
    // Checked only after the password is verified, so it reveals nothing to
    // someone who does not know the password, and is not a failed attempt.
    if (role && role !== user.role) {
      throw AppError.forbidden(`This is not ${role === 'Admin' || role === 'Unit Crew' ? 'an' : 'a'} ${role} account. Choose the "${user.role}" sign-in option instead.`);
    }
    const publicUser = this.users.findById(user.id);
    return { token: this.issueToken(publicUser), user: publicUser };
  }

  issueToken(user) {
    return jwt.sign(
      { sub: user.id, role: user.role, unitId: user.unitId, name: user.name },
      this.config.jwtSecret,
      { expiresIn: this.config.jwtExpiresIn }
    );
  }

  // Returns the current user for a token, rejecting disabled accounts.
  verifyToken(token) {
    let payload;
    try {
      payload = jwt.verify(token, this.config.jwtSecret);
    } catch {
      throw AppError.unauthorized('Your session has expired. Please log in again.');
    }
    const user = this.users.findById(payload.sub);
    if (!user || !user.enabled) throw AppError.unauthorized('Your account is not active');
    return user;
  }

  static authorizeRole(user, roles) {
    if (!user) throw AppError.unauthorized();
    if (roles.length > 0 && !roles.includes(user.role)) throw AppError.forbidden();
  }
}

module.exports = { AuthService, ROLES };
