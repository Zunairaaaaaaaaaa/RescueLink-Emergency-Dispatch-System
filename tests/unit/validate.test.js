const { validate, parseId } = require('../../src/utils/validate');

describe('validate', () => {
  it('returns trimmed, typed values', () => {
    const values = validate({ name: '  Fire  ', severity: '4', kind: 'Fire', flag: true })
      .string('name').integer('severity', { min: 1, max: 5 }).oneOf('kind', ['Fire']).boolean('flag')
      .result();
    expect(values).toEqual({ name: 'Fire', severity: 4, kind: 'Fire', flag: true });
  });

  it('collects one message per invalid field', () => {
    expect(() => validate({ severity: 9, kind: 'Flood', n: 'x' })
      .string('name').integer('severity', { min: 1, max: 5 }).oneOf('kind', ['Fire']).number('n')
      .result()).toThrow(expect.objectContaining({
      status: 400,
      details: {
        name: 'name is required',
        severity: 'severity must be between 1 and 5',
        kind: 'kind must be one of: Fire',
        n: 'n must be a number',
      },
    }));
  });

  it('rejects fractional integers and non-string text', () => {
    expect(() => validate({ a: 2.5, b: 7 }).integer('a').string('b').result())
      .toThrow(expect.objectContaining({ details: { a: 'a must be a whole number', b: 'b must be text' } }));
  });

  it('skips optional fields that are missing', () => {
    expect(validate({}).string('x', { optional: true }).integer('y', { optional: true }).result()).toEqual({});
  });

  it('parseId accepts positive integers only', () => {
    expect(parseId('12')).toBe(12);
    expect(() => parseId('abc')).toThrow('Invalid id');
    expect(() => parseId('-1')).toThrow('Invalid id');
  });
});
