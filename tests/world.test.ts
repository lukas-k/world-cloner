import { unzipSync, unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { BLOCKS, STONE_BRICKS } from '../src/gen/blocks';
import { placeBuildings, placeDoors, ROOF_SHAPE, roofAt, writeBuildingColumn } from '../src/gen/buildings';
import { buildQuery } from '../src/gen/osm';
import { type BarrierFeature, type BuildingFeature, type LineFeature, type OsmElement, parseLength, parseOsm, ROOF, S } from '../src/gen/features';
import { generateWorld, safeFolderName } from '../src/gen/generate';
import { decorateFacades } from '../src/gen/facade';
import { type Look, lookAt } from '../src/gen/look';
import { WorldModel } from '../src/gen/model';
import { parseColour, roofBlock, wallBlock } from '../src/gen/palette';
import { type NbtValue, readNbt } from '../src/gen/nbt';
import { drawLine, fillPolygon } from '../src/gen/raster';
import { readRegionChunk } from '../src/gen/region';
import { placeStreetFurniture, raiseBarriers } from '../src/gen/structures';
import { cropOf, fieldRoll, topBlock } from '../src/gen/materials';
import { fitVertical, levelRoads, markSea, paintSurface, treeLine } from '../src/gen/terrain';
import { bboxAround, bboxSizeMeters, finestScaleFor, fitsScale, gridSize, metersPerDegree } from '../src/lib/geo';
import { decodeSection } from './format.test';

type Compound = { [key: string]: NbtValue };

function paint(rings: number[][], w: number, h: number): string[] {
  const grid = Array.from({ length: h }, () => new Array(w).fill('.'));
  fillPolygon(
    rings.map((r) => new Float32Array(r)),
    w,
    h,
    (x0, x1, z) => {
      for (let x = x0; x <= x1; x++) grid[z][x] = '#';
    },
  );
  return grid.map((row) => row.join(''));
}

describe('rasterisers', () => {
  it('fills cells whose centre is inside, leaving holes open', () => {
    const outer = [1, 1, 7, 1, 7, 6, 1, 6, 1, 1];
    const hole = [3, 3, 5, 3, 5, 5, 3, 5, 3, 3];
    expect(paint([outer, hole], 8, 7)).toEqual(['........', '.######.', '.######.', '.##..##.', '.##..##.', '.######.', '........']);
  });

  it('fills a polygon whose outline arrives in pieces', () => {
    // The same square as two open halves, as multipolygon members come.
    expect(
      paint(
        [
          [1, 1, 4, 1, 4, 4],
          [4, 4, 1, 4, 1, 1],
        ],
        5,
        5,
      ),
    ).toEqual(['.....', '.###.', '.###.', '.###.', '.....']);
  });

  it('clips to the grid', () => {
    expect(paint([[-5, -5, 2, -5, 2, 2, -5, 2, -5, -5]], 4, 4)).toEqual(['##..', '##..', '....', '....']);
  });

  it('draws thin lines without gaps and wide lines as a band', () => {
    const thin = new Set<string>();
    drawLine(new Float32Array([0.5, 0.5, 9.5, 4.5]), 1, 10, 10, (x, z) => thin.add(`${x},${z}`));
    for (let x = 0; x <= 9; x++) expect([...thin].some((c) => c.startsWith(`${x},`))).toBe(true);
    const wide = new Set<string>();
    drawLine(new Float32Array([0, 5, 10, 5]), 4, 10, 10, (x, z) => wide.add(`${x},${z}`));
    expect([3, 4, 5, 6].every((z) => wide.has(`5,${z}`))).toBe(true);
    expect(wide.has('5,2') || wide.has('5,7')).toBe(false);
  });
});

describe('sea', () => {
  it('floods the side to the right of a coastline', () => {
    const m = new WorldModel(20, 20, 1);
    // Coast running west to east through the middle: land is north (left), sea south.
    markSea(m, [new Float32Array([-2, 10.5, 22, 10.5])]);
    expect(m.surf[3 * 20 + 5]).toBe(S.DEFAULT);
    expect(m.surf[15 * 20 + 5]).toBe(S.SEA);
  });

  it('keeps an island dry and its surroundings wet', () => {
    const m = new WorldModel(30, 30, 1);
    // Counter-clockwise on the map (clockwise in grid space, z down) keeps land on the left.
    markSea(m, [new Float32Array([10, 10, 10, 20, 20, 20, 20, 10, 10, 10])]);
    expect(m.surf[15 * 30 + 15]).toBe(S.DEFAULT);
    expect(m.surf[2 * 30 + 2]).toBe(S.SEA);
  });
});

describe('vertical fit', () => {
  it('keeps true scale for gentle terrain and squeezes mountains into the build height', () => {
    const flat = new WorldModel(4, 4, 1);
    flat.elev.set([100, 110, 120, 130]);
    const a = fitVertical(flat, 20);
    expect(a.metersPerBlock).toBe(1);
    expect(a.baseY).toBe(64);

    const alp = new WorldModel(4, 4, 5);
    alp.elev.fill(1500);
    alp.elev[0] = 4400;
    const b = fitVertical(alp, 0);
    expect(b.metersPerBlock).toBeGreaterThan(5);
    expect(b.baseY + (4400 - 1500) / b.metersPerBlock).toBeLessThanOrEqual(319 - 16);
  });

  it('puts the tree line lower towards the poles', () => {
    expect(treeLine(0)).toBeGreaterThan(treeLine(46));
    expect(treeLine(46)).toBeGreaterThan(2000);
    expect(treeLine(69)).toBeLessThan(500);
  });
});

describe('geo', () => {
  it('measures boxes in metres', () => {
    const box = bboxAround({ lng: 9.93, lat: 51.53 }, 1000, 500);
    const size = bboxSizeMeters(box);
    expect(size.width).toBeCloseTo(1000, 3);
    expect(size.height).toBeCloseTo(500, 3);
    expect(gridSize(box, 2)).toEqual({ w: 500, h: 250 });
    expect(metersPerDegree(0).lon).toBeCloseTo(111319, -1);
  });

  it('picks the finest scale that fits', () => {
    expect(finestScaleFor(bboxAround({ lng: 0, lat: 45 }, 1500, 900))).toBe(1);
    expect(finestScaleFor(bboxAround({ lng: 0, lat: 45 }, 2048, 2048))).toBe(1);
    expect(finestScaleFor(bboxAround({ lng: 0, lat: 45 }, 3000, 900))).toBe(2);
    expect(finestScaleFor(bboxAround({ lng: 0, lat: 45 }, 18000, 9000))).toBe(10);
    expect(finestScaleFor(bboxAround({ lng: 0, lat: 45 }, 30000, 9000))).toBeNull();
    expect(fitsScale(bboxAround({ lng: 0, lat: 45 }, 5000, 100), 2)).toBe(false);
  });
});

describe('map features', () => {
  const grid = { bbox: { west: 0, south: 0, east: 0.001, north: 0.001 }, w: 100, h: 100, scale: 1 };
  const square = (lon: number, lat: number, d: number) => [
    { lon, lat },
    { lon: lon + d, lat },
    { lon: lon + d, lat: lat + d },
    { lon, lat: lat + d },
    { lon, lat },
  ];

  it('sorts tags into buildings, roads, bridges, water and land cover', () => {
    const elements: OsmElement[] = [
      { type: 'way', id: 1, tags: { building: 'house', 'building:levels': '2' }, geometry: square(0.0001, 0.0001, 0.0001) },
      {
        type: 'way',
        id: 2,
        tags: { highway: 'residential' },
        geometry: [
          { lon: 0, lat: 0.0005 },
          { lon: 0.001, lat: 0.0005 },
        ],
      },
      {
        type: 'way',
        id: 3,
        tags: { highway: 'primary', bridge: 'yes' },
        geometry: [
          { lon: 0, lat: 0.0006 },
          { lon: 0.001, lat: 0.0006 },
        ],
      },
      {
        type: 'way',
        id: 4,
        tags: { highway: 'footway', tunnel: 'yes' },
        geometry: [
          { lon: 0, lat: 0.0007 },
          { lon: 0.001, lat: 0.0007 },
        ],
      },
      { type: 'way', id: 5, tags: { natural: 'water' }, geometry: square(0.0005, 0.0001, 0.0002) },
      { type: 'way', id: 6, tags: { landuse: 'forest', leaf_type: 'needleleaved' }, geometry: square(0.0005, 0.0007, 0.0002) },
      {
        type: 'way',
        id: 7,
        tags: { waterway: 'stream' },
        geometry: [
          { lon: 0, lat: 0.0002 },
          { lon: 0.0004, lat: 0.0003 },
        ],
      },
      { type: 'node', id: 8, tags: { natural: 'tree' }, lon: 0.0005, lat: 0.0005 },
      {
        type: 'way',
        id: 9,
        tags: { natural: 'coastline' },
        geometry: [
          { lon: 0, lat: 0 },
          { lon: 0.001, lat: 0 },
        ],
      },
      {
        type: 'relation',
        id: 10,
        tags: { type: 'multipolygon', building: 'apartments', height: '30' },
        members: [{ type: 'way', role: 'outer', geometry: square(0.0007, 0.0003, 0.0002) }],
      },
    ];
    const f = parseOsm(elements, grid);
    expect(f.buildings.map((b) => [b.kind, b.heightM, b.levels])).toEqual([
      ['house', 0, 2],
      ['apartments', 30, 0],
    ]);
    expect(f.lines).toHaveLength(1);
    expect(f.lines[0].cls).toBe(S.ROAD);
    expect(f.lines[0].width).toBe(5);
    expect(f.bridges).toHaveLength(1);
    expect(f.waterLines).toHaveLength(1);
    expect(f.areas.map((a) => a.cls)).toEqual([S.FOREST, S.WATER]);
    expect(f.trees).toHaveLength(1);
    expect(f.coast).toHaveLength(1);
    expect(f.roadMeters).toBeGreaterThan(190);
    // North is up on the map and z grows south.
    expect(f.trees[0].z).toBeCloseTo(50, 3);
    expect(Array.from(f.buildings[0].rings[0].slice(0, 2))).toEqual([10, 90]);
  });

  it('asks for less detail at landscape scales', () => {
    const box = { west: 9, south: 51, east: 9.1, north: 51.1 };
    expect(buildQuery(box, 1)).toContain('way["building"]');
    expect(buildQuery(box, 10)).not.toContain('building');
    expect(buildQuery(box, 10)).toContain('[bbox:51.000000,9.000000,51.100000,9.100000]');
  });
});

describe('generateWorld', () => {
  const bbox = bboxAround({ lng: 10, lat: 50 }, 80, 64);
  const { w, h } = gridSize(bbox, 1);
  const lonAt = (x: number) => bbox.west + (x / w) * (bbox.east - bbox.west);
  const latAt = (z: number) => bbox.north - (z / h) * (bbox.north - bbox.south);
  const rect = (x0: number, z0: number, x1: number, z1: number) =>
    [
      [x0, z0],
      [x1, z0],
      [x1, z1],
      [x0, z1],
      [x0, z0],
    ].map(([x, z]) => ({ lon: lonAt(x), lat: latAt(z) }));

  const osm: OsmElement[] = [
    { type: 'way', id: 11, tags: { building: 'apartments', height: '12', 'roof:shape': 'flat' }, geometry: rect(10, 10, 22, 20) },
    {
      type: 'way',
      id: 12,
      tags: { highway: 'residential' },
      geometry: [
        { lon: lonAt(0), lat: latAt(40.5) },
        { lon: lonAt(80), lat: latAt(40.5) },
      ],
    },
    { type: 'way', id: 13, tags: { natural: 'water' }, geometry: rect(50, 5, 70, 25) },
  ];
  const elevation = new Float32Array(w * h).fill(200);
  const result = generateWorld({ bbox, scale: 1, name: 'Test: Ort/1', gameMode: 'survival' }, { elevation, osm });
  const files = unzipSync(result.zip);

  const blockAt = (wx: number, y: number, wz: number): string => {
    const cx = wx >> 4;
    const cz = wz >> 4;
    const region = files[`${result.folderName}/region/r.${cx >> 5}.${cz >> 5}.mca`];
    const chunk = readNbt(unzlibSync(readRegionChunk(region, cx, cz)!)).value;
    const section = (chunk.sections as Compound[]).find((s) => s.Y === y >> 4)!;
    return decodeSection(section)[((y & 15) << 8) | ((wz & 15) << 4) | (wx & 15)];
  };
  // Grid (0,0) sits at a chunk corner north-west of the origin.
  const ox = -16 * Math.ceil(w / 32);
  const oz = -16 * Math.ceil(h / 32);

  it('packs a world folder with everything Minecraft needs', () => {
    expect(w).toBe(80);
    expect(h).toBe(64);
    expect(result.folderName).toBe('Test Ort 1');
    expect(result.fileName).toBe('Test_Ort_1.zip');
    const names = Object.keys(files).filter((n) => !n.endsWith('/'));
    expect(names).toContain('Test Ort 1/level.dat');
    expect(names).toContain('Test Ort 1/icon.png');
    expect(names.filter((n) => n.endsWith('.mca')).length).toBeGreaterThan(0);
    expect(result.stats.chunks).toBe(5 * 4);
    expect(result.stats.buildings).toBe(1);
    expect(result.preview.width).toBe(80);
  });

  it('builds terrain from bedrock up to grass at the fitted height', () => {
    expect(blockAt(ox + 40, -64, oz + 55)).toBe('minecraft:bedrock');
    expect(blockAt(ox + 40, -10, oz + 55)).toBe('minecraft:deepslate');
    expect(blockAt(ox + 40, 30, oz + 55)).toBe('minecraft:stone');
    expect(blockAt(ox + 40, 63, oz + 55)).toBe('minecraft:dirt');
    expect(blockAt(ox + 40, 64, oz + 55)).toBe('minecraft:grass_block');
    expect(blockAt(ox + 40, 70, oz + 55)).toBe('minecraft:air');
  });

  it('paves the road, fills the lake and raises the building', () => {
    expect(blockAt(ox + 30, 64, oz + 40)).toBe('minecraft:stone');
    expect(blockAt(ox + 60, 63, oz + 15)).toBe('minecraft:water');
    expect(blockAt(ox + 60, 64, oz + 15)).toBe('minecraft:air');
    // Wall at the footprint edge, rooms inside, roof 12 blocks up.
    expect(blockAt(ox + 10, 64, oz + 10)).toBe('minecraft:smooth_stone');
    expect(blockAt(ox + 10, 65, oz + 10)).not.toBe('minecraft:air');
    expect(blockAt(ox + 16, 66, oz + 15)).toBe('minecraft:air');
    // A floor between the storeys.
    expect(blockAt(ox + 16, 67, oz + 15)).toBe('minecraft:smooth_stone');
    expect(blockAt(ox + 16, 76, oz + 15)).not.toBe('minecraft:air');
    expect(blockAt(ox + 16, 79, oz + 15)).toBe('minecraft:air');
  });

  it('spawns the player on open ground', () => {
    const { spawn } = result.stats;
    expect(blockAt(spawn.x, spawn.y, spawn.z)).toBe('minecraft:air');
    expect(blockAt(spawn.x, spawn.y - 1, spawn.z)).not.toBe('minecraft:air');
  });

  it('leaves columns outside the area empty', () => {
    // 80 wide: the last chunk column exists and is solid; nothing is generated beyond the grid.
    expect(blockAt(ox + 79, 64, oz + 55)).toBe('minecraft:grass_block');
    expect(files[`${result.folderName}/region/r.1.0.mca`]).toBeUndefined();
  });

  it('still makes a terrain-only world when map data is missing', () => {
    const bare = generateWorld({ bbox, scale: 1, name: '', gameMode: 'creative' }, { elevation, osm: null });
    expect(bare.stats.hasMapData).toBe(false);
    expect(bare.folderName).toBe('Real World');
  });
});

describe('safeFolderName', () => {
  it('keeps names usable on every file system', () => {
    expect(safeFolderName('Göttingen: Altstadt')).toBe('Gottingen Altstadt');
    expect(safeFolderName('  ../..  ')).toBe('Real World');
    expect(safeFolderName('a'.repeat(80))).toHaveLength(48);
  });
});

describe('despike', () => {
  it('removes towers and trenches from flat ground but keeps a real mountain', async () => {
    const { despike } = await import('../src/gen/terrain');
    const w = 256;
    const h = 256;
    const flat = new Float32Array(w * h).fill(10);
    for (let z = 100; z < 120; z++) for (let x = 100; x < 120; x++) flat[z * w + x] = 90; // a lidar tower
    for (let z = 0; z < h; z++) flat[z * w + 30] = -350; // a seam trench
    flat[5] = -32768; // missing data
    despike(flat, w, h, 1);
    expect(flat[110 * w + 110]).toBeCloseTo(10, 3);
    expect(flat[200 * w + 30]).toBeCloseTo(10, 3);
    expect(flat[5]).toBeCloseTo(10, 0);

    const peak = new Float32Array(w * h);
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) peak[z * w + x] = Math.max(0, 600 - 6 * Math.hypot(x - 128, z - 128));
    const before = peak.slice();
    despike(peak, w, h, 1);
    expect(Array.from(peak)).toEqual(Array.from(before));
  });
});

