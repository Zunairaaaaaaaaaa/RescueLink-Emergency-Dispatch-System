
const Dijkstra = require('../../src/services/Dijkstra');

describe('Dijkstra Shortest Path', () => {
  const roads = [
    { fromNode: 1, toNode: 2, travelSeconds: 4 },
    { fromNode: 1, toNode: 3, travelSeconds: 2 },
    { fromNode: 2, toNode: 3, travelSeconds: 1 },
    { fromNode: 2, toNode: 4, travelSeconds: 5 },
    { fromNode: 3, toNode: 4, travelSeconds: 8 },
    { fromNode: 3, toNode: 5, travelSeconds: 10 },
    { fromNode: 4, toNode: 5, travelSeconds: 2 },
    { fromNode: 4, toNode: 6, travelSeconds: 6 },
    { fromNode: 5, toNode: 6, travelSeconds: 3 }
  ];

  const dijkstra = new Dijkstra(roads);

  test('calculates the shortest route', () => {
    const result = dijkstra.shortestPath(1, 6);

    expect(result.seconds).toBe(13);
    expect(result.nodes).toEqual([1, 3, 2, 4, 5, 6]);
  });

  test('returns zero for the same starting and ending node', () => {
    expect(dijkstra.shortestPath(1, 1)).toEqual({
      nodes: [1],
      seconds: 0
    });
  });

  test('returns null when no route exists', () => {
    expect(dijkstra.shortestPath(1, 99)).toBeNull();
  });

  test('ignores disabled roads', () => {
    const graph = new Dijkstra([
      { fromNode: 1, toNode: 2, travelSeconds: 5 },
      { fromNode: 1, toNode: 3, travelSeconds: 2, enabled: false }
    ]);

    expect(graph.shortestPath(1, 3)).toBeNull();
  });

  test('rejects invalid node IDs', () => {
    expect(() => dijkstra.shortestPath('A', 6))
      .toThrow('Node IDs must be integers');
  });
});
