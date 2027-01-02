import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { VERSION_NAME } from './gen/chunk';
import type { GenerateResult } from './gen/generate';
import { type Bbox, bboxAround, bboxSizeMeters, finestScaleFor, fitsScale, formatDistance, gridSize, MAX_BLOCKS, type Scale, SCALES } from './lib/geo';
import { useBuilder } from './lib/useBuilder';
import { BEDROCK_VERSION_NAME } from './gen/bedrockKey';
import { BedrockGuide, InstallGuide, isHandheld } from './ui/InstallGuide';
import { type MapFocus, MapView } from './ui/MapView';
import { nameOfPlace, type Place, PlaceSearch } from './ui/PlaceSearch';

/** Where a first-time visitor starts: a lakeside village under steep mountains. */
const START = { center: [13.6497, 47.5612] as [number, number], name: 'Hallstatt' };
const START_ROI = bboxAround({ lng: START.center[0], lat: START.center[1] }, 760, 760);

const DETAIL: Record<Scale, { title: string; shows: string }> = {
  1: { title: '1 m per block', shows: 'Every house, street and tree' },
  2: { title: '2 m per block', shows: 'A whole district, still house by house' },
  5: { title: '5 m per block', shows: 'Towns, valleys and small islands' },
  10: { title: '10 m per block', shows: 'Mountains and whole landscapes' },
};

const number = (n: number) => Math.round(n).toLocaleString('en');

function megabytes(bytes: number): string {
  const mb = bytes / 1e6;
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

function previewUrl(preview: GenerateResult['preview']): string {
  const canvas = document.createElement('canvas');
  canvas.width = preview.width;
  canvas.height = preview.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(preview.rgba), preview.width, preview.height), 0, 0);
  return canvas.toDataURL('image/png');
}

function Logo() {
  // A three-by-three scrap of map, already in blocks.
  const cells = ['#3e8e41', '#3e8e41', '#3f76c9', '#8c8f8a', '#b4573f', '#3e8e41', '#3e8e41', '#8c8f8a', '#2f6e33'];
  return (
    <svg className="logo" viewBox="0 0 30 30" aria-hidden="true">
      <rect width="30" height="30" fill="#16211c" />
      {cells.map((fill, i) => (
        <rect key={i} x={3 + (i % 3) * 8} y={3 + Math.floor(i / 3) * 8} width="8" height="8" fill={fill} />
      ))}
    </svg>
  );
}

const TOKEN_KEY = 'world-cloner.mapillary-token';

