const { openDatabase } = require('../../src/db/database');
const { createTransaction } = require('../../src/repositories/transaction');

describe('transaction.afterCommit', () => {
  let db;
  let transaction;
  const insert = (name) => db.prepare('INSERT INTO nodes (name, latitude, longitude) VALUES (?, 0, 0)').run(name);
  const count = () => db.prepare('SELECT COUNT(*) AS n FROM nodes').get().n;

  beforeEach(() => {
    db = openDatabase(':memory:');
    transaction = createTransaction(db);
  });
  afterEach(() => db.close());

  it('runs callbacks only after the outermost commit', () => {
    const seen = [];
    transaction(() => {
      insert('a');
      transaction.afterCommit(() => seen.push(`outer saw ${count()}`));
      transaction(() => {
        insert('b');
        transaction.afterCommit(() => seen.push('inner'));
      });
      expect(seen).toEqual([]);
    });
    expect(seen).toEqual(['outer saw 2', 'inner']);
  });

  it('drops callbacks when the transaction rolls back', () => {
    const seen = [];
    expect(() => transaction(() => {
      insert('a');
      transaction.afterCommit(() => seen.push('x'));
      throw new Error('fail');
    })).toThrow('fail');
    expect(seen).toEqual([]);
    expect(count()).toBe(0);
  });

  it('drops only the inner callbacks when an inner failure is caught', () => {
    const seen = [];
    transaction(() => {
      transaction.afterCommit(() => seen.push('outer'));
      try {
        transaction(() => {
          transaction.afterCommit(() => seen.push('inner'));
          throw new Error('inner fail');
        });
      } catch { /* handled */ }
    });
    expect(seen).toEqual(['outer']);
  });

  it('runs immediately outside a transaction and survives a failing callback', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const seen = [];
    transaction.afterCommit(() => { throw new Error('bad'); });
    transaction.afterCommit(() => seen.push('ran'));
    expect(seen).toEqual(['ran']);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
