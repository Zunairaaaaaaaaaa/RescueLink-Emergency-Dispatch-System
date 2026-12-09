// Runs fn inside one database transaction, so services can group repository
// calls atomically without touching the database themselves (SDS 7.3).
// fn must be synchronous; a thrown error rolls everything back.
//
// transaction.afterCommit(cb) runs cb once the outermost transaction commits,
// or straight away when no transaction is open. Callbacks from a transaction
// that rolls back are dropped, so nothing is announced that did not happen.
function createTransaction(db) {
  const levels = [];

  const run = (callback) => {
    try {
      callback();
    } catch (err) {
      console.error('After-commit callback failed:', err);
    }
  };

  function transaction(fn) {
    levels.push([]);
    let result;
    try {
      result = db.transaction(fn)();
    } catch (err) {
      levels.pop();
      throw err;
    }
    const callbacks = levels.pop();
    if (levels.length > 0) {
      levels[levels.length - 1].push(...callbacks);
    } else {
      callbacks.forEach(run);
    }
    return result;
  }

  transaction.afterCommit = (callback) => {
    if (levels.length > 0) levels[levels.length - 1].push(callback);
    else run(callback);
  };

  return transaction;
}

module.exports = { createTransaction };
