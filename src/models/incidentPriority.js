// FR-3 / SDS 7.1: incident priority from severity and waiting time.
//
// priorityScore = severity + waitingSeconds / agingSeconds
//
// With agingSeconds = 300, every 5 minutes of waiting counts as one extra
// severity level, so old low-severity incidents are not starved. Severity 5
// is the most urgent (SRS 1.3).
//
// All incidents age at the same rate, so comparing two scores at any moment
// gives the same answer as comparing severity * agingSeconds - createdAtSeconds.
// That makes the order fixed over time, which keeps a heap valid.

function priorityScore(incident, nowMs, agingSeconds) {
  const waitingSeconds = Math.max(0, (nowMs - Date.parse(incident.createdAt)) / 1000);
  return incident.severity + waitingSeconds / agingSeconds;
}

// Negative when a should be handled before b. Ties: older report first, then lower id.
function compareIncidents(agingSeconds) {
  return (a, b) => {
    const keyA = a.severity * agingSeconds - Date.parse(a.createdAt) / 1000;
    const keyB = b.severity * agingSeconds - Date.parse(b.createdAt) / 1000;
    if (keyA !== keyB) return keyB - keyA;
    return Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id - b.id;
  };
}

module.exports = { priorityScore, compareIncidents };
