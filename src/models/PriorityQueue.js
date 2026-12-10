// Binary max-heap ordered by a comparator: compare(a, b) < 0 means a comes first.
class PriorityQueue {
  constructor(compare) {
    this.compare = compare;
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(item) {
    this.items.push(item);
    this.siftUp(this.items.length - 1);
    return this;
  }

  peek() {
    return this.items[0];
  }

  pop() {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  // Items in priority order, without changing the queue.
  toSortedArray() {
    const copy = new PriorityQueue(this.compare);
    copy.items = [...this.items];
    const result = [];
    while (copy.size > 0) result.push(copy.pop());
    return result;
  }

  siftUp(index) {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(this.items[i], this.items[parent]) >= 0) break;
      [this.items[i], this.items[parent]] = [this.items[parent], this.items[i]];
      i = parent;
    }
  }

  siftDown(index) {
    let i = index;
    const n = this.items.length;
    for (;;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let first = i;
      if (left < n && this.compare(this.items[left], this.items[first]) < 0) first = left;
      if (right < n && this.compare(this.items[right], this.items[first]) < 0) first = right;
      if (first === i) return;
      [this.items[i], this.items[first]] = [this.items[first], this.items[i]];
      i = first;
    }
  }
}

module.exports = PriorityQueue;
