
class Dijkstra {
  constructor(roads = []) {
    this.graph = new Map();

    roads.forEach((road) => {
      const { fromNode, toNode, travelSeconds, enabled } = road;

      if (
        !Number.isInteger(fromNode) ||
        !Number.isInteger(toNode) ||
        !Number.isFinite(travelSeconds) ||
        travelSeconds <= 0 ||
        enabled === false ||
        enabled === 0
      ) {
        return;
      }

      if (!this.graph.has(fromNode)) {
        this.graph.set(fromNode, []);
      }

      if (!this.graph.has(toNode)) {
        this.graph.set(toNode, []);
      }

      // Roads are treated as bidirectional.
      this.graph.get(fromNode).push({
        node: toNode,
        seconds: travelSeconds
      });

      this.graph.get(toNode).push({
        node: fromNode,
        seconds: travelSeconds
      });
    });
  }

  // Travel time of the fastest direct road between two adjacent nodes.
  edgeSeconds(from, to) {
    const edges = (this.graph.get(from) || []).filter((edge) => edge.node === to);
    return edges.length ? Math.min(...edges.map((edge) => edge.seconds)) : null;
  }

  shortestPath(start, destination) {
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(destination)
    ) {
      throw new Error('Node IDs must be integers');
    }

    if (start === destination) {
      return { nodes: [start], seconds: 0 };
    }

    if (
      !this.graph.has(start) ||
      !this.graph.has(destination)
    ) {
      return null;
    }

    const distances = new Map();
    const previous = new Map();
    const unvisited = new Set(this.graph.keys());

    for (const node of unvisited) {
      distances.set(node, Infinity);
    }

    distances.set(start, 0);

    while (unvisited.size > 0) {
      let current = null;
      let shortestDistance = Infinity;

      for (const node of unvisited) {
        if (distances.get(node) < shortestDistance) {
          shortestDistance = distances.get(node);
          current = node;
        }
      }

      if (current === null) break;

      if (current === destination) break;

      unvisited.delete(current);

      for (const edge of this.graph.get(current)) {
        if (!unvisited.has(edge.node)) continue;

        const newDistance =
          distances.get(current) + edge.seconds;

        if (newDistance < distances.get(edge.node)) {
          distances.set(edge.node, newDistance);
          previous.set(edge.node, current);
        }
      }
    }

    const totalSeconds = distances.get(destination);

    if (!Number.isFinite(totalSeconds)) {
      return null;
    }

    const path = [];
    let current = destination;

    while (current !== undefined) {
      path.unshift(current);
      current = previous.get(current);
    }

    return {
      nodes: path,
      seconds: totalSeconds
    };
  }
}

module.exports = Dijkstra;
