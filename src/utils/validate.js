// Small field validators. Each collects messages per field so the client can
// show field-specific errors (UC-2 A1).
const AppError = require('./AppError');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class Validator {
  constructor(body) {
    this.body = body && typeof body === 'object' ? body : {};
    this.errors = {};
    this.values = {};
  }

  fail(field, message) {
    if (!this.errors[field]) this.errors[field] = message;
    return this;
  }

  string(field, { min = 1, max = 255, optional = false, label = field } = {}) {
    const raw = this.body[field];
    if (raw === undefined || raw === null || raw === '') {
      if (!optional) this.fail(field, `${label} is required`);
      return this;
    }
    if (typeof raw !== 'string') return this.fail(field, `${label} must be text`);
    const value = raw.trim();
    if (value.length < min) return this.fail(field, `${label} must be at least ${min} characters`);
    if (value.length > max) return this.fail(field, `${label} must be at most ${max} characters`);
    this.values[field] = value;
    return this;
  }

  email(field, { label = 'Email' } = {}) {
    this.string(field, { max: 254, label });
    const value = this.values[field];
    if (value !== undefined && !EMAIL_PATTERN.test(value)) {
      delete this.values[field];
      this.fail(field, `${label} is not a valid email address`);
    }
    return this;
  }

  integer(field, { min = -Infinity, max = Infinity, optional = false, label = field } = {}) {
    const raw = this.body[field];
    if (raw === undefined || raw === null || raw === '') {
      if (!optional) this.fail(field, `${label} is required`);
      return this;
    }
    const value = typeof raw === 'string' && /^-?\d+$/.test(raw.trim()) ? Number(raw) : raw;
    if (!Number.isInteger(value)) return this.fail(field, `${label} must be a whole number`);
    if (value < min || value > max) return this.fail(field, `${label} must be between ${min} and ${max}`);
    this.values[field] = value;
    return this;
  }

  number(field, { min = -Infinity, max = Infinity, optional = false, label = field } = {}) {
    const raw = this.body[field];
    if (raw === undefined || raw === null || raw === '') {
      if (!optional) this.fail(field, `${label} is required`);
      return this;
    }
    const value = typeof raw === 'string' ? Number(raw) : raw;
    if (typeof value !== 'number' || !Number.isFinite(value)) return this.fail(field, `${label} must be a number`);
    if (value < min || value > max) return this.fail(field, `${label} must be between ${min} and ${max}`);
    this.values[field] = value;
    return this;
  }

  oneOf(field, allowed, { optional = false, label = field } = {}) {
    const raw = this.body[field];
    if (raw === undefined || raw === null || raw === '') {
      if (!optional) this.fail(field, `${label} is required`);
      return this;
    }
    if (!allowed.includes(raw)) return this.fail(field, `${label} must be one of: ${allowed.join(', ')}`);
    this.values[field] = raw;
    return this;
  }

  boolean(field, { optional = false, label = field } = {}) {
    const raw = this.body[field];
    if (raw === undefined || raw === null) {
      if (!optional) this.fail(field, `${label} is required`);
      return this;
    }
    if (typeof raw !== 'boolean') return this.fail(field, `${label} must be true or false`);
    this.values[field] = raw;
    return this;
  }

  check(field, condition, message) {
    if (!condition) this.fail(field, message);
    return this;
  }

  // Throws a 400 listing every invalid field, otherwise returns the clean values.
  result() {
    if (Object.keys(this.errors).length > 0) {
      throw AppError.badRequest('Some fields are invalid', this.errors);
    }
    return this.values;
  }
}

const validate = (body) => new Validator(body);

function parseId(value, label = 'id') {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw AppError.badRequest(`Invalid ${label}`);
  return id;
}

module.exports = { validate, parseId };