describe('pitched roofs', () => {
  /** One house on flat ground; returns the model and a reader for the blocks of a column. */
  function house(rings: number[][], w = 40, h = 40) {
    const m = new WorldModel(w, h, 1);
    m.ground.fill(70);
    const placed = placeBuildings(m, [{ id: 7, rings: rings.map((r) => new Float32Array(r)), kind: 'house', heightM: 0, levels: 2, roofShape: ROOF.GABLED }]);
    expect(placed).toBe(1);
    const column = (x: number, z: number) => {
      const blocks = new Map<number, string>();
      const props = new Map<number, Record<string, string> | undefined>();
      const top = writeBuildingColumn(m, x, z, (y, id) => {
        blocks.set(y, BLOCKS[id].name);
        props.set(y, BLOCKS[id].props);
      });
      return { top, name: blocks.get(top)!, props: props.get(top), blocks };
    };
    return { m, column };
  }
  const box = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1, x0, z0];

  it('puts a gable over a house: stairs up both long sides, a ridge along its length, walls closing the ends', () => {
    // 14 long (x 10..23), 9 wide (z 10..18): the ridge runs east-west along z = 14.
    const { m, column } = house([box(10, 10, 24, 19)]);
    const eaveNorth = column(15, 10);
    const eaveSouth = column(15, 18);
    const ridge = column(15, 14);
    // Walls are 6 high on ground 70, so the eaves sit at 77.
    expect(eaveNorth.top).toBe(77);
    expect(eaveNorth.name).toMatch(/_stairs$/);
    expect(eaveNorth.props?.facing).toBe('south');
    expect(eaveSouth.props?.facing).toBe('north');
    expect(column(15, 12).top).toBe(79);
    expect(ridge.top).toBe(81);
    expect(ridge.name).toMatch(/_slab$/);
    // The same height all along the ridge, including over the end wall.
    for (let x = 10; x <= 23; x++) expect(column(x, 14).top).toBe(81);
    // The end wall is filled up to the underside of the roof; a wall under the eaves is not.
    const gable = column(10, 14);
    for (let y = 71; y < 81; y++) expect(gable.blocks.has(y)).toBe(true);
    expect(gable.blocks.get(80)).not.toMatch(/_stairs$|_slab$/);
    expect(roofAt(m, 14 * m.w + 15)).toEqual({ level: 4, shape: ROOF_SHAPE.SLAB });
  });

  it('turns the ridge with the house', () => {
    // 9 wide in x, 14 long in z: now the roof climbs from west and east.
    const { column } = house([box(10, 10, 19, 24)]);
    expect(column(10, 15).props?.facing).toBe('east');
    expect(column(18, 15).props?.facing).toBe('west');
    expect(column(14, 15).top).toBe(81);
  });

  it('gives wide houses a shallower roof of slabs instead of a flat top', () => {
    // 20 wide: at one block per cell the ridge would be 10 up; with slabs it is 5.
    const { column } = house([box(5, 5, 35, 25)]);
    expect(column(20, 5).name).toMatch(/_slab$/);
    expect(column(20, 6).name).not.toMatch(/_slab$|_stairs$/);
    expect(column(20, 7).top).toBe(column(20, 5).top + 1);
    const ridge = column(20, 14).top;
    expect(ridge - column(20, 5).top).toBeLessThanOrEqual(5);
    // It keeps rising to the middle: no plateau.
    expect(column(20, 12).top).toBeLessThan(ridge + 1);
    expect(column(20, 10).top).toBeLessThan(column(20, 14).top);
  });

  it('leaves no holes where the wings of an L-shaped house meet', () => {
    const { m } = house([[5, 5, 30, 5, 30, 14, 14, 14, 14, 30, 5, 30, 5, 5]]);
    let cells = 0;
    for (let z = 0; z < m.h; z++) {
      for (let x = 0; x < m.w; x++) {
        const i = z * m.w + x;
        if (m.bld[i] === 0) continue;
        cells++;
        for (const j of [i + 1, i + m.w]) {
          if (m.bld[j] !== 0) expect(Math.abs(roofAt(m, i).level - roofAt(m, j).level)).toBeLessThanOrEqual(1);
        }
      }
    }
    expect(cells).toBeGreaterThan(300);
    // Each wing has its own ridge: the east wing's runs east-west, the south wing's north-south.
    expect(roofAt(m, 5 * m.w + 22).shape).toBe(ROOF_SHAPE.SOUTH);
    expect(roofAt(m, 22 * m.w + 5).shape).toBe(ROOF_SHAPE.EAST);
  });
});

