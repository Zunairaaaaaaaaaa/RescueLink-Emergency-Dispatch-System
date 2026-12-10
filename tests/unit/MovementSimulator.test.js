const { openDatabase } = require('../../src/db/database');
const { seed } = require('../../src/db/seed');
const { createContainer } = require('../../src/container');
const { PASSWORD, testConfig } = require('../helpers');

// AMB-1 at A (1) to F (6): route A-C-B-D-E-F, legs 2,1,5,2,3 = 13s.
describe('MovementSimulator (FR-8)', () => {
  let db;
  let container;
  let simulator;
  let positions;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seed(db, PASSWORD);
    container = createContainer({ db, config: testConfig, autoDispatch: false });
    simulator = container.services.simulator;
    positions = [];
    container.bus.on('unit.position', (p) => positions.push(p));

    const { incidents, assignments } = container.repositories;
    const id = incidents.create({
      type: 'Medical', severity: 3, node: 6, description: 'Test', reporterId: 3, createdAt: new Date().toISOString(),
    });
    incidents.addRequirement(id, 'Ambulance');
    container.services.dispatch.dispatchIncident(id);
    assignments.transition(1, 'Assigned', 'En route', new Date().toISOString());
  });

  afterEach(() => db.close());

  const unitNode = () => container.repositories.units.findById(1).currentNode;

  it('moves the unit node by node and announces arrival', () => {
    expect(simulator.start(1)).toBe(true);
    expect(simulator.isMoving(1)).toBe(true);
    expect(positions[0]).toMatchObject({ unitId: 1, nodeId: 1, remainingSeconds: 13, arrived: false });

    simulator.tick(2);
    expect(unitNode()).toBe(3); // reached C
    simulator.tick(1);
    expect(unitNode()).toBe(2); // reached B
    simulator.tick(9);
    expect(unitNode()).toBe(5); // B-D-E
    expect(positions.at(-1)).toMatchObject({ remainingSeconds: 1, arrived: false });

    simulator.tick(1);
    expect(unitNode()).toBe(6);
    expect(simulator.isMoving(1)).toBe(false);
    expect(positions.at(-1)).toMatchObject({ nodeId: 6, arrived: true, remainingSeconds: 0, incidentId: 1 });
  });

  it('reports a position between two nodes', () => {
    simulator.start(1);
    simulator.tick(4.5); // 2s to C, 1s to B, then 1.5 of the 5s B-D leg
    const b = container.repositories.nodes.findById(2);
    const d = container.repositories.nodes.findById(4);
    const position = simulator.positionOf(1);
    expect(position.nodeId).toBe(2);
    expect(position.latitude).toBeCloseTo(b.latitude + (d.latitude - b.latitude) * 0.3);
    expect(position.longitude).toBeCloseTo(b.longitude + (d.longitude - b.longitude) * 0.3);
    expect(simulator.positionOf(99)).toBeNull();
  });

  it('arrives immediately when already at the incident', () => {
    container.repositories.units.setCurrentNode(1, 6);
    simulator.start(1);
    expect(simulator.isMoving(1)).toBe(false);
    expect(positions).toEqual([expect.objectContaining({ nodeId: 6, arrived: true })]);
  });

  it('only starts assignments that are En route', () => {
    container.repositories.assignments.setState(1, 'Assigned', 'x');
    expect(simulator.start(1)).toBe(false);
    expect(simulator.start(42)).toBe(false);
  });

  it('stop() halts movement', () => {
    simulator.start(1);
    simulator.stop(1);
    simulator.tick(20);
    expect(unitNode()).toBe(1);
  });

  it('restore() resumes from the last saved node (NFR-5)', () => {
    container.repositories.units.setCurrentNode(1, 4); // was at D when the server stopped
    simulator.restore();
    expect(simulator.isMoving(1)).toBe(true);
    simulator.tick(5); // D-E-F = 2 + 3
    expect(unitNode()).toBe(6);
    expect(container.repositories.assignments.findById(1)).toMatchObject({ route: [4, 5, 6], etaSeconds: 5 });
  });
});
