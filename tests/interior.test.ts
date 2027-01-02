import { describe, expect, it } from 'vitest';
import { BLOCKS } from '../src/gen/blocks';
import { placeBuildings, placeDoors, writeBuildingColumn } from '../src/gen/buildings';
import { type BuildingFeature, type LineFeature, ROOF, S } from '../src/gen/features';
import { growBanks, layGardens } from '../src/gen/garden';
import { furnishInteriors } from '../src/gen/interior';
import { STAIR_OPEN, WorldModel } from '../src/gen/model';
import { layRails, parkCarts } from '../src/gen/structures';

const box = (x0: number, z0: number, x1: number, z1: number) => new Float32Array([x0, z0, x1, z0, x1, z1, x0, z1, x0, z0]);

function built(buildings: BuildingFeature[]) {
  const m = new WorldModel(60, 60, 1);
  m.ground.fill(70);
  for (let z = 44; z < 49; z++) for (let x = 0; x < 60; x++) m.surf[z * 60 + x] = S.ROAD;
  placeBuildings(m, buildings);
  placeDoors(m);
  const counts = furnishInteriors(m);
  const things = () =>
    [...m.voxels.entries()].flatMap(([key, list]) =>
      list.map((v) => ({
        x: (key % m.chunksX) * 16 + ((v >> 12) & 15),
        z: ((key / m.chunksX) | 0) * 16 + ((v >> 16) & 15),
        y: (v >>> 20) - 64,
        name: BLOCKS[v & 0xfff].name.replace('minecraft:', ''),
        props: BLOCKS[v & 0xfff].props,
      })),
    );
  return { m, counts, things };
}