describe('buildings in three dimensions', () => {
  const ring = (...xz: number[]) => new Float32Array(xz);
  const box = (x0: number, z0: number, x1: number, z1: number) => ring(x0, z0, x1, z0, x1, z1, x0, z1, x0, z0);
  function place(buildings: BuildingFeature[], size = 60, known: BuildingFeature[] = []) {
    const m = new WorldModel(size, size, 1);
    m.ground.fill(70);
    const placed = placeBuildings(m, buildings, known);
    const column = (x: number, z: number) => {
      const blocks = new Map<number, string>();
      const top = writeBuildingColumn(m, x, z, (y, id) => blocks.set(y, BLOCKS[id].name));
      return { top, blocks, name: blocks.get(top) };
    };
    return { m, placed, column };
  }

  it('builds a church from its parts instead of one block as tall as its tower', () => {
    const { m, placed, column } = place([
      { id: 1, rings: [box(10, 10, 40, 30)], kind: 'religious', heightM: 50, wall: STONE_BRICKS },
      { id: 2, rings: [box(10, 10, 20, 30)], kind: 'auto', heightM: 50, roofShape: ROOF.PYRAMIDAL, roofHeightM: 20, part: true },
      { id: 3, rings: [box(20, 14, 40, 26)], kind: 'auto', heightM: 18, roofShape: ROOF.GABLED, roofHeightM: 6, part: true },
    ]);
    expect(placed).toBe(1);
    // The spire ends at the tagged height, the nave far below it.
    expect(column(15, 20).top).toBeGreaterThanOrEqual(118);
    expect(column(15, 20).top).toBeLessThanOrEqual(120);
    expect(column(30, 20).top).toBeGreaterThanOrEqual(86);
    expect(column(30, 20).top).toBeLessThanOrEqual(88);
    // What the parts leave of the outline is the unmodelled rest of the church, never as tall as its tower.
    expect(m.bld[11 * m.w + 30]).not.toBe(0);
    expect(column(30, 11).top).toBeLessThanOrEqual(89);
    // Parts say nothing about themselves: they are stone like the church they belong to.
    expect(column(10, 10).blocks.get(75)).toBe('minecraft:stone_bricks');
    expect(column(40 - 1, 20).blocks.get(72)).toBe('minecraft:stone_bricks');
  });

  it('lets a part bridge a gap in the air and leaves out ornaments it cannot carry', () => {
    const { m, column } = place([
      { id: 1, rings: [box(10, 10, 20, 20)], kind: 'auto', heightM: 30, part: true },
      { id: 2, rings: [box(30, 10, 40, 20)], kind: 'auto', heightM: 30, part: true },
      { id: 3, rings: [box(20, 12, 30, 18)], kind: 'auto', heightM: 24, minHeightM: 20, part: true },
      { id: 4, rings: [box(14, 14, 16, 16)], kind: 'auto', heightM: 60, minHeightM: 58, part: true },
    ]);
    const bridge = column(25, 15);
    expect(bridge.blocks.has(80)).toBe(false);
    expect(bridge.blocks.has(90)).toBe(true);
    expect(bridge.top).toBe(94);
    // The finial far above the first tower does not turn into a pole.
    expect(column(15, 15).top).toBeLessThanOrEqual(101);
    expect(m.bldFloor.size).toBeGreaterThan(50);
  });

  it('shapes hipped, pyramidal, domed and lean-to roofs', () => {
    const roof = (roofShape: number, extra: Partial<BuildingFeature> = {}) =>
      place([{ id: 9, rings: [box(10, 10, 30, 22)], kind: 'house', heightM: 0, levels: 2, roofShape, ...extra }]).column;
    const hipped = roof(ROOF.HIPPED);
    // Low at all four walls, high in the middle.
    for (const [x, z] of [
      [10, 16],
      [29, 16],
      [20, 10],
      [20, 21],
    ]) {
      expect(hipped(x, z).top).toBe(77);
    }
    expect(hipped(20, 16).top).toBeGreaterThanOrEqual(81);
    expect(hipped(20, 10).name).toMatch(/_stairs$/);
    expect(hipped(10, 16).name).toMatch(/_stairs$/);

    const spire = roof(ROOF.PYRAMIDAL, { roofHeightM: 18 });
    expect(spire(20, 16).top).toBeGreaterThanOrEqual(93);
    // A steep roof is filled in, not a shell with gaps.
    const flank = spire(20, 14);
    expect(flank.top - spire(20, 13).top).toBeGreaterThan(1);
    for (let y = spire(20, 13).top + 1; y < flank.top; y++) expect(flank.blocks.has(y)).toBe(true);

    const dome = roof(ROOF.DOME);
    expect(dome(20, 16).top).toBeGreaterThan(dome(20, 11).top);
    expect(dome(20, 11).top).toBeGreaterThan(dome(20, 10).top);

    // A lean-to draining north is highest at its south wall.
    const leanTo = roof(ROOF.SKILLION, { roofDirection: 0 });
    expect(leanTo(20, 21).top).toBeGreaterThan(leanTo(20, 10).top);
    expect(leanTo(12, 16).top).toBe(leanTo(28, 16).top);

    const flat = roof(ROOF.FLAT);
    expect(flat(20, 16).top).toBe(76);
  });

  it('counts the roof into a tagged height', () => {
    const { column } = place([{ id: 9, rings: [box(10, 10, 30, 20)], kind: 'house', heightM: 10, roofShape: ROOF.GABLED }]);
    expect(column(20, 15).top).toBe(80);
    expect(column(20, 10).top).toBeLessThan(77);
  });

  it('gives a house standing at an angle flat roof faces, a level ridge and windows all round', () => {
    // 16 by 8, turned by 35 degrees about (30, 30).
    const turn = (x: number, z: number) => {
      const a = (35 * Math.PI) / 180;
      return [30 + x * Math.cos(a) - z * Math.sin(a), 30 + x * Math.sin(a) + z * Math.cos(a)];
    };
    const corners = [turn(-8, -4), turn(8, -4), turn(8, 4), turn(-8, 4), turn(-8, -4)].flat();
    const { m, column } = place([{ id: 5, rings: [ring(...corners)], kind: 'house', heightM: 0, levels: 2, roofShape: ROOF.GABLED }]);
    // Along the ridge the roof keeps its height; across it, it falls away evenly to both sides.
    const along = [-6, -3, 0, 3, 6].map((u) => turn(u, 0)).map(([x, z]) => column(Math.floor(x), Math.floor(z)).top);
    expect(Math.max(...along) - Math.min(...along)).toBeLessThanOrEqual(1);
    for (const u of [-5, 0, 5]) {
      const [rx, rz] = turn(u, 0);
      const [ax, az] = turn(u, -3);
      const [bx, bz] = turn(u, 3);
      const ridge = column(Math.floor(rx), Math.floor(rz)).top;
      const a = column(Math.floor(ax), Math.floor(az)).top;
      const b = column(Math.floor(bx), Math.floor(bz)).top;
      expect(ridge).toBeGreaterThan(a);
      expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
    }
    // Glass in the walls on every side of the house, though none of them follows the grid.
    const glazed = { n: 0, e: 0, s: 0, w: 0 };
    for (let z = 0; z < m.h; z++) {
      for (let x = 0; x < m.w; x++) {
        if (m.bld[z * m.w + x] === 0) continue;
        if (![...column(x, z).blocks.values()].includes('minecraft:glass_pane')) continue;
        if (z < 30 && x >= 30) glazed.n++;
        else if (z < 30) glazed.w++;
        else if (x >= 30) glazed.e++;
        else glazed.s++;
      }
    }
    for (const count of Object.values(glazed)) expect(count).toBeGreaterThanOrEqual(2);
  });

  it('leaves the wall towards the house next door without windows', () => {
    const { column } = place([
      { id: 1, rings: [box(10, 10, 20, 20)], kind: 'house', heightM: 0, levels: 2 },
      { id: 2, rings: [box(20, 10, 30, 20)], kind: 'house', heightM: 0, levels: 2 },
    ]);
    for (let z = 11; z < 19; z++) expect([...column(19, z).blocks.values()]).not.toContain('minecraft:glass_pane');
    const front = [];
    for (let x = 11; x < 19; x++) front.push(...column(x, 10).blocks.values());
    expect(front).toContain('minecraft:glass_pane');
  });

  it('takes a second opinion on heights, and builds what only imagery shows', () => {
    const house: BuildingFeature = { id: 1, rings: [box(10, 10, 20, 20)], kind: 'house', heightM: 0, roofShape: ROOF.FLAT };
    const known: BuildingFeature[] = [
      // The same house, a little off, with a height.
      { id: 11, rings: [box(11, 10, 21, 20)], kind: 'auto', heightM: 15 },
      // Traced from imagery on free ground: built.
      { id: 12, rings: [box(30, 30, 40, 40)], kind: 'auto', heightM: 5, traced: true },
      // Mapped by hand in the other source only: perhaps demolished since. Left out.
      { id: 13, rings: [box(30, 10, 40, 20)], kind: 'house', heightM: 5 },
      // Traced, but a third of it is the house: the same building seen askew, not a new one.
      { id: 14, rings: [box(17, 12, 26, 18)], kind: 'auto', heightM: 5, traced: true },
      // Too small to be a building.
      { id: 15, rings: [box(50, 50, 52, 52)], kind: 'auto', heightM: 5, traced: true },
    ];
    const { m, placed, column } = place([house], 60, known);
    expect(placed).toBe(2);
    expect(column(15, 15).top).toBe(85);
    expect(column(35, 35).top).toBeGreaterThan(73);
    expect(m.bld[15 * m.w + 35]).toBe(0);
    expect(m.bld[15 * m.w + 23]).toBe(0);
    expect(m.bld[51 * m.w + 51]).toBe(0);
    // With a height of its own, the house keeps it.
    expect(place([{ ...house, levels: 2 }], 60, known).column(15, 15).top).toBe(76);
  });

  it('reads colours, materials and lengths as mappers write them', () => {
    expect(parseColour('#726555')).toBe(0x726555);
    expect(parseColour('Light Grey')).toBe(0xd3d3d3);
    expect(parseColour('#fff')).toBe(0xffffff);
    expect(parseColour('#33333')).toBe(-1);
    expect(BLOCKS[wallBlock('#726555', 'stone')!].name).toBe('minecraft:tuff');
    expect(BLOCKS[wallBlock(undefined, 'brick')!].name).toBe('minecraft:bricks');
    expect(BLOCKS[wallBlock('white', undefined)!].name).toBe('minecraft:quartz_block');
    expect(BLOCKS[wallBlock(undefined, 'glass')!].name).toMatch(/glass$/);
    expect(wallBlock(undefined, undefined)).toBeUndefined();
    expect(BLOCKS[roofBlock('#3c3737', 'slate')!].name).toBe('minecraft:deepslate_tiles');
    expect(BLOCKS[roofBlock(undefined, 'copper')!].name).toBe('minecraft:oxidized_cut_copper');
    expect(BLOCKS[roofBlock('blue', undefined)!].name).toBe('minecraft:blue_concrete');
    expect(BLOCKS[roofBlock('red', undefined)!].name).toBe('minecraft:bricks');
    expect(parseLength('12.5')).toBe(12.5);
    expect(parseLength('12 m')).toBe(12);
    expect(parseLength('40 ft')).toBeCloseTo(12.19, 2);
    expect(parseLength('12\'6"')).toBeCloseTo(3.81, 2);
    expect(parseLength('tall')).toBe(0);
  });

  it('takes parts, roofs and materials from OpenStreetMap tags', () => {
    const grid = { bbox: { west: 0, south: 0, east: 0.001, north: 0.001 }, w: 100, h: 100, scale: 1 };
    const square = [
      { lon: 0.0001, lat: 0.0001 },
      { lon: 0.0003, lat: 0.0001 },
      { lon: 0.0003, lat: 0.0003 },
      { lon: 0.0001, lat: 0.0003 },
      { lon: 0.0001, lat: 0.0001 },
    ];
    const f = parseOsm(
      [
        { type: 'way', id: 1, tags: { building: 'cathedral', height: '157', 'building:colour': '#726555', 'building:material': 'stone' }, geometry: square },
        {
          type: 'way',
          id: 2,
          tags: {
            'building:part': 'yes',
            height: '100',
            min_height: '71',
            'roof:shape': 'pyramidal',
            'roof:height': '30',
            'roof:material': 'copper',
            'roof:orientation': 'across',
          },
          geometry: square,
        },
        { type: 'way', id: 3, tags: { building: 'yes', amenity: 'place_of_worship', 'building:levels': '3', 'roof:direction': 'NE' }, geometry: square },
        { type: 'way', id: 4, tags: { building: 'barn' }, geometry: square },
      ],
      grid,
    ).buildings;
    expect(f.map((b) => b.kind)).toEqual(['religious', 'auto', 'religious', 'barn']);
    expect(BLOCKS[f[0].wall!].name).toBe('minecraft:tuff');
    expect(f[1]).toMatchObject({ part: true, heightM: 100, minHeightM: 71, roofShape: ROOF.PYRAMIDAL, roofHeightM: 30, roofAcross: true });
    expect(BLOCKS[f[1].roof!].name).toBe('minecraft:oxidized_cut_copper');
    expect(f[2]).toMatchObject({ levels: 3, heightM: 0, roofDirection: 45 });
    expect(f[3].roofShape).toBeUndefined();
  });
});

