import { PbfWriter } from 'pbf';
import { describe, expect, it } from 'vitest';
import * as B from '../src/gen/blocks';
import { type LineFeature, ROOF, S } from '../src/gen/features';
import { generateWorld } from '../src/gen/generate';
import { NO_WATER, WorldModel } from '../src/gen/model';
import { fetchOverture, latestRelease, parseOverture } from '../src/gen/overture';
import { buildBridges } from '../src/gen/structures';
import { parseTiles, pickTileZoom, type RawTile } from '../src/gen/tiles';
import { expandBbox, gridSize } from '../src/lib/geo';

type Props = Record<string, string | number | boolean>;
interface Shape {
  /** 1 point, 2 line, 3 polygon */
  type: 1 | 2 | 3;
  /** Tile coordinates (0..4096), one list of x,y pairs per ring or line. */
  parts: [number, number][][];
  props: Props;
  id?: number;
}

const zigzag = (n: number) => (n << 1) ^ (n >> 31);

/** A map tile in the Mapbox Vector Tile encoding, just enough of it for the tests. */
function encodeTile(layers: Record<string, Shape[]>): Uint8Array {
  const tile = new PbfWriter();
  for (const [name, shapes] of Object.entries(layers)) {
    const keys: string[] = [];
    const values: (string | number | boolean)[] = [];
    const features = shapes.map((shape) => {
      const tags: number[] = [];
      for (const [key, value] of Object.entries(shape.props)) {
        if (!keys.includes(key)) keys.push(key);
        if (!values.includes(value)) values.push(value);
        tags.push(keys.indexOf(key), values.indexOf(value));
      }
      const geometry: number[] = [];
      let cx = 0;
      let cy = 0;
      for (const part of shape.parts) {
        const pts = shape.type === 3 ? part.slice(0, -1) : part;
        geometry.push((1 & 7) | (1 << 3), zigzag(pts[0][0] - cx), zigzag(pts[0][1] - cy));
        [cx, cy] = pts[0];
        geometry.push((2 & 7) | ((pts.length - 1) << 3));
        for (const [x, y] of pts.slice(1)) {
          geometry.push(zigzag(x - cx), zigzag(y - cy));
          cx = x;
          cy = y;
        }
        if (shape.type === 3) geometry.push(7 | (1 << 3));
      }
      return { shape, tags, geometry };
    });
    tile.writeMessage(
      3,
      (_, layer) => {
        layer.writeVarintField(15, 2);
        layer.writeStringField(1, name);
        for (const feature of features) {
          layer.writeMessage(
            2,
            (f, out) => {
              if (f.shape.id !== undefined) out.writeVarintField(1, f.shape.id);
              out.writePackedVarint(2, f.tags);
              out.writeVarintField(3, f.shape.type);
              out.writePackedVarint(4, f.geometry);
            },
            feature,
          );
        }
        for (const key of keys) layer.writeStringField(3, key);
        for (const value of values) {
          layer.writeMessage(
            4,
            (v, out) => {
              if (typeof v === 'string') out.writeStringField(1, v);
              else if (typeof v === 'boolean') out.writeBooleanField(7, v);
              else out.writeDoubleField(3, v);
            },
            value,
          );
        }
        layer.writeVarintField(5, 4096);
      },
      null,
    );
  }
  return tile.finish();
}

const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
  [x0, y0],
];

// Two neighbouring zoom-14 tiles just north of the equator; the test area
// straddles the edge between them. One tile unit is about 0.6 m here.
const Z = 14;
const TX = 8192;
const TY = 8191;
const N = 2 ** Z;
const lonAt = (tileX: number, u: number) => ((tileX + u / 4096) / N) * 360 - 180;
const latAt = (u: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (TY + u / 4096)) / N))) * 180) / Math.PI;
// 400 units either side of the shared edge, 800 units tall.
const bbox = { west: lonAt(TX, 3696), east: lonAt(TX + 1, 400), north: latAt(1600), south: latAt(2400) };
const scale = 1;
const { w, h } = gridSize(bbox, scale);
const grid = { bbox, w, h, scale };