describe('inside buildings', () => {
  const house: BuildingFeature = { id: 1, rings: [box(10, 20, 24, 34)], kind: 'house', heightM: 0, levels: 3, roofShape: ROOF.FLAT };

  it('builds a staircase a player can climb from floor to floor', () => {
    const { m, counts, things } = built([house]);
    // Three storeys: two flights of three steps.
    expect(counts.stairs).toBe(2);
    const steps = things().filter((t) => t.name === 'oak_stairs');
    expect(steps.length).toBeGreaterThanOrEqual(6);
    // Walk it: from the ground floor (standing at 71), each step is one block up and one cell on.
    const flight = steps.filter((t) => t.y >= 71 && t.y <= 73).sort((a, b) => a.y - b.y);
    expect(flight.map((t) => t.y)).toEqual([71, 72, 73]);
    for (let k = 1; k < flight.length; k++) expect(Math.abs(flight[k].x - flight[k - 1].x) + Math.abs(flight[k].z - flight[k - 1].z)).toBe(1);
    // It rises towards the next step, then on to the landing.
    const [dx, dz] = [flight[1].x - flight[0].x, flight[1].z - flight[0].z];
    expect(flight[0].props!.facing).toBe(dx === 1 ? 'east' : dx === -1 ? 'west' : dz === 1 ? 'south' : 'north');
    // Head room: over the first two steps the floor above is open, and the third is the floor.
    for (const step of flight.slice(0, 2)) {
      expect(m.wallJoin[step.z * 60 + step.x] & STAIR_OPEN).toBe(STAIR_OPEN);
      const column = new Map<number, string>();
      writeBuildingColumn(m, step.x, step.z, (y, id) => column.set(y, BLOCKS[id].name));
      expect(column.has(73)).toBe(false);
    }
  });

  it('lights every storey and furnishes a home with beds upstairs and a chest of village loot', () => {
    const { m, counts, things } = built([house]);
    const all = things();
    // A lamp in the ceiling of the two lower storeys, and light without a lamp under the flat roof.
    const lamps = all.filter((t) => t.name === 'ochre_froglight' || t.name === 'light');
    expect(new Set(lamps.map((t) => t.y)).size).toBe(3);
    expect(all.some((t) => t.name === 'light' && t.y === 78)).toBe(true);
    expect(counts.beds).toBeGreaterThanOrEqual(1);
    // A bed is two blocks, head and foot, side by side and lying the same way.
    const heads = all.filter((t) => t.name.endsWith('_bed') && t.props!.part === 'head');
    for (const head of heads) {
      const foot = all.find((t) => t.name === head.name && t.props!.part === 'foot' && Math.abs(t.x - head.x) + Math.abs(t.z - head.z) === 1 && t.y === head.y)!;
      expect(foot).toBeDefined();
      expect(foot.props!.facing).toBe(head.props!.facing);
      expect(head.y).toBeGreaterThan(72);
    }
    const entities = [...m.blockEntities.values()].flat();
    expect(entities.filter((e) => e.id === 'minecraft:bed').length).toBe(heads.length * 2);
    const chest = entities.find((e) => e.id === 'minecraft:chest')!;
    expect(chest.LootTable).toMatch(/^minecraft:chests\/village\//);
    // Nothing stands in the doorway.
    for (const [cell] of m.doors) {
      const x = cell % 60;
      const z = (cell / 60) | 0;
      expect(all.filter((t) => Math.abs(t.x - x) + Math.abs(t.z - z) === 1 && t.y <= 72 && !t.name.endsWith('_door') && t.name !== 'light')).toEqual([]);
    }
  });

  it('fits the room to what the building is', () => {
    const shop = built([{ ...house, use: 'bakery' }]);
    const baked = shop.things().map((t) => t.name);
    expect(baked.some((name) => name === 'furnace' || name === 'smoker')).toBe(true);
    const church = built([{ id: 2, rings: [box(10, 14, 30, 40)], kind: 'religious', heightM: 0, levels: 5, roofShape: ROOF.FLAT }]);
    const pews = church.things().filter((t) => t.name === 'oak_stairs');
    expect(pews.length).toBeGreaterThan(20);
    // A church is one tall room: no staircase, no floors to furnish.
    expect(church.counts.stairs).toBe(0);
  });
});

describe('rails a cart can ride', () => {
  it('shapes each piece to its neighbours round a bend and up a slope, and drives the cart on', () => {
    const m = new WorldModel(80, 40, 1);
    m.ground.fill(70);
    // East along z = 10 to x = 60, then south; the southern leg climbs a block.
    const pts = new Float32Array([2.5, 10.5, 60.5, 10.5, 60.5, 38.5]);
    for (let x = 2; x <= 60; x++) m.surf[10 * 80 + x] = S.RAIL;
    for (let z = 10; z <= 38; z++) {
      m.surf[z * 80 + 60] = S.RAIL;
      if (z >= 25) m.ground[z * 80 + 60] = 71;
    }
    const line: LineFeature = { cls: S.RAIL, width: 1, pts, bridge: false, variant: 0 };
    layRails(m, [line]);
    const at = (x: number, z: number) => BLOCKS[m.decor[z * 80 + x]];
    expect(at(30, 10).props!.shape).toBe('east_west');
    // The bend joins the piece to its west and the piece to its south.
    expect(at(60, 10).props!.shape).toBe('south_west');
    expect(at(60, 20).props!.shape).toBe('north_south');
    expect(at(60, 24).props!.shape).toBe('ascending_south');
    // Driven pieces at intervals, each with redstone under it.
    const driven = [];
    for (let x = 2; x <= 60; x++) if (at(x, 10).name === 'minecraft:powered_rail') driven.push(x);
    expect(driven.length).toBeGreaterThanOrEqual(2);
    expect(at(driven[0], 10).props!.powered).toBe('true');
    const under = [...m.voxels.values()].flat().filter((v) => BLOCKS[v & 0xfff].name === 'minecraft:redstone_block');
    expect(under.length).toBeGreaterThanOrEqual(driven.length);
    parkCarts(m, [{ x: 30, z: 14 }]);
    expect([...m.entities.values()].flat().filter((e) => e.id === 'minecraft:minecart')).toHaveLength(1);
  });
});

describe('gardens and banks', () => {
  it('lays a path from the door to the street and plants the foot of the wall', () => {
    const m = new WorldModel(60, 60, 1);
    m.ground.fill(70);
    m.surf.fill(S.GRASS);
    for (let z = 48; z < 53; z++) for (let x = 0; x < 60; x++) m.surf[z * 60 + x] = S.ROAD;
    placeBuildings(
      m,
      Array.from({ length: 4 }, (_, k) => ({ id: 40 + k * 7, rings: [box(4 + k * 14, 24, 14 + k * 14, 36)], kind: 'house' as const, heightM: 0, levels: 2 })),
    );
    placeDoors(m);
    expect(layGardens(m)).toBe(4);
    for (const [cell, facing] of m.doors) {
      expect(facing).toBe(0);
      // Straight down the garden from the door in the south wall to the kerb: every cell hard ground now.
      const x = cell % 60;
      for (let z = 36; z < 48; z++) expect(m.surf[z * 60 + x], `${x},${z}`).toBe(S.PAVING);
    }
    let beds = 0;
    for (let i = 0; i < m.n; i++) if (/tulip|allium|bluet|lily|oak_leaves/.test(BLOCKS[m.decor[i]].name)) beds++;
    expect(beds).toBeGreaterThan(4);
  });

  it('grows reeds on the banks of a pond and lilies on it, but not in a town', () => {
    const pond = (bank: number) => {
      const m = new WorldModel(60, 60, 1);
      m.ground.fill(70);
      m.surf.fill(bank);
      for (let z = 15; z < 45; z++) {
        for (let x = 15; x < 45; x++) {
          const i = z * 60 + x;
          m.surf[i] = S.WATER;
          m.ground[i] = 66;
          m.waterTop[i] = 69;
        }
      }
      growBanks(m);
      const names = [...m.decor].map((id) => BLOCKS[id].name).concat([...m.voxels.values()].flat().map((v) => BLOCKS[v & 0xfff].name));
      return {
        reeds: names.filter((name) => name === 'minecraft:sugar_cane').length,
        lilies: names.filter((name) => name === 'minecraft:lily_pad').length,
        grass: names.filter((name) => name === 'minecraft:seagrass').length,
      };
    };
    const wild = pond(S.MEADOW);
    expect(wild.reeds).toBeGreaterThan(10);
    expect(wild.lilies).toBeGreaterThan(4);
    expect(wild.grass).toBeGreaterThan(30);
    const paved = pond(S.PAVING);
    expect(paved.reeds).toBe(0);
    expect(paved.lilies).toBe(0);
  });
});