describe('hedges, fences and walls', () => {
  const line = (...xz: number[]) => new Float32Array(xz);
  function fenced(barriers: BarrierFeature[], prepare: (m: WorldModel) => void = () => {}) {
    const m = new WorldModel(40, 40, 1);
    m.ground.fill(70);
    prepare(m);
    raiseBarriers(m, barriers);
    const at = (x: number, z: number) => BLOCKS[m.decor[z * m.w + x]];
    return { m, at };
  }

  it('joins a fence to its neighbours along its run and round its corners', () => {
    // East along z = 10, then south along x = 20.
    const { at } = fenced([{ kind: 'fence', heightM: 0, pts: line(5.5, 10.5, 20.5, 10.5, 20.5, 20.5) }]);
    expect(at(10, 10)).toMatchObject({ name: 'minecraft:oak_fence', props: { east: 'true', west: 'true', north: 'false', south: 'false' } });
    expect(at(5, 10).props).toMatchObject({ east: 'true', west: 'false' });
    expect(at(20, 10).props).toMatchObject({ west: 'true', south: 'true', east: 'false', north: 'false' });
    expect(at(20, 20).props).toMatchObject({ north: 'true', south: 'false' });
    expect(at(10, 11).name).toBe('minecraft:air');
  });

  it('fills in the corners of a wall that runs at an angle, so it has no gaps', () => {
    const { m, at } = fenced([{ kind: 'stone', heightM: 0, pts: line(5.5, 5.5, 25.5, 17.5) }]);
    let pieces = 0;
    for (let i = 0; i < m.n; i++) {
      if (m.decor[i] === 0) continue;
      pieces++;
      const props = BLOCKS[m.decor[i]].props!;
      // Every piece joins at least one other.
      expect([props.north, props.east, props.south, props.west].filter((side) => side === 'low').length).toBeGreaterThanOrEqual(1);
    }
    expect(pieces).toBeGreaterThan(28);
    expect(at(5, 5).name).toBe('minecraft:cobblestone_wall');
    // A straight piece has no post, an end or corner piece does.
    expect(at(5, 5).props!.up).toBe('true');
  });

  it('opens for roads, stops at houses and joins their walls', () => {
    const { at } = fenced([{ kind: 'bars', heightM: 0, pts: line(2.5, 10.5, 35.5, 10.5) }], (m) => {
      for (let z = 0; z < 40; z++) for (let x = 14; x < 18; x++) m.surf[z * m.w + x] = S.ROAD;
      placeBuildings(m, [{ id: 1, rings: [new Float32Array([25, 5, 30, 5, 30, 15, 25, 15, 25, 5])], kind: 'house', heightM: 0, levels: 2 }]);
    });
    expect(at(13, 10)).toMatchObject({ name: 'minecraft:iron_bars', props: { west: 'true', east: 'false' } });
    expect(at(15, 10).name).toBe('minecraft:air');
    expect(at(24, 10).props).toMatchObject({ west: 'true', east: 'true' });
    expect(at(27, 10).name).toBe('minecraft:air');
  });

  it('grows hedges of leaves and builds town walls with battlements', () => {
    const { m, at } = fenced([
      { kind: 'hedge', heightM: 2, pts: line(5.5, 5.5, 15.5, 5.5) },
      { kind: 'town', heightM: 5, pts: line(5, 20, 35, 20) },
    ]);
    expect(at(10, 5).name).toBe('minecraft:oak_leaves');
    expect(at(10, 20).name).toBe('minecraft:stone_bricks');
    const voxels = [...m.voxels.values()].flat();
    const heights = new Set(voxels.filter((v) => (v & 0xfff) === STONE_BRICKS).map((v) => (v >>> 20) - 64));
    // Ground at 70: the wall reaches 75, every other block 76.
    expect(Math.max(...heights)).toBe(76);
    expect(voxels.some((v) => BLOCKS[v & 0xfff].name === 'minecraft:oak_leaves')).toBe(true);
  });

  it('reads barriers from OpenStreetMap', () => {
    const grid = { bbox: { west: 0, south: 0, east: 0.001, north: 0.001 }, w: 100, h: 100, scale: 1 };
    const way = (id: number, tags: Record<string, string>) => ({
      type: 'way' as const,
      id,
      tags,
      geometry: [
        { lon: 0.0001, lat: 0.0001 * id },
        { lon: 0.0005, lat: 0.0001 * id },
      ],
    });
    const f = parseOsm(
      [
        way(1, { barrier: 'hedge', height: '2' }),
        way(2, { barrier: 'wall', material: 'brick' }),
        way(3, { barrier: 'fence', fence_type: 'chain_link' }),
        way(4, { barrier: 'fence' }),
        way(5, { barrier: 'city_wall' }),
        way(6, { barrier: 'bollard' }),
        way(7, { barrier: 'wall', tunnel: 'yes' }),
      ],
      grid,
    );
    expect(f.barriers.map((b) => b.kind)).toEqual(['hedge', 'brick', 'bars', 'fence', 'town']);
    expect(f.barriers[0].heightM).toBe(2);
  });
});

