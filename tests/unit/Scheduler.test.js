const Scheduler = require('../../src/services/Scheduler');

describe('Scheduler', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('runs jobs on their interval until stopped', () => {
    const job = jest.fn();
    const scheduler = new Scheduler().every(5, 'job', job);
    scheduler.start();
    jest.advanceTimersByTime(15_000);
    expect(job).toHaveBeenCalledTimes(3);
    scheduler.stop();
    jest.advanceTimersByTime(15_000);
    expect(job).toHaveBeenCalledTimes(3);
  });

  it('keeps running after a job throws', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const failing = jest.fn(() => { throw new Error('boom'); });
    const scheduler = new Scheduler().every(1, 'failing', failing);
    scheduler.start();
    jest.advanceTimersByTime(3000);
    expect(failing).toHaveBeenCalledTimes(3);
    expect(error).toHaveBeenCalledWith('Scheduled job "failing" failed:', expect.any(Error));
    scheduler.stop();
    error.mockRestore();
  });
});