function testTiles(): RawTile[] {
  const westTile = encodeTile({
    water: [
      { type: 3, parts: [rect(3696, 1600, 3800, 2400)], props: { class: 'ocean' } },
      { type: 3, parts: [rect(3696, 1600, 3760, 2400)], props: { class: 'river' }, id: 7 },
      { type: 3, parts: [rect(3900, 2200, 3990, 2300)], props: { class: 'lake' }, id: 8 },
    ],
    landcover: [{ type: 3, parts: [rect(3820, 1620, 3900, 1700)], props: { class: 'wood', subclass: 'forest' }, id: 9 }],
    transportation: [
      {
        type: 2,
        parts: [
          [
            [3850, 2000],
            [4160, 2000],
          ],
        ],
        props: { class: 'minor' },
      },
      {
        type: 2,
        parts: [
          [
            [3880, 2250],
            [4010, 2250],
          ],
        ],
        props: { class: 'minor', brunnel: 'bridge' },
      },
      {
        type: 2,
        parts: [
          [
            [3850, 2100],
            [4000, 2100],
          ],
        ],
        props: { class: 'primary', brunnel: 'tunnel' },
      },
    ],
    building: [
      // Everything 9 m tall in this tile: a house on its own and the west half of one cut by the tile edge.
      { type: 3, parts: [rect(3900, 1750, 3930, 1780), rect(4060, 1750, 4160, 1790)], props: { render_height: 9, render_min_height: 0 }, id: 100 },
      { type: 3, parts: [rect(3950, 1850, 3980, 1880)], props: { render_height: 5, render_min_height: 0 }, id: 101 },
      { type: 3, parts: [rect(3990, 1850, 4020, 1880)], props: { render_height: 5, render_min_height: 0, hide_3d: true }, id: 102 },
    ],
  });
  const eastTile = encodeTile({
    transportation: [
      {
        type: 2,
        parts: [
          [
            [-64, 2000],
            [400, 2000],
          ],
        ],
        props: { class: 'minor' },
      },
    ],
    building: [{ type: 3, parts: [rect(-64, 1750, 40, 1790)], props: { render_height: 9, render_min_height: 0 }, id: 200 }],
  });
  return [
    { z: Z, x: TX, y: TY, data: westTile },
    { z: Z, x: TX + 1, y: TY, data: eastTile },
  ];
}

describe('map tiles', () => {
  it('asks for coarser tiles when the area is large', () => {
    expect(pickTileZoom(bbox, 1)).toBe(14);
    expect(pickTileZoom(bbox, 5)).toBe(13);
    expect(pickTileZoom({ west: 0, south: 0, east: 0.2, north: 0.2 }, 10)).toBe(12);
    // 0.2 degrees is ten zoom-14 tiles across; too many to download.
    expect(pickTileZoom({ west: 0, south: 0, east: 0.2, north: 0.2 }, 1)).toBeLessThan(14);
  });

  it('turns tile layers into the same features as OpenStreetMap data', () => {
    const f = parseTiles(testTiles(), grid);
    const classes = f.areas.map((a) => a.cls);
    expect(classes).toContain(S.FOREST);
    expect(classes).toContain(S.WATER);
    // The sea is painted after every other water so that it wins where both are drawn.
    expect(classes[classes.length - 1]).toBe(S.SEA);
    expect(f.bridges).toHaveLength(1);
    // The tunnel is left out; the road arrives once from each tile.
    expect(f.lines).toHaveLength(2);
    expect(f.lines.every((l) => l.cls === S.ROAD)).toBe(true);
    // 646 tile units of road and 130 of bridge inside the area, counted once although the tiles overlap.
    const metersPerUnit = (40075016.7 / N / 4096) * Math.cos((latAt(2000) * Math.PI) / 180);
    expect(f.roadMeters).toBeGreaterThan(776 * metersPerUnit * 0.97);
    expect(f.roadMeters).toBeLessThan(776 * metersPerUnit * 1.03);
    // The hidden building part is skipped.
    expect(f.buildings).toHaveLength(3);
    expect(f.buildings.every((b) => b.merge && b.kind === 'auto')).toBe(true);
    expect(f.buildings.map((b) => b.heightM).sort()).toEqual([0, 9, 9]);
  });

  it('builds a world from tiles alone, mending buildings cut by a tile edge', () => {
    const elevation = new Float32Array(w * h).fill(120);
    const world = generateWorld({ bbox, scale, name: 'Tiles', gameMode: 'creative' }, { elevation, osm: null, tiles: testTiles() });
    expect(world.stats.mapSource).toBe('tiles');
    expect(world.stats.hasMapData).toBe(true);
    // Lone house, the house across the edge (two pieces, one building) and the one of unknown height.
    expect(world.stats.buildings).toBe(3);
    expect(world.stats.roadKm).toBeGreaterThan(0.3);
  });

  it('prefers OpenStreetMap data when both are given and says when there is neither', () => {
    const elevation = new Float32Array(w * h).fill(120);
    const both = generateWorld({ bbox, scale, name: 'Both', gameMode: 'creative' }, { elevation, osm: [], tiles: testTiles() });
    expect(both.stats.mapSource).toBe('osm');
    expect(both.stats.buildings).toBe(0);
    const none = generateWorld({ bbox, scale, name: 'None', gameMode: 'creative' }, { elevation, osm: null, tiles: null });
    expect(none.stats.mapSource).toBe('none');
    expect(none.stats.hasMapData).toBe(false);
  });
});