describe('regional looks', () => {
  const box = (x0: number, z0: number, x1: number, z1: number) => new Float32Array([x0, z0, x1, z0, x1, z1, x0, z1, x0, z0]);
  function village(look: Look) {
    const m = new WorldModel(80, 40, 1);
    m.ground.fill(70);
    m.look = look;
    // Eight untagged houses in a row.
    placeBuildings(
      m,
      Array.from({ length: 8 }, (_, k) => ({ id: 1000 + k * 37, rings: [box(4 + k * 9, 10, 11 + k * 9, 20)], kind: 'house' as const, heightM: 0 })),
    );
    const blocks = (x: number, z: number) => {
      const out = new Map<number, string>();
      const top = writeBuildingColumn(m, x, z, (y, id) => out.set(y, BLOCKS[id].name));
      return { top, out };
    };
    return { m, blocks };
  }

  it('knows chalet country from the plain below it, and one continent from another', () => {
    expect(lookAt(46.02, 7.75, 1620).name).toBe('alpine');
    expect(lookAt(46.02, 7.75, 400).name).toBe('central europe');
    expect(lookAt(51.53, 9.95, 150).name).toBe('central europe');
    expect(lookAt(51.5, -0.1, 20).name).toBe('north sea');
    expect(lookAt(59.9, 10.7, 20).name).toBe('nordic');
    expect(lookAt(41.9, 12.5, 20).name).toBe('mediterranean');
    expect(lookAt(30.0, 31.2, 20).name).toBe('arid');
    expect(lookAt(26.9, 75.8, 430).name).toBe('south asia');
    expect(lookAt(35.7, 139.7, 40).name).toBe('east asia');
    expect(lookAt(40.7, -74.0, 10).name).toBe('north america');
    expect(lookAt(-23.5, -46.6, 760).name).toBe('latin america');
    expect(lookAt(-33.9, 151.2, 20).name).toBe('oceania');
    expect(lookAt(-1.3, 36.8, 1700).name).toBe('africa');
    expect(lookAt(55.75, 37.6, 150).name).toBe('eastern europe and northern asia');
    expect(lookAt(-75, 0, 2000).name).toBe('temperate');
  });

  it('builds chalets in the Alps: wood over a ground floor of stone or render, under a low roof', () => {
    const { m, blocks } = village(lookAt(46.02, 7.75, 1620));
    let wooden = 0;
    for (let k = 0; k < 8; k++) {
      const wall = blocks(4 + k * 9, 14);
      const upper = wall.out.get(76)!;
      if (/planks$/.test(upper)) {
        wooden++;
        expect(wall.out.get(71)).not.toMatch(/planks$/);
      }
      // Half a block up per block in: over a house 7 wide the ridge is two blocks above the eaves.
      const eaves = blocks(4 + k * 9, 15).top;
      const ridge = blocks(7 + k * 9, 15).top;
      expect(ridge - eaves).toBeLessThanOrEqual(2);
    }
    expect(wooden).toBeGreaterThanOrEqual(5);
    expect(m.bPlinth.filter((p) => p !== 0).length).toBe(wooden);
  });

  it('gives houses in South Asia flat roofs, unless a roof is mapped', () => {
    const look = lookAt(26.9, 75.8, 430);
    const { blocks } = village(look);
    for (let k = 0; k < 8; k++) expect(blocks(7 + k * 9, 15).top).toBe(blocks(7 + k * 9, 12).top);
    const m = new WorldModel(40, 40, 1);
    m.ground.fill(70);
    m.look = look;
    placeBuildings(m, [{ id: 5, rings: [box(10, 10, 20, 24)], kind: 'house', heightM: 0, roofShape: ROOF.GABLED }]);
    const top = (x: number) => writeBuildingColumn(m, x, 17, () => {});
    expect(top(14)).toBeGreaterThan(top(10) + 2);
  });
});

