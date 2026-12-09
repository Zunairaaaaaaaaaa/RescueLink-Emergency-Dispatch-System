// Runs fn inside one database transaction, so services can group repository
// calls atomically without touching the database themselves (SDS 7.3).
// fn must be synchronous; a thrown error rolls everything back.
function createTransaction(db) {
  return (fn) => db.transaction(fn)();
}

module.exports = { createTransaction };
