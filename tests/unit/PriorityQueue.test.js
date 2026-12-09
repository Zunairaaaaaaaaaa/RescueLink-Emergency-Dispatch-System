const PriorityQueue = require('../../src/models/PriorityQueue');
const { priorityScore, compareIncidents } = require('../../src/models/incidentPriority');

describe('PriorityQueue', () => {
  it('pops items in comparator order', () => {
    const queue = new PriorityQueue((a, b) => a - b);
    [5, 1, 8, 3, 9, 2, 7].forEach((n) => queue.push(n));
    expect(queue.size).toBe(7);
    expect(queue.peek()).toBe(1);
    const popped = [];
    while (queue.size) popped.push(queue.pop());
    expect(popped).toEqual([1, 2, 3, 5, 7, 8, 9]);
    expect(queue.pop()).toBeUndefined();
  });

  it('toSortedArray leaves the queue unchanged', () => {
    const queue = new PriorityQueue((a, b) => b - a).push(1).push(3).push(2);
    expect(queue.toSortedArray()).toEqual([3, 2, 1]);
    expect(queue.size).toBe(3);
  });
});

describe('incident priority (FR-3)', () => {
  const AGING = 300;
  const at = (seconds) => new Date(Date.UTC(2026, 11, 1, 10) + seconds * 1000).toISOString();
  const incident = (id, severity, createdSeconds) => ({ id, severity, createdAt: at(createdSeconds) });
  const order = (list) => {
    const queue = new PriorityQueue(compareIncidents(AGING));
    list.forEach((i) => queue.push(i));
    return queue.toSortedArray().map((i) => i.id);
  };

  it('puts higher severity first', () => {
    expect(order([incident(1, 2, 0), incident(2, 5, 60), incident(3, 4, 30)])).toEqual([2, 3, 1]);
  });

  it('orders equal severity by report time, then id', () => {
    expect(order([incident(1, 3, 50), incident(2, 3, 10), incident(3, 3, 10)])).toEqual([2, 3, 1]);
  });

  it('lets long waits outrank higher severity (aging)', () => {
    // Severity 2 waiting 10 minutes longer beats severity 3
    expect(order([incident(1, 3, 600), incident(2, 2, 0)])).toEqual([2, 1]);
    // ...but not after only 4 minutes
    expect(order([incident(1, 3, 240), incident(2, 2, 0)])).toEqual([1, 2]);
  });

  it('score adds one per aging period waited', () => {
    const now = Date.parse(at(450));
    expect(priorityScore(incident(1, 3, 0), now, AGING)).toBeCloseTo(4.5);
    // Future timestamps never give a negative wait
    expect(priorityScore(incident(1, 3, 900), now, AGING)).toBe(3);
  });
});