describe('bridges', () => {
  /** Flat land at y 70 with a 40-wide channel, water at y 62, running north to south. */
  function channel(): WorldModel {
    const m = new WorldModel(100, 40, 1);
    m.ground.fill(70);
    for (let z = 0; z < m.h; z++) {
      for (let x = 30; x < 70; x++) {
        const i = z * m.w + x;
        m.ground[i] = 58;
        m.waterTop[i] = 62;
        m.surf[i] = S.WATER;
      }
    }
    return m;
  }
  const road = (pts: number[]): LineFeature => ({ cls: S.ROAD, width: 3, pts: new Float32Array(pts), bridge: true, variant: 0 });
  /** y of the deck at each x along the row z = 20, or null where there is none. */
  function deckRow(m: WorldModel): (number | null)[] {
    const row: (number | null)[] = new Array(m.w).fill(null);
    for (const [key, list] of m.voxels) {
      const cx = key % m.chunksX;
      const cz = (key / m.chunksX) | 0;
      for (const v of list) {
        if ((v & 0xfff) !== B.STONE) continue;
        const x = cx * 16 + ((v >> 12) & 15);
        const z = cz * 16 + ((v >> 16) & 15);
        if (z === 20) row[x] = (v >>> 20) + B.MIN_Y;
      }
    }
    return row;
  }

  it('keeps a bridge made of two ways level where they meet over water', () => {
    const m = channel();
    buildBridges(m, [road([10.5, 20.5, 50.5, 20.5]), road([50.5, 20.5, 90.5, 20.5])]);
    const row = deckRow(m);
    for (let x = 30; x < 70; x++) expect(row[x]).toBe(70);
    // On the banks it is ordinary road, not a deck.
    expect(row[15]).toBeNull();
    expect(m.surf[20 * m.w + 15]).toBe(S.ROAD);
  });

  it('does the same for pieces that overlap, as tiles deliver them', () => {
    const m = channel();
    buildBridges(m, [road([10.5, 20.5, 58.5, 20.5]), road([42.5, 20.5, 90.5, 20.5])]);
    const row = deckRow(m);
    for (let x = 30; x < 70; x++) expect(row[x]).toBe(70);
  });

  it('ramps between banks of different height and clears the water', () => {
    const m = channel();
    for (let z = 0; z < m.h; z++) for (let x = 70; x < m.w; x++) m.ground[z * m.w + x] = 80;
    buildBridges(m, [road([20.5, 20.5, 80.5, 20.5])]);
    const row = deckRow(m);
    expect(row[30]).toBeGreaterThanOrEqual(70);
    expect(row[69]).toBeLessThanOrEqual(80);
    for (let x = 31; x < 70; x++) {
      expect(row[x]!).toBeGreaterThanOrEqual(row[x - 1]!);
      expect(row[x]! - row[x - 1]!).toBeLessThanOrEqual(1);
      expect(row[x]!).toBeGreaterThanOrEqual(m.waterTop[20 * m.w + x] + 2);
    }
    expect(m.waterTop[20 * m.w + 50]).not.toBe(NO_WATER);
  });
});

