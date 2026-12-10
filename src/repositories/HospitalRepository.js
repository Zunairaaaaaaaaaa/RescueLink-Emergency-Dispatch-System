const { updateColumns, insertRow } = require('./sqlHelpers');

const toHospital = (row) => row && { ...row, enabled: row.enabled === 1 };

class HospitalRepository {
  constructor(db) { this.db = db; }

  findAll() {
    return this.db.prepare(`
      SELECT h.*, n.name AS nodeName FROM hospitals h JOIN nodes n ON n.id = h.node ORDER BY h.name
    `).all().map(toHospital);
  }

  findById(id) {
    return toHospital(this.db.prepare('SELECT * FROM hospitals WHERE id = ?').get(id));
  }

  create(row) {
    return insertRow(this.db, 'hospitals', row);
  }

  update(id, fields) {
    return updateColumns(this.db, 'hospitals', id, fields, ['name', 'node', 'totalBeds', 'freeBeds', 'enabled']);
  }

  findByName(name) {
    return this.db.prepare('SELECT * FROM hospitals WHERE name = ? COLLATE NOCASE').get(name);
  }

  countAtNode(node) {
    return this.db.prepare('SELECT COUNT(*) AS n FROM hospitals WHERE enabled = 1 AND node = ?').get(node).n;
  }

  findAvailable() {
    return this.db.prepare('SELECT * FROM hospitals WHERE enabled = 1 AND freeBeds > 0 ORDER BY id').all().map(toHospital);
  }

  // Conditional update: a bed is taken only if one is still free, so two
  // concurrent medical incidents cannot over-book (SDS 7.4, 13.3).
  reserveBed(id) {
    return this.db.prepare('UPDATE hospitals SET freeBeds = freeBeds - 1 WHERE id = ? AND enabled = 1 AND freeBeds > 0')
      .run(id).changes === 1;
  }

  // Discharge bookkeeping (bed_stays). One stay per incident.
  scheduleDischarge(incidentId, hospitalId, dischargeAt) {
    return this.db.prepare('INSERT OR IGNORE INTO bed_stays (incidentId, hospitalId, dischargeAt) VALUES (?, ?, ?)')
      .run(incidentId, hospitalId, dischargeAt).changes === 1;
  }

  findDueDischarges(nowIso) {
    return this.db.prepare(`
      SELECT s.*, h.name AS hospitalName FROM bed_stays s JOIN hospitals h ON h.id = s.hospitalId
      WHERE s.dischargedAt IS NULL AND s.dischargeAt <= ? ORDER BY s.dischargeAt
    `).all(nowIso);
  }

  // Conditional, so a stay is discharged once even if two jobs race.
  markDischarged(incidentId, at) {
    return this.db.prepare('UPDATE bed_stays SET dischargedAt = ? WHERE incidentId = ? AND dischargedAt IS NULL')
      .run(at, incidentId).changes === 1;
  }

  releaseBed(id) {
    return this.db.prepare('UPDATE hospitals SET freeBeds = freeBeds + 1 WHERE id = ? AND freeBeds < totalBeds')
      .run(id).changes === 1;
  }
}

module.exports = HospitalRepository;
