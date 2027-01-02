import { MAX_Y, MIN_Y } from './blocks';
import { DEFAULT_LOOK, type Look } from './look';

export const NO_WATER = -32768;
export const NO_WINDOW = 32767;
export const WALL = 16;
export const SHOP_FRONT = 32;

/** One tree, stamped into chunks at write time rather than stored as blocks. */
export interface Tree {
  x: number;
  z: number;
  /** y of the block the trunk stands on. */
  y: number;
  kind: number;
  seed: number;
  /** Height in blocks where it is known (mapped, or measured from above); otherwise the kind decides. */
  height?: number;
}

/**
 * The world before it becomes chunks: one record per column, plus a sparse
 * list of extra blocks (bridges and the like) and lists of trees/buildings
 * that are expanded only when a chunk is written.
 */
export class WorldModel {
  readonly n: number;
  readonly chunksX: number;
  readonly chunksZ: number;
  /** World block coordinates of grid cell (0, 0); multiples of 16. */
  readonly originX: number;
  readonly originZ: number;

  /** Terrain height in metres, then smoothed. */
  elev: Float32Array;
  /** y of the top solid block. */
  ground: Int16Array;
  /** Surface class (see features.S). */
  surf: Uint8Array;
  variant: Uint8Array;
  /** y of the top water block, or NO_WATER. */
  waterTop: Int16Array;
  /** Block id standing on the ground (plants, rails, rooftops at coarse scale), 0 for none. */
  decor: Uint16Array;
  /** Building index + 1, or 0. */
  bld: Int32Array;
  /** Level above the eaves and shape of the roof block per building cell (pitched roofs). */
  roofH: Uint16Array;
  /**
   * Where a wall cell sits along its facade, counted in blocks from the middle
   * of that facade, so windows and doors can be spaced evenly; NO_WINDOW for
   * corners and walls facing another building.
   */
  wallU: Int16Array;
  /** 1 where satellite data shows tree crowns; null when there is no such data. */
  canopy: Uint8Array | null = null;
  /** Height of the trees over each cell in metres, 0 for none; null when there is no such data. */
  treeHeight: Uint8Array | null = null;
  /** Biome of each column, as an index into biome.BIOMES. */
  biome: Uint8Array;
  /**
   * Per building cell: bit 16 set for a wall cell; bits 1, 2, 4, 8 for a wall cell
   * to the north, east, south, west, which glass panes join; bit 32 for a shop front.
   */
  wallJoin: Uint8Array;
  /** Cells that have a door in them. */
  doors = new Set<number>();
  /** Cells of building parts that hang in the air: cell -> y of their lowest block. */
  bldFloor = new Map<number, number>();

  // Per building.
  bBase: number[] = [];
  bTop: number[] = [];
  bWall: number[] = [];
  bRoof: number[] = [];
  bGlass: number[] = [];
  bStyle: number[] = [];
  /** Block of the lowest course of the walls (a stone footing), else 0. */
  bFoot: number[] = [];
  /** What kind of building each entry is. */
  bKind: string[] = [];
  /** The building each entry belongs to: parts of one building share a number. */
  bGroup: number[] = [];
  /** Block of the ground floor where it differs from the walls above, else 0. */
  bPlinth: number[] = [];
  /** How ordinary houses look in this part of the world. */
  look: Look = DEFAULT_LOOK;

  trees: Tree[] = [];
  /** Indices into `trees` per chunk; a tree is listed in every chunk it touches. */
  chunkTrees = new Map<number, number[]>();
  /** Packed extra blocks per chunk. */
  voxels = new Map<number, number[]>();

  constructor(
    readonly w: number,
    readonly h: number,
    readonly scale: number,
  ) {
    this.n = w * h;
    this.chunksX = Math.ceil(w / 16);
    this.chunksZ = Math.ceil(h / 16);
    this.originX = -16 * Math.ceil(w / 32);
    this.originZ = -16 * Math.ceil(h / 32);
    this.elev = new Float32Array(this.n);
    this.ground = new Int16Array(this.n);
    this.surf = new Uint8Array(this.n);
    this.variant = new Uint8Array(this.n);
    this.waterTop = new Int16Array(this.n).fill(NO_WATER);
    this.decor = new Uint16Array(this.n);
    this.bld = new Int32Array(this.n);
    this.roofH = new Uint16Array(this.n);
    this.wallU = new Int16Array(this.n);
    this.wallJoin = new Uint8Array(this.n);
    this.biome = new Uint8Array(this.n);
  }

  inGrid(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.w && z < this.h;
  }

  /** Place an extra block at grid cell (x, z), world height y. */
  setVoxel(x: number, y: number, z: number, id: number) {
    if (x < 0 || z < 0 || x >= this.w || z >= this.h || y <= MIN_Y || y > MAX_Y) return;
    const key = (z >> 4) * this.chunksX + (x >> 4);
    let list = this.voxels.get(key);
    if (!list) this.voxels.set(key, (list = []));
    list.push(id | ((x & 15) << 12) | ((z & 15) << 16) | ((y - MIN_Y) << 20));
  }

  addTree(tree: Tree, radius: number) {
    const index = this.trees.length;
    this.trees.push(tree);
    const cx0 = Math.max(0, (tree.x - radius) >> 4);
    const cx1 = Math.min(this.chunksX - 1, (tree.x + radius) >> 4);
    const cz0 = Math.max(0, (tree.z - radius) >> 4);
    const cz1 = Math.min(this.chunksZ - 1, (tree.z + radius) >> 4);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = cz * this.chunksX + cx;
        const list = this.chunkTrees.get(key);
        if (list) list.push(index);
        else this.chunkTrees.set(key, [index]);
      }
    }
  }
}
