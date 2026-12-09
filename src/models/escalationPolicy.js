// Appendix B: how long an incident may wait for acceptance, by severity.
const DEFAULT_LIMIT_SECONDS = { 5: 60, 4: 120, 3: 180, 2: 300, 1: 600 };
const MAX_ESCALATIONS = 3;

// timeFactor scales every limit (e.g. 0.1 for quick demos).
function limitSeconds(severity, timeFactor = 1) {
  const base = DEFAULT_LIMIT_SECONDS[severity];
  if (!base) throw new Error(`No escalation limit for severity ${severity}`);
  return Math.max(1, Math.round(base * timeFactor));
}

function deadlineFrom(nowMs, severity, timeFactor) {
  return new Date(nowMs + limitSeconds(severity, timeFactor) * 1000).toISOString();
}

// Severity rises by one, up to 5 (Appendix B "Result of Escalation").
function escalatedSeverity(severity) {
  return Math.min(5, severity + 1);
}

module.exports = { DEFAULT_LIMIT_SECONDS, MAX_ESCALATIONS, limitSeconds, deadlineFrom, escalatedSeverity };