describe('bridges as structures', () => {
  /** A river 200 wide between banks at 70, the water 12 below them. */
  function river() {
    const m = new WorldModel(260, 60, 1);
    m.ground.fill(70);
    for (let z = 0; z < m.h; z++) {
      for (let x = 30; x < 230; x++) {
        const i = z * m.w + x;
        m.ground[i] = 52;
        m.waterTop[i] = 58;
        m.surf[i] = S.WATER;
      }
    }
    return m;
  }
  const way = (cls: number, width: number, z: number, structure?: LineFeature['structure']): LineFeature => ({
    cls,
    width,
    pts: new Float32Array([10.5, z, 250.5, z]),
    bridge: true,
    variant: 0,
    structure,
  });
  /** Every extra block of the world as name -> list of [x, y, z]. */
  function blocks(m: WorldModel) {
    const out = new Map<string, [number, number, number][]>();
    for (const [key, list] of m.voxels) {
      const cx = key % m.chunksX;
      const cz = (key / m.chunksX) | 0;
      for (const v of list) {
        const name = B.BLOCKS[v & 0xfff].name.replace('minecraft:', '');
        if (!out.has(name)) out.set(name, []);
        out.get(name)!.push([cx * 16 + ((v >> 12) & 15), (v >>> 20) + B.MIN_Y, cz * 16 + ((v >> 16) & 15)]);
      }
    }
    return out;
  }

  it('carries one deck across the gap between two tracks when the bridge is mapped as a whole', () => {
    const tracks = [way(S.RAIL, 4, 20.5), way(S.RAIL, 4, 32.5)];
    const apart = river();
    buildBridges(apart, tracks);
    const whole = river();
    buildBridges(whole, tracks, [{ rings: [new Float32Array([10, 18, 250, 18, 250, 35, 10, 35, 10, 18])] }]);
    const deckAt = (m: WorldModel, x: number, z: number) => [...blocks(m).values()].flat().some(([bx, by, bz]) => bx === x && bz === z && by === 70);
    expect(deckAt(apart, 120, 26)).toBe(false);
    expect(deckAt(whole, 120, 26)).toBe(true);
    // Parapets run along the outer edges only, joined into a line.
    const bars = blocks(whole)
      .get('iron_bars')!
      .filter(([x, y]) => x === 120 && y === 71);
    expect(bars.map(([, , z]) => z).sort((a, b) => a - b)).toEqual([18, 34]);
    const voxel = [...whole.voxels.values()].flat().find((v) => B.BLOCKS[v & 0xfff].name === 'minecraft:iron_bars' && B.BLOCKS[v & 0xfff].props!.east === 'true');
    expect(voxel).toBeDefined();
  });

  it('stands a long bridge on piers and a short one on its banks alone', () => {
    const long = river();
    buildBridges(long, [way(S.ROAD, 7, 30.5)]);
    const piers = new Set(
      blocks(long)
        .get('stone_bricks')!
        .filter(([, y]) => y === 60)
        .map(([x]) => x),
    );
    // 240 long: seven or eight spans, so six or seven piers, each two or three cells thick.
    expect(piers.size).toBeGreaterThanOrEqual(10);
    expect(piers.size).toBeLessThanOrEqual(24);
    const short = new WorldModel(60, 40, 1);
    short.ground.fill(70);
    for (let z = 0; z < 40; z++) for (let x = 25; x < 35; x++) short.ground[z * 60 + x] = 60;
    buildBridges(short, [{ cls: S.PATH, width: 2, pts: new Float32Array([10.5, 20.5, 50.5, 20.5]), bridge: true, variant: 0 }]);
    expect(blocks(short).has('stone_bricks')).toBe(false);
    // A footbridge of planks with a wooden rail.
    expect(blocks(short).has('oak_planks')).toBe(true);
    expect(blocks(short).has('oak_fence')).toBe(true);
  });

  it('builds what is mapped: arches under a high deck, towers and cables over a suspension bridge', () => {
    // (The river here is 18 below the deck: room for arches under it.)
    const arched = river();
    for (let i = 0; i < arched.n; i++) if (arched.waterTop[i] !== NO_WATER) arched.waterTop[i] = 53;
    buildBridges(arched, [way(S.ROAD, 7, 30.5, 'arch')]);
    const stone = blocks(arched).get('stone_bricks')!;
    // Thick over the piers, thin at the crown: the stone under the deck reaches further down near a pier.
    const depthAt = (x: number) => 70 - Math.min(...stone.filter(([bx, , bz]) => bx === x && bz === 30).map(([, y]) => y));
    const depths = Array.from({ length: 200 }, (_, k) => depthAt(30 + k));
    expect(Math.max(...depths)).toBeGreaterThanOrEqual(10);
    expect(Math.min(...depths)).toBeLessThanOrEqual(2);

    // Low over the water the arches stand above the deck instead, in far longer spans.
    const low = river();
    buildBridges(low, [way(S.RAIL, 6, 30.5)], [{ rings: [new Float32Array([10, 26, 250, 26, 250, 35, 10, 35, 10, 26])], structure: 'arch' }]);
    const steel = blocks(low).get('light_gray_concrete')!;
    expect(Math.max(...steel.map(([, y]) => y))).toBeGreaterThanOrEqual(70 + 15);
    expect(new Set(steel.map(([, , z]) => z)).size).toBe(2);

    const hung = river();
    buildBridges(hung, [way(S.ROAD, 9, 30.5, 'suspension')]);
    const tops = blocks(hung).get('stone_bricks')!;
    // Two towers well above the deck, near a quarter and three quarters of the way across.
    const tall = new Set(tops.filter(([, y]) => y >= 80).map(([x]) => x));
    expect([...tall].some((x) => x > 60 && x < 90)).toBe(true);
    expect([...tall].some((x) => x > 170 && x < 200)).toBe(true);
    expect([...tall].some((x) => x > 100 && x < 160)).toBe(false);
    // The cable sags between them: lowest in the middle.
    const cable = blocks(hung).get('light_gray_concrete')!;
    const heightAt = (x: number) => Math.max(...cable.filter(([bx]) => bx === x).map(([, y]) => y));
    expect(heightAt(130)).toBeLessThan(heightAt(100));
    expect(heightAt(130)).toBeLessThan(heightAt(160));
  });
});