export default function App() {
  const [roi, setRoi] = useState<Bbox | null>(START_ROI);
  const [preferred, setPreferred] = useState<Scale>(1);
  const [name, setName] = useState(START.name);
  const [nameEdited, setNameEdited] = useState(false);
  const [gameMode, setGameMode] = useState<'creative' | 'survival'>('creative');
  // A Mapillary access token of the visitor's own, kept in this browser only.
  const [mapillaryToken, setMapillaryToken] = useState(() => {
    try {
      return localStorage.getItem(TOKEN_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const keepToken = (value: string) => {
    setMapillaryToken(value);
    try {
      if (value) localStorage.setItem(TOKEN_KEY, value);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {
      // Without storage it is asked for again next time.
    }
  };
  const [drawing, setDrawing] = useState(false);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const { state, build, reset } = useBuilder();
  const installRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [handheld] = useState(isHandheld);
  // Phones and tablets run Bedrock Edition only.
  const [edition, setEdition] = useState<'java' | 'bedrock'>(() => (isHandheld() ? 'bedrock' : 'java'));

  const finest = roi ? finestScaleFor(roi) : null;
  // The chosen detail, or the finest one the area allows if it is too big for that.
  const scale: Scale | null = finest === null ? null : preferred >= finest ? preferred : finest;
  const size = roi ? bboxSizeMeters(roi) : null;
  const blocks = roi && scale ? gridSize(roi, scale) : null;
  const building = state.phase === 'building';
  const done = state.phase === 'done' ? state : null;

  // Suggest a world name from the place, until the user types their own.
  useEffect(() => {
    if (!roi || nameEdited) return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      nameOfPlace((roi.west + roi.east) / 2, (roi.south + roi.north) / 2, abort.signal)
        .then((found) => {
          if (found) setName(found);
        })
        .catch(() => {});
    }, 1200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [roi, nameEdited]);

  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawing(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawing]);

  const overlay = useMemo(() => (done ? { url: previewUrl(done.result.preview), bbox: done.result.stats.area } : null), [done]);
  const zipUrl = useMemo(
    () => (done ? URL.createObjectURL(new Blob([done.result.zip as BlobPart], { type: done.opts.edition === 'bedrock' ? 'application/octet-stream' : 'application/zip' })) : null),
    [done],
  );
  useEffect(() => {
    if (!zipUrl) return;
    return () => URL.revokeObjectURL(zipUrl);
  }, [zipUrl]);

  // Bring the finished world into view on the map, and the result to the top of the panel.
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    if (!done) return;
    const b = done.opts.bbox;
    setFocus({ center: [(b.west + b.east) / 2, (b.south + b.north) / 2], bounds: [b.west, b.south, b.east, b.north], key: Date.now() });
  }, [done]);

  const onPick = useCallback((place: Place) => {
    setFocus({ center: place.center, bounds: place.bounds, key: Date.now() });
    // Put a fresh area on the place so there is something to adjust right away.
    let side = 600;
    if (place.bounds) {
      const s = bboxSizeMeters({ west: place.bounds[0], south: place.bounds[1], east: place.bounds[2], north: place.bounds[3] });
      side = Math.min(1000, Math.max(300, Math.min(s.width, s.height) * 0.6));
    }
    setRoi(bboxAround({ lng: place.center[0], lat: place.center[1] }, side, side));
    setName(place.label);
    setNameEdited(false);
    setDrawing(false);
  }, []);

  const startBuild = () => {
    if (!roi || !scale) return;
    setDownloaded(false);
    setDrawing(false);
    build({ bbox: roi, scale, name: name.trim() || 'Real World', gameMode, edition }, mapillaryToken.trim());
  };

  const download = () => {
    if (!done || !zipUrl) return;
    const a = document.createElement('a');
    a.href = zipUrl;
    a.download = done.result.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setDownloaded(true);
    requestAnimationFrame(() => installRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const again = () => {
    reset();
    setDownloaded(false);
  };

  const credits = (
    <footer className="credits">
      Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors; buildings also from{' '}
      <a href="https://overturemaps.org">Overture Maps Foundation</a>. Land cover © <a href="https://esa-worldcover.org">ESA WorldCover</a> project 2021, from Copernicus Sentinel
      data. Tree heights: <a href="https://registry.opendata.aws/dataforgood-fb-forests/">Meta and World Resources Institute</a>. Terrain from{' '}
      <a href="https://mapterhorn.com/attribution">Mapterhorn</a> and <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen terrain tiles</a>. Measured
      roofs in the Netherlands: © <a href="https://docs.3dbag.nl/en/copyright/">3DBAG by tudelft3d and 3DGI</a>; building heights in Switzerland: ©{' '}
      <a href="https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices">swisstopo</a>. Wall colours of some buildings from street photographs by{' '}
      <a href="https://panoramax.fr">Panoramax</a> contributors; single trees from the registers of Berlin, Hamburg (Freie und Hansestadt Hamburg, BUKEA), Vienna (Stadt Wien,
      data.wien.gv.at), Paris (Ville de Paris), Amsterdam and New York; with a token, street furniture detected by <a href="https://www.mapillary.com">Mapillary</a>. Not an
      official Minecraft product; not approved by or associated with Mojang or Microsoft. <a href="https://github.com/lukas-k/world-cloner">Source code</a>.
    </footer>
  );

  return (
    <div className="app">
      <aside className="panel">
        <div className="panel-scroll" ref={scrollRef}>
          <header className="brand">
            <Logo />
            <div>
              <h1>World Cloner</h1>
              <p>Turn a real place into a Minecraft world.</p>
            </div>
          </header>

          {done ? (
            <div className="result">
              <h2>Your world is ready</h2>
              {overlay && <img className="preview" src={overlay.url} alt={`Top-down view of the world ${done.result.folderName}`} />}
              <p className="facts">
                {number(done.result.stats.widthBlocks)} × {number(done.result.stats.heightBlocks)} blocks
                {done.result.stats.hasMapData && (
                  <>
                    {' '}
                    with {number(done.result.stats.buildings)} buildings, {done.result.stats.roadKm.toFixed(1)} km of roads, {number(done.result.stats.trees)} trees and{' '}
                    {number(done.result.stats.signs)} names and numbers to read
                  </>
                )}
                . You start in the middle of the map{done.result.stats.ring > 0 && <>, with {number(done.result.stats.ring)} blocks of the surrounding land on every side</>}.
              </p>
              {done.tokenRefused && (
                <p className="notice">Mapillary gave nothing for the access token, so its street furniture was left out. Check the token; it starts with MLY.</p>
              )}
              {(done.result.stats.measured > 0 || done.result.stats.coloured > 0 || done.result.stats.detected > 0 || done.result.stats.listedTrees > 0) && (
                <p className="facts">
                  {done.result.stats.measured > 0 && <>{number(done.result.stats.measured)} buildings have the height or roof measured for them from the air. </>}
                  {done.result.stats.coloured > 0 && <>{number(done.result.stats.coloured)} have walls as street photographs show them. </>}
                  {done.result.stats.listedTrees > 0 && <>{number(done.result.stats.listedTrees)} trees are the ones in the city's register, each of its kind. </>}
                  {done.result.stats.detected > 0 && <>{number(done.result.stats.detected)} benches, lamps and other street furniture were added from Mapillary.</>}
                </p>
              )}
              {done.result.stats.places.length > 0 && (
                <p className="facts">
                  A book where you start lists what there is to see: {done.result.stats.places.slice(0, 6).join(', ')}
                  {done.result.stats.places.length > 6 && ' and more'}.
                </p>
              )}
              {!done.result.stats.hasMapData && (
                <p className="notice">The map servers did not answer, so this world has terrain only: no buildings, roads or water. Build it again in a minute to get them.</p>
              )}
              {done.result.stats.mapSource === 'tiles' && (
                <p className="note">
                  The detailed map server did not answer, so roads, water and land cover come from the simpler base map: single trees are missing. Building it again may get the
                  full detail.
                </p>
              )}
              {done.result.stats.verticalMetersPerBlock > done.opts.scale * 1.05 && (
                <p className="notice">
                  This area is taller than a Minecraft world. Heights are squeezed to {done.result.stats.verticalMetersPerBlock.toFixed(1)} m per block so the peaks fit.
                </p>
              )}
              {done.opts.edition === 'bedrock' && (
                <p className="note">
                  A Bedrock world has the land, the streets, the buildings and their insides. What only Java Edition can show is left out: names and numbers to read, cars, the maps
                  on the board, villagers and the goals.
                </p>
              )}
              {handheld && done.opts.edition !== 'bedrock' && (
                <p className="notice">
                  This world is for Minecraft: Java Edition, which runs on computers. It will not open in Minecraft on a phone or tablet. Download it here and send the file to your
                  computer, or open this page there.
                </p>
              )}
              <button type="button" className="btn btn-primary" onClick={download}>
                {downloaded ? 'Download again' : 'Download world'}
                <span className="btn-meta">{megabytes(done.result.zip.byteLength)}</span>
              </button>
              {downloaded ? (
                <div ref={installRef} className="after-download">
                  <p className="saved" role="status">
                    Saved as <code>{done.result.fileName}</code> in your Downloads folder.
                  </p>
                  {done.opts.edition === 'bedrock' ? (
                    <BedrockGuide fileName={done.result.fileName} worldName={done.opts.name} />
                  ) : (
                    <InstallGuide folderName={done.result.folderName} fileName={done.result.fileName} minVersion={VERSION_NAME} />
                  )}
                </div>
              ) : (
                <p className="aside">
                  {done.opts.edition === 'bedrock' ? `For Minecraft: Bedrock Edition ${BEDROCK_VERSION_NAME} or newer.` : `For Minecraft: Java Edition ${VERSION_NAME} or newer.`}{' '}
                  Install steps appear once you have downloaded it.
                </p>
              )}
              <button type="button" className="btn btn-quiet" onClick={again}>
                Make another world
              </button>
              {credits}
            </div>
          ) : (
            <>
              <ol className="steps" inert={building}>
                <li>
                  <h2>
                    <span className="num">1</span>Find a place
                  </h2>
                  <PlaceSearch onPick={onPick} disabled={building} />
                </li>

                <li>
                  <h2>
                    <span className="num">2</span>Mark the area
                  </h2>
                  {drawing ? (
                    <p className="hint is-live">Drag a rectangle on the map, or click once to drop a square. Esc cancels.</p>
                  ) : roi && size ? (
                    <p className="hint">
                      <span className="measure">
                        {formatDistance(size.width)} × {formatDistance(size.height)}
                      </span>
                      Drag the yellow box to move it, or its corners to resize.
                    </p>
                  ) : (
                    <p className="hint">No area yet. Draw one on the map.</p>
                  )}
                  <button type="button" className={`btn ${drawing ? 'btn-quiet' : 'btn-secondary'}`} onClick={() => setDrawing((d) => !d)}>
                    {drawing ? 'Cancel drawing' : roi ? 'Draw a new area' : 'Draw area'}
                  </button>
                  {roi && finest === null && <p className="notice">That is more than 20 km across, which is too much for one world. Shrink the box to continue.</p>}
                </li>

                <li>
                  <h2>
                    <span className="num">3</span>Choose the detail
                  </h2>
                  <div className="detail" role="radiogroup" aria-label="Detail">
                    {SCALES.map((s) => {
                      const fits = roi ? fitsScale(roi, s) : true;
                      return (
                        <label key={s} className={`detail-option${scale === s ? ' is-on' : ''}${fits ? '' : ' is-off'}`}>
                          <input type="radio" name="detail" checked={scale === s} disabled={!fits} onChange={() => setPreferred(s)} />
                          <span className="detail-title">{DETAIL[s].title}</span>
                          <span className="detail-shows">{fits ? DETAIL[s].shows : `Area too large, fits up to ${Math.floor((MAX_BLOCKS * s) / 1000)} km`}</span>
                        </label>
                      );
                    })}
                  </div>

                  <label className="field">
                    <span>World name</span>
                    <input
                      type="text"
                      value={name}
                      maxLength={48}
                      onChange={(e) => {
                        setName(e.target.value);
                        setNameEdited(true);
                      }}
                    />
                  </label>

                  <fieldset className="field mode">
                    <legend>Game mode</legend>
                    <label className={gameMode === 'creative' ? 'is-on' : undefined}>
                      <input type="radio" name="mode" checked={gameMode === 'creative'} onChange={() => setGameMode('creative')} />
                      Creative
                    </label>
                    <label className={gameMode === 'survival' ? 'is-on' : undefined}>
                      <input type="radio" name="mode" checked={gameMode === 'survival'} onChange={() => setGameMode('survival')} />
                      Survival
                    </label>
                  </fieldset>

                  <fieldset className="field mode">
                    <legend>Minecraft</legend>
                    <label className={edition === 'java' ? 'is-on' : undefined}>
                      <input type="radio" name="edition" checked={edition === 'java'} onChange={() => setEdition('java')} />
                      Java Edition
                    </label>
                    <label className={edition === 'bedrock' ? 'is-on' : undefined}>
                      <input type="radio" name="edition" checked={edition === 'bedrock'} onChange={() => setEdition('bedrock')} />
                      Bedrock Edition
                    </label>
                  </fieldset>
                  <p className="aside">
                    {edition === 'java'
                      ? 'Java Edition runs on Windows, macOS and Linux, and shows everything a world has.'
                      : 'Bedrock Edition runs on phones, tablets, consoles and Windows. Its worlds have no names to read, cars, maps or goals.'}
                  </p>

                  <details className="field extra">
                    <summary>More street furniture, with a Mapillary token</summary>
                    <p>
                      Mapillary finds benches, street lamps, hydrants, bins and post boxes in street photographs. It gives them only to holders of a free access token. Paste yours
                      and the ones nobody has mapped are added. The token stays in this browser and is sent to Mapillary only.
                    </p>
                    <label>
                      <span>Access token</span>
                      <input type="password" autoComplete="off" spellCheck={false} value={mapillaryToken} placeholder="MLY|…" onChange={(e) => keepToken(e.target.value)} />
                    </label>
                    <p>
                      <a href="https://www.mapillary.com/dashboard/developers" target="_blank" rel="noreferrer">
                        Get a token from Mapillary
                      </a>
                    </p>
                  </details>
                </li>
              </ol>
              {credits}
            </>
          )}
        </div>

        {!done && (
          <div className="build">
            {state.phase === 'error' && (
              <p className="notice is-error" role="alert">
                {state.message} Check your connection and build again.
              </p>
            )}
            {building ? (
              <div className="progress" role="status" aria-live="polite">
                <div className="progress-head">
                  <span>{state.stage}</span>
                  <span className="progress-pct">{Math.round(state.fraction * 100)}%</span>
                </div>
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${Math.max(2, state.fraction * 100)}%` }} />
                </div>
                <button type="button" className="btn btn-quiet" onClick={reset}>
                  Cancel
                </button>
              </div>
            ) : (
              <>
                <button type="button" className="btn btn-primary" disabled={!roi || !scale} onClick={startBuild}>
                  Build world
                  {blocks && (
                    <span className="btn-meta">
                      {number(blocks.w)} × {number(blocks.h)} blocks
                    </span>
                  )}
                </button>
                <p className="aside">Built in your browser from open map data. No account needed.</p>
              </>
            )}
          </div>
        )}
      </aside>

      <main className="stage">
        <MapView
          roi={done ? done.opts.bbox : roi}
          scale={done ? done.opts.scale : scale}
          drawing={drawing}
          locked={building || done !== null}
          focus={focus}
          overlay={overlay}
          onRoiChange={setRoi}
          onDrawEnd={() => setDrawing(false)}
          initialView={{ center: START.center, zoom: 14.6 }}
        />
        {drawing && <div className="stage-tip">Drag to mark the area</div>}
      </main>
    </div>
  );
}