describe('streets', () => {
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
  const houses = Array.from({ length: 8 }, (_, k) => way(100 + k, { building: 'house' }, 8 + k * 11, 30, 16 + k * 11, 30, 16 + k * 11, 38, 8 + k * 11, 38, 8 + k * 11, 30));

  function town(extra: OsmElement[] = []) {
    const f = parseOsm(
      [way(1, { highway: 'secondary', lanes: '2' }, 0, 50.5, 100, 50.5), way(2, { highway: 'residential', surface: 'sett' }, 50.5, 50, 50.5, 100), ...houses, ...extra],
      grid,
    );
    const m = new WorldModel(100, 100, 1);
    m.ground.fill(70);
    paintSurface(m, f);
    const top = (x: number, z: number) => BLOCKS[topBlock(m.surf[z * 100 + x], m.variant[z * 100 + x], x, z)].name.replace('minecraft:', '');
    return { f, m, top };
  }

  it('surfaces roads as mapped, with pavements where houses line them and a line down the middle', () => {
    const { f, top } = town();
    // Two lanes are 6.6 m: seven blocks, z 47..53, with a pavement two wide either side.
    expect(f.lines.find((l) => l.cls === S.ROAD && l.width === 7)).toBeDefined();
    expect(top(20, 47)).toBe('stone');
    expect(top(20, 46)).toBe('smooth_stone');
    expect(top(20, 45)).toBe('smooth_stone');
    expect(top(20, 44)).toBe('grass_block');
    expect(top(20, 55)).toBe('smooth_stone');
    // Painted in dashes of three.
    expect([19, 20, 21, 22, 23, 24].map((x) => top(x, 50))).toEqual(['smooth_quartz', 'smooth_quartz', 'stone', 'stone', 'stone', 'smooth_quartz']);
    // The side street is set in stone.
    expect(top(50, 80)).toMatch(/stone_bricks|andesite/);
  });

  it('leaves a country road without pavements', () => {
    const f = parseOsm([way(1, { highway: 'secondary' }, 0, 50.5, 100, 50.5)], grid);
    const m = new WorldModel(100, 100, 1);
    paintSurface(m, f);
    expect(m.surf[45 * 100 + 20]).toBe(S.DEFAULT);
  });

  it('paints zebra crossings across the road', () => {
    const { top } = town([node(50, { highway: 'crossing', crossing: 'zebra' }, 30, 50.5), node(51, { highway: 'crossing', crossing: 'unmarked' }, 70, 50.5)]);
    // Stripes side by side from kerb to kerb, each running along the road.
    const across = [47, 48, 49, 50, 51, 52, 53].map((z) => top(30, z));
    expect(across).toEqual(['stone', 'smooth_quartz', 'stone', 'smooth_quartz', 'stone', 'smooth_quartz', 'stone']);
    expect(top(70, 48)).toBe('stone');
  });

  it('counts streets people walk down as roads, but not footpaths', () => {
    const f = parseOsm([way(1, { highway: 'pedestrian' }, 0, 50, 100, 50), way(2, { highway: 'footway' }, 0, 60, 100, 60), way(3, { highway: 'steps' }, 0, 70, 100, 70)], grid);
    expect(f.roadMeters).toBeGreaterThan(95);
    expect(f.roadMeters).toBeLessThan(115);
  });

  it('makes a road level from side to side where it runs along a slope', () => {
    const m = new WorldModel(60, 40, 1);
    // The land rises one block a cell to the south.
    for (let z = 0; z < 40; z++) {
      for (let x = 0; x < 60; x++) {
        m.elev[z * 60 + x] = z;
        m.ground[z * 60 + x] = 60 + z;
      }
    }
    const fit = { metersPerBlock: 1, baseY: 60, minElevation: 0, maxElevation: 40, seaY: 60 };
    const road: LineFeature = { cls: S.ROAD, width: 5, pts: new Float32Array([0, 20.5, 60, 20.5]), bridge: false, variant: 0 };
    paintSurface(m, { areas: [], lines: [road], waterLines: [], bridges: [], barriers: [], buildings: [], trees: [], treeRows: [], coast: [], roadMeters: 0 });
    levelRoads(m, [road], fit);
    const across = [18, 19, 20, 21, 22].map((z) => m.ground[z * 60 + 30]);
    expect(new Set(across).size).toBe(1);
    expect(across[0]).toBe(80);
    expect(m.ground[17 * 60 + 30]).toBe(77);
  });

  it('stands lamps beside the road and sets benches out', () => {
    const extra = [
      node(60, { highway: 'street_lamp' }, 20, 50.5),
      node(61, { highway: 'street_lamp' }, 40, 44),
      node(62, { highway: 'street_lamp' }, 60, 56),
      node(63, { amenity: 'bench', direction: 'S' }, 70, 43.5),
    ];
    const { f, m } = town(extra);
    placeStreetFurniture(m, f.lines, f.lamps!, f.benches!);
    const lanterns = [...m.voxels.values()].flat().filter((v) => BLOCKS[v & 0xfff].name === 'minecraft:lantern');
    expect(lanterns).toHaveLength(3);
    // The one mapped in the middle of the road moved to its side.
    for (let z = 47; z <= 53; z++) expect(m.decor[z * 100 + 20]).toBe(0);
    expect(BLOCKS[m.decor[43 * 100 + 70]]).toMatchObject({ name: 'minecraft:oak_stairs', props: { facing: 'north' } });
    // Where nobody mapped any, lamps stand on the pavements at intervals.
    const plain = town();
    placeStreetFurniture(plain.m, plain.f.lines, [], []);
    const count = [...plain.m.voxels.values()].flat().filter((v) => BLOCKS[v & 0xfff].name === 'minecraft:lantern').length;
    expect(count).toBeGreaterThanOrEqual(3);
    expect(count).toBeLessThanOrEqual(8);
  });
});

