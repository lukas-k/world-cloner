import { unzipSync, unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { BLOCKS } from '../src/gen/blocks';
import { placeBuildings, placeDoors } from '../src/gen/buildings';
import { type OsmElement, parseOsm, S } from '../src/gen/features';
import { generateWorld } from '../src/gen/generate';
import { SHOP_FRONT, WorldModel } from '../src/gen/model';
import { type NbtValue, readNbt } from '../src/gen/nbt';
import { wantsPlaces } from '../src/gen/overture';
import { readRegionChunk } from '../src/gen/region';
import { furnishStreets } from '../src/gen/street';
import { paintSurface } from '../src/gen/terrain';
import { gridSize } from '../src/lib/geo';

type Compound = { [key: string]: NbtValue };
const grid = { bbox: { west: 0, south: 0, east: 0.001, north: 0.001 }, w: 100, h: 100, scale: 1 };
const lon = (x: number) => (x / 100) * 0.001;
const lat = (z: number) => 0.001 - (z / 100) * 0.001;
const way = (id: number, tags: Record<string, string>, ...xz: number[]): OsmElement => ({
  type: 'way',
  id,
  tags,
  geometry: Array.from({ length: xz.length / 2 }, (_, k) => ({ lon: lon(xz[k * 2]), lat: lat(xz[k * 2 + 1]) })),
});
const node = (id: number, tags: Record<string, string>, x: number, z: number): OsmElement => ({ type: 'node', id, tags, lon: lon(x), lat: lat(z) });
const house = (id: number, x: number, tags: Record<string, string> = {}) =>
  way(id, { building: 'house', 'building:levels': '2', ...tags }, x, 30, x + 10, 30, x + 10, 42, x, 42, x, 30);

/** Two streets that cross, houses along the first. */
function town(extra: OsmElement[] = []) {
  const elements = [
    way(1, { highway: 'residential', name: 'Mill Lane' }, 0, 50.5, 60.5, 50.5, 100, 50.5),
    way(2, { highway: 'residential', name: 'Church Street' }, 60.5, 0, 60.5, 50.5),
    way(3, { highway: 'residential', name: 'Church Street' }, 60.5, 50.5, 60.5, 100),
    house(10, 5, { 'addr:housenumber': '12' }),
    house(11, 20),
    house(12, 35, { shop: 'bakery', name: 'Backhaus Voss' }),
    house(13, 70),
    house(14, 85),
    ...extra,
  ];
  const f = parseOsm(elements, grid);
  const m = new WorldModel(100, 100, 1);
  m.ground.fill(70);
  paintSurface(m, f);
  placeBuildings(m, f.buildings);
  placeDoors(m, f.entrances);
  const counts = furnishStreets(m, f);
  const entities = [...m.entities.values()].flat();
  const texts = entities
    .filter((e) => e.id === 'minecraft:text_display')
    .map((e) => ({
      text: JSON.parse(e.text as string).text as string,
      x: (e.Pos as { value: number }[])[0].value - m.originX,
      z: (e.Pos as { value: number }[])[2].value - m.originZ,
      yaw: (e.Rotation as { value: number }[])[0].value,
    }));
  const voxelNames = () => [...m.voxels.values()].flat().map((v) => BLOCKS[v & 0xfff].name.replace('minecraft:', ''));
  return { f, m, counts, entities, texts, voxelNames };
}

describe('names to read', () => {
  it('puts the names of both streets on a post where they cross', () => {
    const { texts } = town();
    const mill = texts.filter((t) => t.text === 'Mill Lane');
    const church = texts.filter((t) => t.text === 'Church Street');
    // Each blade is readable from both sides.
    expect(mill).toHaveLength(2);
    expect(church).toHaveLength(2);
    expect(Math.abs(mill[0].yaw - mill[1].yaw)).toBeCloseTo(180, 0);
    // On the corner, off the carriageway.
    expect(Math.hypot(mill[0].x - 60.5, mill[0].z - 50.5)).toBeLessThan(9);
    // Mill Lane runs east-west, so its blade is read looking north or south.
    expect(Math.abs(Math.abs(mill[0].yaw) - 90)).toBeGreaterThan(80);
  });

  it('writes the house number over the door, facing the street', () => {
    const { texts, m } = town([node(50, { 'addr:housenumber': '14a' }, 25, 36)]);
    const twelve = texts.find((t) => t.text === '12')!;
    expect(twelve).toBeDefined();
    // House 10 spans x 5..15, z 30..42; its door is in the south wall, towards Mill Lane.
    expect(twelve.x).toBeGreaterThan(5);
    expect(twelve.x).toBeLessThan(15);
    expect(twelve.z).toBeGreaterThan(41.9);
    expect(twelve.z).toBeLessThan(42.7);
    // Facing south: yaw 0.
    expect(Math.abs(twelve.yaw)).toBeLessThan(1);
    // A number mapped as a point of its own goes to the house it lies in.
    expect(texts.find((t) => t.text === '14a')).toBeDefined();
    expect(m.doors.size).toBeGreaterThanOrEqual(5);
  });

  it('gives a shop a glass front, a way in and its name over it', () => {
    const { texts, m, counts } = town();
    expect(counts.shops).toBe(1);
    const sign = texts.find((t) => t.text === 'Backhaus Voss')!;
    expect(sign.x).toBeGreaterThan(35);
    expect(sign.x).toBeLessThan(45);
    let fronts = 0;
    for (let x = 35; x < 45; x++) if (m.wallJoin[41 * 100 + x] & SHOP_FRONT) fronts++;
    expect(fronts).toBeGreaterThanOrEqual(3);
    expect(m.bUse.filter((use) => use === 'bakery')).toHaveLength(1);
  });

  it('never invents a name', () => {
    const { texts } = town();
    const known = new Set(['Mill Lane', 'Church Street', '12', 'Backhaus Voss']);
    for (const t of texts) expect(known.has(t.text), t.text).toBe(true);
  });
});

describe('things in the street', () => {
  it('stands mapped furniture where it is mapped, beside the road', () => {
    const { m, voxelNames, texts } = town([
      node(60, { emergency: 'fire_hydrant' }, 30.5, 46.5),
      node(61, { amenity: 'waste_basket' }, 32.5, 46.5),
      node(62, { amenity: 'post_box' }, 34.5, 46.5),
      node(63, { highway: 'bus_stop', name: 'Mill Lane' }, 40.5, 50.5),
      node(64, { highway: 'traffic_signals' }, 58, 50.5),
    ]);
    const on = (x: number, z: number) => BLOCKS[m.decor[z * 100 + x]].name.replace('minecraft:', '');
    expect(on(30, 46)).toBe('mangrove_fence');
    expect(on(32, 46)).toBe('cauldron');
    expect(on(34, 46)).toMatch(/_concrete$/);
    // The bus stop was mapped in the road: its post stands beside it, with the name on it.
    for (let z = 48; z <= 52; z++) expect(on(40, z)).not.toBe('iron_bars');
    expect(texts.filter((t) => t.text === 'H  Mill Lane')).toHaveLength(2);
    // Traffic lights: a black head with three lamps each way.
    expect(voxelNames()).toContain('black_concrete');
    expect(texts.filter((t) => t.text === '\u25cf')).toHaveLength(6);
  });

  it('parks cars at the kerb and in the bays of a car park, and makes them solid', () => {
    const { m, counts, entities } = town([way(20, { amenity: 'parking' }, 5, 60, 55, 60, 55, 95, 5, 95, 5, 60)]);
    expect(counts.cars).toBeGreaterThan(10);
    const parts = entities.filter((e) => e.id === 'minecraft:block_display');
    // A body, a cabin and four wheels to a car.
    expect(parts.length).toBe(counts.cars * 6);
    let solid = 0;
    for (let i = 0; i < m.n; i++) if (BLOCKS[m.decor[i]].name === 'minecraft:barrier') solid++;
    expect(solid).toBeGreaterThanOrEqual(counts.cars * 2);
    // None stands on a pavement or a lawn.
    for (let i = 0; i < m.n; i++) if (BLOCKS[m.decor[i]].name === 'minecraft:barrier') expect(m.surf[i]).toBe(S.ROAD);
  });

  it('strings wires between pylons, marks pitches and sets out graves', () => {
    const { m, entities } = town([
      node(70, { power: 'tower' }, 10, 10),
      node(71, { power: 'tower' }, 50, 10),
      way(72, { power: 'line' }, 10, 10, 50, 10),
      way(73, { leisure: 'pitch', sport: 'soccer' }, 65, 60, 98, 60, 98, 98, 65, 98, 65, 60),
      way(74, { landuse: 'cemetery' }, 2, 2, 30, 2, 30, 8, 2, 8, 2, 2),
    ]);
    const wires = entities.filter((e) => e.id === 'minecraft:block_display' && ((e.transformation as Compound).scale as { value: number }[])[2].value > 30);
    expect(wires).toHaveLength(3);
    let lines = 0;
    let stones = 0;
    for (let i = 0; i < m.n; i++) {
      const name = BLOCKS[m.decor[i]].name;
      if (name === 'minecraft:white_carpet') lines++;
      if (name.endsWith('_wall') && Math.floor(i / 100) < 9) stones++;
    }
    expect(lines).toBeGreaterThan(100);
    expect(stones).toBeGreaterThan(5);
  });

  it('asks for the second list of shops only where the map has few', () => {
    expect(wantsPlaces(3, 0.5)).toBe(true);
    expect(wantsPlaces(8, 0.36)).toBe(false);
    expect(wantsPlaces(300, 0.64)).toBe(false);
  });
});

describe('entities in the world file', () => {
  it('writes them into the entities folder, a chunk at a time, where the game looks for them', () => {
    const bbox = { west: 0, south: 0, east: 0.001, north: 0.001 };
    const size = gridSize(bbox, 1);
    const elevation = new Float32Array(size.w * size.h).fill(50);
    const world = generateWorld(
      { bbox, scale: 1, name: 'Signs', gameMode: 'creative' },
      {
        elevation,
        osm: [
          {
            type: 'way',
            id: 1,
            tags: { highway: 'residential', name: 'Mill Lane' },
            geometry: [
              { lon: 0, lat: 0.0005 },
              { lon: 0.0005, lat: 0.0005 },
              { lon: 0.001, lat: 0.0005 },
            ],
          },
          {
            type: 'way',
            id: 2,
            tags: { highway: 'residential', name: 'Church Street' },
            geometry: [
              { lon: 0.0005, lat: 0.0005 },
              { lon: 0.0005, lat: 0.001 },
            ],
          },
        ],
      },
    );
    // Two names on one post.
    expect(world.stats.signs).toBe(2);
    const files = unzipSync(world.zip);
    const regions = Object.keys(files).filter((name) => /\/entities\/r\.-?\d+\.-?\d+\.mca$/.test(name));
    expect(regions.length).toBeGreaterThan(0);
    const probe = world.probes.find((p) => p.entity === 'minecraft:text_display')!;
    const region = files[regions.find((name) => name.endsWith(`r.${probe.x >> 9}.${probe.z >> 9}.mca`))!];
    const chunk = readNbt(unzlibSync(readRegionChunk(region, probe.x >> 4, probe.z >> 4)!)).value;
    expect(chunk.DataVersion).toBe(3955);
    expect(Array.from(chunk.Position as Int32Array)).toEqual([probe.x >> 4, probe.z >> 4]);
    const sign = (chunk.Entities as Compound[]).find((e) => e.id === 'minecraft:text_display')!;
    expect(JSON.parse(sign.text as string).text).toMatch(/Mill Lane|Church Street/);
    expect((sign.UUID as Int32Array).length).toBe(4);
    expect(sign.billboard).toBe('fixed');
  });
});
