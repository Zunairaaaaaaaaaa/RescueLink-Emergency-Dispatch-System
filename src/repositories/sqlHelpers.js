// Builds "UPDATE table SET a = ?, b = ? WHERE id = ?" from a whitelist, so
// column names never come from user input and values are always bound (NFR-8).
function updateColumns(db, table, id, fields, allowed) {
  const columns = Object.keys(fields).filter((key) => allowed.includes(key));
  if (columns.length === 0) return false;
  const values = columns.map((key) => (typeof fields[key] === 'boolean' ? Number(fields[key]) : fields[key]));
  return db.prepare(`UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
    .run(...values, id).changes === 1;
}

function insertRow(db, table, row) {
  const columns = Object.keys(row);
  const values = columns.map((key) => (typeof row[key] === 'boolean' ? Number(row[key]) : row[key]));
  return Number(db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...values).lastInsertRowid);
}

module.exports = { updateColumns, insertRow };