describe('doors, rooms and fields', () => {
  const box = (x0: number, z0: number, x1: number, z1: number) => new Float32Array([x0, z0, x1, z0, x1, z1, x0, z1, x0, z0]);
  function street() {
    const m = new WorldModel(60, 60, 1);
    m.ground.fill(70);
    // A street along the south side of two houses.
    for (let z = 40; z < 45; z++) for (let x = 0; x < 60; x++) m.surf[z * 60 + x] = S.ROAD;
    placeBuildings(m, [
      { id: 1, rings: [box(8, 24, 20, 36)], kind: 'house', heightM: 0, levels: 2 },
      { id: 2, rings: [box(30, 24, 42, 36)], kind: 'house', heightM: 0, levels: 2 },
    ]);
    const doors = () =>
      [...m.voxels.entries()].flatMap(([key, list]) =>
        list
          .filter((v) => BLOCKS[v & 0xfff].name.endsWith('_door'))
          .map((v) => ({ x: (key % m.chunksX) * 16 + ((v >> 12) & 15), z: ((key / m.chunksX) | 0) * 16 + ((v >> 16) & 15), y: (v >>> 20) - 64, props: BLOCKS[v & 0xfff].props! })),
      );
    return { m, doors };
  }

  it('hangs a door in the wall facing the street, in the middle of the front', () => {
    const { m, doors } = street();
    placeDoors(m);
    const hung = doors();
    // Two houses, a lower and an upper half each.
    expect(hung).toHaveLength(4);
    for (const d of hung) {
      // In the south wall (z = 35), opening towards the street, the leaf on the outer face.
      expect(d.z).toBe(35);
      expect(d.props.facing).toBe('north');
    }
    expect(
      hung
        .filter((d) => d.y === 71)
        .map((d) => d.x)
        .sort((a, b) => a - b),
    ).toEqual([14, 36]);
    expect(hung.filter((d) => d.props.half === 'upper').every((d) => d.y === 72)).toBe(true);
  });

  it('puts the door where an entrance is mapped instead', () => {
    const { m, doors } = street();
    placeDoors(m, [{ x: 8.2, z: 30.5 }]);
    const lower = doors().filter((d) => d.props.half === 'lower');
    expect(lower).toHaveLength(2);
    expect(lower.find((d) => d.x === 8)).toMatchObject({ z: 30, props: { facing: 'east' } });
    expect(lower.find((d) => d.x === 36)).toBeDefined();
  });

  it('lays floors between the storeys and under the roof', () => {
    const { m } = street();
    const inside = new Map<number, string>();
    writeBuildingColumn(m, 14, 30, (y, id) => inside.set(y, BLOCKS[id].name));
    // Walls six high on ground 70: a floor at 73, the attic floor at 76, the roof above.
    expect(inside.get(73)).toBe('minecraft:oak_planks');
    expect(inside.get(76)).toBe('minecraft:oak_planks');
    expect(inside.has(71)).toBe(false);
    expect(inside.has(74)).toBe(false);
  });

  it('divides farmland into fields that differ, and grows something on most of them', () => {
    const crops = new Map<number, number>();
    let changes = 0;
    for (let x = 0; x < 2000; x++) {
      const roll = fieldRoll(3, x, 500, 1);
      const crop = cropOf(roll);
      crops.set(crop, (crops.get(crop) ?? 0) + 1);
      if (x > 0 && fieldRoll(3, x - 1, 500, 1) !== roll) changes++;
    }
    // Fields about a hundred metres across: some fifteen to thirty along two kilometres.
    expect(changes).toBeGreaterThan(10);
    expect(changes).toBeLessThan(40);
    expect(crops.size).toBeGreaterThanOrEqual(4);
    // One field keeps one crop.
    expect(fieldRoll(3, 100, 100, 1)).toBe(fieldRoll(3, 101, 101, 1));
    expect(BLOCKS[topBlock(S.FARMLAND, 3, 100, 100)].name).toMatch(/farmland|grass_block|coarse_dirt/);
  });
});

describe('roofs without gaps', () => {
  it('leaves no slit between a cell of roof and the next, whatever the shape', () => {
    const shapes: [number, number[]][] = [
      [ROOF.GABLED, [5, 5, 30, 5, 30, 14, 14, 14, 14, 30, 5, 30, 5, 5]],
      [ROOF.HIPPED, [5, 5, 31, 9, 27, 33, 12, 30, 5, 5]],
      [ROOF.DOME, [8, 8, 30, 8, 30, 30, 8, 30, 8, 8]],
      [ROOF.GABLED, [6, 10, 26, 4, 32, 22, 12, 28, 6, 10]],
    ];
    for (const [roofShape, ring] of shapes) {
      const m = new WorldModel(40, 40, 1);
      m.ground.fill(70);
      placeBuildings(m, [{ id: 3, rings: [new Float32Array(ring)], kind: 'house', heightM: 0, levels: 2, roofShape }]);
      const top = m.bTop[0];
      /** The roofing of a column above the walls: lowest block, and how high its surface reaches. */
      const roofOf = (x: number, z: number) => {
        let lowest = Infinity;
        const reach = writeBuildingColumn(m, x, z, (y, id) => {
          if (y <= top) return;
          if (y < lowest) lowest = y;
          void id;
        });
        const slab = roofAt(m, z * m.w + x).shape === ROOF_SHAPE.SLAB;
        return { lowest, surface: reach + (slab ? 0.5 : 1) };
      };
      for (let z = 1; z < 39; z++) {
        for (let x = 1; x < 39; x++) {
          if (m.bld[z * m.w + x] === 0) continue;
          const here = roofOf(x, z);
          for (const [nx, nz] of [
            [x + 1, z],
            [x, z + 1],
            [x - 1, z],
            [x, z - 1],
          ]) {
            if (m.bld[nz * m.w + nx] === 0) continue;
            // The neighbour's roofing begins no higher than this cell's surface ends.
            expect(roofOf(nx, nz).lowest, `shape ${roofShape} at ${x},${z} -> ${nx},${nz}`).toBeLessThanOrEqual(here.surface);
          }
        }
      }
    }
  });
});

