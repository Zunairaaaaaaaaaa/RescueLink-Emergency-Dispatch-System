// Runs background jobs on fixed intervals. Each job is guarded so one failure
// is logged and does not stop the server or the other jobs (FR-14).
class Scheduler {
  constructor() {
    this.jobs = [];
    this.timers = [];
  }

  every(seconds, name, fn) {
    this.jobs.push({ seconds, name, fn });
    return this;
  }

  start() {
    for (const { seconds, name, fn } of this.jobs) {
      const timer = setInterval(() => {
        try {
          fn();
        } catch (err) {
          console.error(`Scheduled job "${name}" failed:`, err);
        }
      }, seconds * 1000);
      timer.unref();
      this.timers.push(timer);
    }
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }
}

module.exports = Scheduler;
