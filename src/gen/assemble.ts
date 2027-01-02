// Turns the column model into chunks and region files.
import { zlibSync } from 'fflate';
import type { BedrockWriter } from './bedrock';
import { BIOMES } from './biome';
import * as B from './blocks';
import { writeBuildingColumn } from './buildings';
import { CHUNK_VOLUME, writeChunkNbt, writeEntityChunkNbt } from './chunk';
import { fillBlock, topBlock } from './materials';
import { NO_WATER, type WorldModel } from './model';
import { NbtWriter } from './nbt';
import { RegionWriter } from './region';
import { stampTree } from './trees';

export interface Assembled {
  regions: { name: string; data: Uint8Array }[];
  /** Region files of the `entities` folder. */
  entityRegions: { name: string; data: Uint8Array }[];
  /** Highest non-air block per column, as seen from above. */
  topY: Int16Array;
  topId: Uint16Array;
  chunkCount: number;
}

/**
 * Build every chunk and hand it on: to region files as Java Edition keeps
 * them, or, where a Bedrock writer is given, to that.
 */
export function assemble(m: WorldModel, onProgress: (done: number, total: number) => void, bedrock?: BedrockWriter): Assembled {
  const { w, h, ground, surf, variant, waterTop, decor, bld } = m;
  const blocks = new Uint16Array(CHUNK_VOLUME);
  const nbt = new NbtWriter(1 << 18);
  const regions = new Map<string, RegionWriter>();
  const entityRegions = new Map<string, RegionWriter>();
  const topY = new Int16Array(m.n);
  const topId = new Uint16Array(m.n);
  const total = m.chunksX * m.chunksZ;
  const worldCx0 = m.originX >> 4;
  const worldCz0 = m.originZ >> 4;
  const small = m.scale > 1;
  const biomeCells = new Uint8Array(16);
  const heights = new Int16Array(256);
  let done = 0;

  for (let cz = 0; cz < m.chunksZ; cz++) {
    for (let cx = 0; cx < m.chunksX; cx++) {
      blocks.fill(B.AIR);
      let highest = 0;
      const x0 = cx * 16;
      const z0 = cz * 16;

      for (let lz = 0; lz < 16; lz++) {
        const z = z0 + lz;
        if (z >= h) break;
        for (let lx = 0; lx < 16; lx++) {
          const x = x0 + lx;
          if (x >= w) break;
          const i = z * w + x;
          const col = (lz << 4) | lx;
          const cls = surf[i];
          const g = ground[i] - B.MIN_Y;
          blocks[col] = B.BEDROCK;
          const soil = g - 3;
          for (let yb = 1; yb < soil; yb++) blocks[(yb << 8) | col] = yb < 64 ? B.DEEPSLATE : B.STONE;
          const fill = fillBlock(cls);
          for (let yb = Math.max(1, soil); yb < g; yb++) blocks[(yb << 8) | col] = fill;
          blocks[(g << 8) | col] = topBlock(cls, variant[i], x, z, m.scale);
          let top = g;
          const water = waterTop[i];
          if (water !== NO_WATER) {
            top = water - B.MIN_Y;
            for (let yb = g + 1; yb <= top; yb++) blocks[(yb << 8) | col] = B.WATER;
          } else if (decor[i] !== 0) {
            top = g + 1;
            blocks[(top << 8) | col] = decor[i];
          }
          if (bld[i] !== 0) {
            const roofY = writeBuildingColumn(m, x, z, (y, id) => {
              if (y <= B.MAX_Y) blocks[((y - B.MIN_Y) << 8) | col] = id;
            });
            top = Math.min(B.MAX_Y, roofY) - B.MIN_Y;
          }
          if (top > highest) highest = top;
        }
      }

      const key = cz * m.chunksX + cx;
      const trees = m.chunkTrees.get(key);
      if (trees) {
        for (const index of trees) {
          stampTree(m.trees[index], small, (x, y, z, id) => {
            const lx = x - x0;
            const lz = z - z0;
            if (lx < 0 || lz < 0 || lx > 15 || lz > 15 || x >= w || z >= h || y > B.MAX_Y) return;
            // A tree of twelve and a half metres has blocks at whole heights all the same.
            const yb = Math.floor(y) - B.MIN_Y;
            const at = (yb << 8) | (lz << 4) | lx;
            // Leaves only grow into free space; trunks replace leaves.
            const current = blocks[at];
            if (current !== B.AIR && !B.LEAVES.has(current)) return;
            blocks[at] = id;
            if (yb > highest) highest = yb;
          });
        }
      }
      const extra = m.voxels.get(key);
      if (extra) {
        for (const v of extra) {
          const yb = v >>> 20;
          blocks[(yb << 8) | ((v >>> 12) & 0xff)] = v & 0xfff;
          if (yb > highest) highest = yb;
        }
      }

      // Read the surface back for the preview and for choosing a spawn point.
      heights.fill(B.MIN_Y - 1);
      for (let lz = 0; lz < 16; lz++) {
        const z = z0 + lz;
        if (z >= h) break;
        for (let lx = 0; lx < 16; lx++) {
          const x = x0 + lx;
          if (x >= w) break;
          const col = (lz << 4) | lx;
          let yb = highest;
          while (yb > 0 && blocks[(yb << 8) | col] === B.AIR) yb--;
          topY[z * w + x] = yb + B.MIN_Y;
          heights[col] = yb + B.MIN_Y;
          topId[z * w + x] = blocks[(yb << 8) | col];
        }
      }

      const wcx = worldCx0 + cx;
      const wcz = worldCz0 + cz;
      // One biome for each 4 x 4 cells of the chunk, read at their middle.
      for (let bz = 0; bz < 4; bz++) {
        for (let bx = 0; bx < 4; bx++) {
          const x = Math.min(w - 1, x0 + bx * 4 + 2);
          const z = Math.min(h - 1, z0 + bz * 4 + 2);
          biomeCells[bz * 4 + bx] = m.biome[z * w + x];
        }
      }
      if (bedrock) {
        bedrock.chunk(wcx, wcz, blocks, heights, biomeCells, m.blockEntities.get(key));
        done++;
        if ((done & 31) === 0 || done === total) onProgress(done, total);
        continue;
      }
      const compressed = zlibSync(writeChunkNbt(nbt, wcx, wcz, blocks, { names: BIOMES, cells: biomeCells }, m.blockEntities.get(key)), { level: 4 });
      const living = m.entities.get(key);
      if (living) {
        const erkey = `${wcx >> 5},${wcz >> 5}`;
        let eregion = entityRegions.get(erkey);
        if (!eregion) entityRegions.set(erkey, (eregion = new RegionWriter(wcx >> 5, wcz >> 5)));
        eregion.setChunk(wcx, wcz, zlibSync(writeEntityChunkNbt(nbt, wcx, wcz, living), { level: 4 }));
      }
      const rx = wcx >> 5;
      const rz = wcz >> 5;
      const rkey = `${rx},${rz}`;
      let region = regions.get(rkey);
      if (!region) regions.set(rkey, (region = new RegionWriter(rx, rz)));
      region.setChunk(wcx, wcz, compressed);

      done++;
      if ((done & 31) === 0 || done === total) onProgress(done, total);
    }
  }

  const stamp = Math.floor(Date.now() / 1000);
  return {
    regions: [...regions.values()].map((r) => ({ name: r.fileName, data: r.build(stamp) })),
    entityRegions: [...entityRegions.values()].map((r) => ({ name: r.fileName, data: r.build(stamp) })),
    topY,
    topId,
    chunkCount: total,
  };
}