describe('ground a player can walk up', () => {
  const fit = { metersPerBlock: 1, baseY: 60, minElevation: 0, maxElevation: 40, seaY: 60 };
  /** A street running uphill to the east at the given grade, with pavements, between houses. */
  function hill(grade: number) {
    const m = new WorldModel(80, 40, 1);
    for (let z = 0; z < 40; z++) {
      for (let x = 0; x < 80; x++) {
        m.elev[z * 80 + x] = x * grade;
        m.ground[z * 80 + x] = 60 + Math.round(x * grade);
      }
    }
    const road: LineFeature = { cls: S.ROAD, width: 5, pts: new Float32Array([0, 20.5, 80, 20.5]), bridge: false, variant: 0, sidewalk: 2 };
    paintSurface(m, { areas: [], lines: [road], waterLines: [], bridges: [], barriers: [], buildings: [], trees: [], treeRows: [], coast: [], roadMeters: 0 });
    levelRoads(m, [road], fit);
    /** Height of the walking surface in half blocks. */
    const top = (x: number, z: number) => {
      const i = z * 80 + x;
      const onTop = BLOCKS[m.decor[i]].name;
      return m.ground[i] * 2 + 2 + (onTop.endsWith('_slab') ? 1 : 0);
    };
    return { m, top };
  }

  it('rises by half blocks along a sloping street, never by a whole one', () => {
    const { m, top } = hill(0.25);
    let slabs = 0;
    for (let x = 6; x < 74; x++) {
      expect(Math.abs(top(x + 1, 20) - top(x, 20))).toBeLessThanOrEqual(1);
      if (BLOCKS[m.decor[20 * 80 + x]].name === 'minecraft:stone_slab') slabs++;
    }
    // Ten metres up over forty: about every other step is a slab.
    expect(slabs).toBeGreaterThan(20);
    expect(top(70, 20) - top(10, 20)).toBeGreaterThanOrEqual(28);
  });

  it('lays the pavement half a block above the road, two cells wide', () => {
    const { m, top } = hill(0);
    // Road z 18..22, pavement z 16..17 and 23..24.
    for (const z of [16, 17, 23, 24]) {
      expect(m.surf[z * 80 + 40]).toBe(S.PAVING);
      expect(top(40, z) - top(40, 20)).toBe(1);
      expect(BLOCKS[m.decor[z * 80 + 40]].name).toBe('minecraft:smooth_stone_slab');
    }
    expect(m.surf[15 * 80 + 40]).toBe(S.DEFAULT);
  });

  it('paints bays in a car park and leaves road markings out of junctions', () => {
    const grid = { bbox: { west: 0, south: 0, east: 0.001, north: 0.001 }, w: 100, h: 100, scale: 1 };
    const at = (x: number, z: number) => ({ lon: (x / 100) * 0.001, lat: 0.001 - (z / 100) * 0.001 });
    const f = parseOsm(
      [
        { type: 'way', id: 1, tags: { amenity: 'parking' }, geometry: [at(10, 10), at(50, 10), at(50, 40), at(10, 40), at(10, 10)] },
        { type: 'way', id: 2, tags: { highway: 'secondary', lanes: '2', name: 'High Street' }, geometry: [at(0, 70.5), at(100, 70.5)] },
        { type: 'way', id: 3, tags: { highway: 'secondary', lanes: '2', name: 'Cross Street' }, geometry: [at(60.5, 50), at(60.5, 100)] },
      ],
      grid,
    );
    const m = new WorldModel(100, 100, 1);
    paintSurface(m, f);
    let lines = 0;
    let open = 0;
    for (let z = 10; z < 40; z++) for (let x = 10; x < 50; x++) m.variant[z * 100 + x] & 64 ? lines++ : open++;
    expect(lines).toBeGreaterThan(100);
    expect(open).toBeGreaterThan(lines * 2);
    // The line down High Street stops for Cross Street.
    const marked = (x: number) => (m.variant[70 * 100 + x] & 64) !== 0;
    expect([57, 58, 59, 60, 61, 62, 63].some(marked)).toBe(false);
    expect([30, 31, 32, 33, 34, 35].some(marked)).toBe(true);
  });
});

describe('fronts with depth', () => {
  const box = (x0: number, z0: number, x1: number, z1: number) => new Float32Array([x0, z0, x1, z0, x1, z1, x0, z1, x0, z0]);
  function built(buildings: BuildingFeature[], look = lookAt(51.53, 9.95, 150)) {
    const m = new WorldModel(60, 60, 1);
    m.ground.fill(70);
    m.look = look;
    for (let z = 44; z < 49; z++) for (let x = 0; x < 60; x++) m.surf[z * 60 + x] = S.ROAD;
    placeBuildings(m, buildings);
    placeDoors(m);
    decorateFacades(m);
    const extras = () =>
      [...m.voxels.entries()].flatMap(([key, list]) =>
        list.map((v) => ({
          x: (key % m.chunksX) * 16 + ((v >> 12) & 15),
          z: ((key / m.chunksX) | 0) * 16 + ((v >> 16) & 15),
          y: (v >>> 20) - 64,
          name: BLOCKS[v & 0xfff].name.replace('minecraft:', ''),
          props: BLOCKS[v & 0xfff].props,
        })),
      );
    const wallAt = (x: number, z: number) => {
      const out = new Map<number, (typeof BLOCKS)[number]>();
      writeBuildingColumn(m, x, z, (y, id) => out.set(y, BLOCKS[id]));
      return out;
    };
    return { m, extras, wallAt };
  }

  it('sets windows back as panes that join along the wall', () => {
    const { wallAt } = built([{ id: 1, rings: [box(10, 20, 24, 32)], kind: 'house', heightM: 0, levels: 2, roofShape: ROOF.GABLED }]);
    // The south wall runs east-west: its panes join east and west, not towards the room.
    const panes = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((x) => wallAt(x, 31).get(72)).filter((block) => block?.name === 'minecraft:glass_pane');
    expect(panes.length).toBeGreaterThanOrEqual(4);
    for (const pane of panes) expect(pane!.props).toMatchObject({ east: 'true', west: 'true', north: 'false', south: 'false' });
  });

  it('lets the roof overhang the wall, a step lower on the low side', () => {
    const { m, extras } = built([{ id: 1, rings: [box(10, 20, 24, 29)], kind: 'house', heightM: 0, levels: 2, roofShape: ROOF.GABLED }]);
    const top = m.bTop[0];
    // Ridge east-west: the south eave hangs over z = 29, level with the top of the wall.
    const eave = extras().filter((e) => e.z === 29 && e.y === top && e.name.endsWith('_stairs'));
    expect(eave.length).toBeGreaterThanOrEqual(12);
    expect(eave.every((e) => e.props!.facing === 'north')).toBe(true);
    // And past the gable ends the roof carries on at its own height.
    expect(extras().some((e) => e.x === 9 && e.y > top + 1 && /_stairs|_slab/.test(e.name))).toBe(true);
  });

  it('gives a church a double door and a round window over it', () => {
    const { m, extras } = built([{ id: 1, rings: [box(10, 14, 30, 40)], kind: 'religious', heightM: 0, levels: 6, roofShape: ROOF.FLAT }]);
    const leaves = extras().filter((e) => e.name.endsWith('_door') && e.props!.half === 'lower');
    expect(leaves).toHaveLength(2);
    expect(new Set(leaves.map((l) => l.props!.hinge))).toEqual(new Set(['left', 'right']));
    const glass = extras().filter((e) => e.name.endsWith('stained_glass') && e.z === leaves[0].z);
    expect(glass.length).toBeGreaterThanOrEqual(12);
    expect(Math.max(...glass.map((g) => g.y)) - m.bBase[0]).toBeGreaterThanOrEqual(10);
    expect(m.doors.size).toBe(2);
  });

  it('hangs shutters, balconies and chimneys where that is the custom, and not where it is not', () => {
    const row = (kind: BuildingFeature['kind'], levels: number): BuildingFeature[] =>
      Array.from({ length: 5 }, (_, k) => ({
        id: 500 + k * 13,
        rings: [box(3 + k * 11, 24, 12 + k * 11, 38)],
        kind,
        heightM: 0,
        levels,
        roofShape: kind === 'house' ? ROOF.GABLED : ROOF.FLAT,
      }));
    const count = (look: Look, kind: BuildingFeature['kind'], levels: number, test: RegExp) =>
      built(row(kind, levels), look)
        .extras()
        .filter((e) => test.test(e.name)).length;
    const italy = lookAt(41.9, 12.5, 20);
    const norway = lookAt(59.9, 10.7, 20);
    expect(count(italy, 'house', 2, /trapdoor/)).toBeGreaterThan(count(norway, 'house', 2, /trapdoor/));
    expect(count(norway, 'house', 2, /trapdoor/)).toBe(0);
    expect(count(italy, 'apartments', 5, /iron_bars|oak_fence/)).toBeGreaterThan(0);
    // Chimneys stand above the ridge: bricks in the air over a house in the north.
    const { m, extras } = built(row('house', 2), norway);
    const stacks = extras().filter((e) => (e.name === 'bricks' || e.name === 'stone_bricks') && e.y > m.bTop[0] + 2);
    expect(stacks.length).toBeGreaterThan(0);
  });
});
