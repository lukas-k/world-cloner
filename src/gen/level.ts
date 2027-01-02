import { gzipSync } from 'fflate';
import { NbtWriter, TAG } from './nbt';
import { DATA_VERSION, VERSION_NAME } from './chunk';

export interface LevelOptions {
  name: string;
  /** 0 = survival, 1 = creative */
  gameType: 0 | 1;
  spawn: { x: number; y: number; z: number };
  /** Which way the player looks at first, in degrees from south through west. */
  spawnAngle?: number;
  lastPlayedMs: number;
  /** Data packs in the world's `datapacks` folder to switch on, by folder name. */
  dataPacks?: string[];
}

/**
 * level.dat for a world whose overworld generates nothing outside the chunks
 * we ship (a flat generator with a single air layer). Nether and End use the
 * stock generators so the game treats the world as a normal, non-experimental
 * one. Field names and types mirror what a vanilla 1.21.1 server writes.
 */
export function buildLevelDat(opts: LevelOptions): Uint8Array {
  const w = new NbtWriter(8192);
  const seed = 0;
  w.beginCompound('');
  w.beginCompound('Data');

  w.int('DataVersion', DATA_VERSION);
  w.int('version', 19133);
  w.beginCompound('Version');
  w.int('Id', DATA_VERSION);
  w.string('Name', VERSION_NAME);
  w.string('Series', 'main');
  w.byte('Snapshot', 0);
  w.endCompound();

  w.string('LevelName', opts.name);
  w.long('LastPlayed', opts.lastPlayedMs);
  w.int('GameType', opts.gameType);
  w.byte('Difficulty', 1);
  w.byte('DifficultyLocked', 0);
  w.byte('hardcore', 0);
  w.byte('allowCommands', 1);
  w.byte('initialized', 1);
  w.byte('WasModded', 0);

  w.int('SpawnX', opts.spawn.x);
  w.int('SpawnY', opts.spawn.y);
  w.int('SpawnZ', opts.spawn.z);
  w.float('SpawnAngle', opts.spawnAngle ?? 0);

  w.long('Time', 0);
  // Early morning: low light, and a whole day before the first night.
  w.long('DayTime', 500);
  w.byte('raining', 0);
  w.int('rainTime', 60000);
  w.byte('thundering', 0);
  w.int('thunderTime', 120000);
  w.int('clearWeatherTime', 60000);

  w.double('BorderCenterX', 0);
  w.double('BorderCenterZ', 0);
  w.double('BorderSize', 59999968);
  w.double('BorderSizeLerpTarget', 59999968);
  w.long('BorderSizeLerpTime', 0);
  w.double('BorderSafeZone', 5);
  w.double('BorderDamagePerBlock', 0.2);
  w.double('BorderWarningBlocks', 5);
  w.double('BorderWarningTime', 15);

  w.int('WanderingTraderSpawnChance', 25);
  w.int('WanderingTraderSpawnDelay', 24000);
  w.beginCompound('DragonFight');
  w.byte('NeedsStateScanning', 1);
  w.byte('DragonKilled', 0);
  w.byte('PreviouslyKilled', 0);
  w.endCompound();
  w.beginCompound('CustomBossEvents');
  w.endCompound();
  w.beginList('ScheduledEvents', TAG.Compound, 0);
  w.beginList('ServerBrands', TAG.String, 1);
  w.string(null, 'vanilla');

  w.beginCompound('DataPacks');
  const packs = opts.dataPacks ?? [];
  w.beginList('Enabled', TAG.String, 1 + packs.length);
  w.string(null, 'vanilla');
  for (const pack of packs) w.string(null, `file/${pack}`);
  w.beginList('Disabled', TAG.String, 0);
  w.endCompound();

  w.beginCompound('GameRules');
  // Spawn exactly on the chosen spot instead of somewhere within 10 blocks.
  w.string('spawnRadius', '0');
  w.endCompound();

  w.beginCompound('WorldGenSettings');
  w.byte('bonus_chest', 0);
  w.long('seed', seed);
  w.byte('generate_features', 0);
  w.beginCompound('dimensions');

  w.beginCompound('minecraft:overworld');
  w.string('type', 'minecraft:overworld');
  w.beginCompound('generator');
  w.string('type', 'minecraft:flat');
  w.beginCompound('settings');
  w.string('biome', 'minecraft:the_void');
  w.byte('features', 0);
  w.byte('lakes', 0);
  w.beginList('layers', TAG.Compound, 1);
  w.string('block', 'minecraft:air');
  w.int('height', 1);
  w.endCompound();
  w.beginList('structure_overrides', TAG.String, 0);
  w.endCompound(); // settings
  w.endCompound(); // generator
  w.endCompound(); // overworld

  w.beginCompound('minecraft:the_nether');
  w.string('type', 'minecraft:the_nether');
  w.beginCompound('generator');
  w.string('type', 'minecraft:noise');
  w.long('seed', seed);
  w.string('settings', 'minecraft:nether');
  w.beginCompound('biome_source');
  w.string('type', 'minecraft:multi_noise');
  w.string('preset', 'minecraft:nether');
  w.endCompound();
  w.endCompound();
  w.endCompound();

  w.beginCompound('minecraft:the_end');
  w.string('type', 'minecraft:the_end');
  w.beginCompound('generator');
  w.string('type', 'minecraft:noise');
  w.long('seed', seed);
  w.string('settings', 'minecraft:end');
  w.beginCompound('biome_source');
  w.string('type', 'minecraft:the_end');
  w.long('seed', seed);
  w.endCompound();
  w.endCompound();
  w.endCompound();

  w.endCompound(); // dimensions
  w.endCompound(); // WorldGenSettings

  w.endCompound(); // Data
  w.endCompound(); // root
  return gzipSync(w.bytes().slice());
}