describe('Overture buildings', () => {
  const osmSource = { '@geometry_source': 'OpenStreetMap', is_underground: false };
  const traced = { '@geometry_source': 'Google Open Buildings', is_underground: false };
  function overtureTiles(): RawTile[] {
    const west = encodeTile({
      building: [
        { type: 3, parts: [rect(3800, 1700, 3840, 1740)], props: { ...osmSource, id: 'a', class: 'house', height: 9.5, roof_shape: 'hipped' } },
        { type: 3, parts: [rect(3800, 1900, 3850, 1950)], props: { ...traced, id: 'b', height: 4 } },
        // Cut by the tile edge: it reaches the rim of the tile's margin.
        { type: 3, parts: [rect(4000, 2100, 4160, 2160)], props: { ...traced, id: 'c' } },
        // Near the edge, so whole in both tiles.
        { type: 3, parts: [rect(4070, 1800, 4120, 1840)], props: { ...traced, id: 'd', subtype: 'religious', num_floors: 2, facade_color: '#ffffff', roof_material: 'copper' } },
        { type: 3, parts: [rect(3700, 2300, 3740, 2340)], props: { ...osmSource, id: 'e', is_underground: true } },
        // Mapped by hand according to Overture, but not in the OpenStreetMap data of the tests.
        { type: 3, parts: [rect(3900, 2300, 3940, 2340)], props: { ...osmSource, id: 'f', class: 'garage' } },
      ],
      building_part: [{ type: 3, parts: [rect(3800, 1700, 3820, 1740)], props: { ...osmSource, id: 'p', building_id: 'a', height: 20, min_height: 9, roof_shape: 'pyramidal' } }],
    });
    const east = encodeTile({
      building: [
        { type: 3, parts: [rect(-64, 2100, 100, 2160)], props: { ...traced, id: 'c' } },
        { type: 3, parts: [rect(-26, 1800, 24, 1840)], props: { ...traced, id: 'd', subtype: 'religious', num_floors: 2, facade_color: '#ffffff', roof_material: 'copper' } },
      ],
    });
    return [
      { z: Z, x: TX, y: TY, data: west },
      { z: Z, x: TX + 1, y: TY, data: east },
    ];
  }

  it('reads buildings, their parts and what is known about them', () => {
    const buildings = parseOverture(overtureTiles(), grid);
    // The underground one is left out; the two near the edge arrive once each.
    expect(buildings).toHaveLength(6);
    const [a, b, c, d, f, p] = buildings;
    expect(a).toMatchObject({ kind: 'house', heightM: 9.5, roofShape: ROOF.HIPPED, traced: false, part: false });
    expect(b).toMatchObject({ kind: 'auto', heightM: 4, traced: true });
    expect(c.pieces).toHaveLength(1);
    expect(d.pieces).toBeUndefined();
    expect(d).toMatchObject({ kind: 'religious', levels: 2, traced: true });
    expect(B.BLOCKS[d.wall!].name).toBe('minecraft:quartz_block');
    expect(B.BLOCKS[d.roof!].name).toBe('minecraft:oxidized_cut_copper');
    expect(f.kind).toBe('small');
    expect(p).toMatchObject({ part: true, heightM: 20, minHeightM: 9, roofShape: ROOF.PYRAMIDAL });
  });

  it('stands in for the coarse buildings of the map tiles', () => {
    const elevation = new Float32Array(w * h).fill(120);
    const world = generateWorld({ bbox, scale, name: 'Overture', gameMode: 'creative' }, { elevation, osm: null, tiles: testTiles(), overture: overtureTiles() });
    expect(world.stats.mapSource).toBe('tiles');
    // a with its part, b, c in two pieces, d, f.
    expect(world.stats.buildings).toBe(5);
  });

  it('fills gaps beside OpenStreetMap: unmapped buildings and untagged heights', () => {
    const elevation = new Float32Array(w * h).fill(120);
    const at = (u: number, v: number) => ({ lon: lonAt(TX, u), lat: latAt(v) });
    const house = {
      type: 'way' as const,
      id: 1,
      tags: { building: 'house', 'roof:shape': 'flat' },
      geometry: [at(3800, 1700), at(3840, 1700), at(3840, 1740), at(3800, 1740), at(3800, 1700)],
    };
    const alone = generateWorld({ bbox, scale, name: 'Osm', gameMode: 'creative' }, { elevation, osm: [house], tiles: null });
    const both = generateWorld({ bbox, scale, name: 'Both', gameMode: 'creative' }, { elevation, osm: [house], tiles: null, overture: overtureTiles() });
    expect(alone.stats.buildings).toBe(1);
    // The house itself, plus the three traced from imagery. The one Overture
    // has from OpenStreetMap, but OpenStreetMap no longer has, stays out.
    expect(both.stats.buildings).toBe(4);
  });

  it('builds the land round the area from the tiles and every building the second source has', () => {
    // The same ground twice: once asked for as a whole, once as its middle with the rest as surrounding land.
    const ring = 120;
    const core = expandBbox(bbox, -ring * scale);
    const inputs = { elevation: new Float32Array(w * h).fill(120), osm: [], tiles: testTiles(), overture: overtureTiles() };
    expect(gridSize(expandBbox(core, ring * scale), scale)).toEqual({ w, h });
    const whole = generateWorld({ bbox, scale, name: 'Whole', gameMode: 'creative' }, inputs);
    const ringed = generateWorld({ bbox: core, scale, name: 'Ringed', gameMode: 'creative', ring }, inputs);
    // OpenStreetMap answered for the area and had nothing: only what was traced from imagery is built.
    expect(whole.stats.buildings).toBe(3);
    expect(whole.stats.ring).toBe(0);
    // Round the area nobody asked it, so there every building counts, and the roads of the tiles are laid.
    expect(ringed.stats.buildings).toBeGreaterThan(whole.stats.buildings);
    expect(ringed.stats.ring).toBe(ring);
    expect(ringed.stats.widthBlocks).toBe(w - 2 * ring);
    expect(ringed.stats.heightBlocks).toBe(h - 2 * ring);
    expect(ringed.stats.area.west).toBeCloseTo(bbox.west, 6);
    expect(ringed.stats.chunks).toBe(whole.stats.chunks);
    expect(ringed.stats.mapSource).toBe('osm');
  });

  it('finds the newest release and falls back on a known one', async () => {
    const real = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            links: [
              { rel: 'self', href: 'https://stac.overturemaps.org/catalog.json' },
              { rel: 'child', href: 'https://stac.overturemaps.org/2026-11-18.0/catalog.json' },
              { rel: 'child', href: 'https://stac.overturemaps.org/2027-01-20.1/catalog.json' },
              { rel: 'child', href: 'https://stac.overturemaps.org/2026-12-16.0/catalog.json' },
            ],
          }),
        )) as typeof fetch;
      expect(await latestRelease()).toBe('2027-01-20.1');
    } finally {
      globalThis.fetch = real;
    }
  });

  it('tries the next address when one has gone away', async () => {
    const real = globalThis.fetch;
    const asked: string[] = [];
    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('catalog.json')) return new Response(JSON.stringify({ latest: '2026-12-16.0' }));
        asked.push(new URL(url).host);
        return new Response('gone', { status: 410 });
      }) as typeof fetch;
      await expect(fetchOverture({ west: 9.94, south: 51.53, east: 9.95, north: 51.54 })).rejects.toThrow();
      expect(new Set(asked).size).toBe(2);
      expect(asked[0]).toContain('amazonaws.com');
      expect(asked[asked.length - 1]).toBe('tiles.overturemaps.org');
    } finally {
      globalThis.fetch = real;
    }
  });
});
