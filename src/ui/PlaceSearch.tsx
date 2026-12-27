import { type FormEvent, useId, useRef, useState } from 'react';

export interface Place {
  label: string;
  detail: string;
  center: [number, number];
  /** west, south, east, north */
  bounds?: [number, number, number, number];
}

// Place search by OpenStreetMap's Nominatim. Its usage policy allows one
// request a second and no search-as-you-type, so a search runs only when the
// user asks for one.
const NOMINATIM = 'https://nominatim.openstreetmap.org';
const MIN_GAP_MS = 1100;
let lastRequest = 0;

/** Space requests out, whichever part of the page makes them. */
async function politely<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  const wait = Math.max(0, lastRequest + MIN_GAP_MS - Date.now());
  lastRequest = Date.now() + wait;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  signal.throwIfAborted();
  return run();
}

interface NominatimPlace {
  name?: string;
  display_name: string;
  lat: string;
  lon: string;
  /** south, north, west, east */
  boundingbox?: [string, string, string, string];
}

async function searchPlaces(query: string, signal: AbortSignal): Promise<Place[]> {
  const res = await politely(signal, () => fetch(`${NOMINATIM}/search?format=jsonv2&limit=6&accept-language=en&q=${encodeURIComponent(query)}`, { signal }));
  if (!res.ok) throw new Error('search failed');
  const found = (await res.json()) as NominatimPlace[];
  return found.map((p) => {
    const parts = p.display_name.split(', ');
    const label = p.name || parts[0] || 'Unnamed place';
    const rest = parts[0] === label ? parts.slice(1) : parts;
    // Town, region, country is plenty to tell places apart.
    const detail = rest.length > 3 ? [rest[0], ...rest.slice(-2)].join(', ') : rest.join(', ');
    const b = p.boundingbox?.map(Number);
    return { label, detail, center: [Number(p.lon), Number(p.lat)], bounds: b && b.every(Number.isFinite) ? [b[2], b[0], b[3], b[1]] : undefined };
  });
}

export function PlaceSearch({ onPick, disabled }: { onPick: (place: Place) => void; disabled?: boolean }) {
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<'idle' | 'searching' | 'empty' | 'failed'>('idle');
  const listId = useId();
  const running = useRef<AbortController | null>(null);
  /** The query the listed places belong to. */
  const listedFor = useRef('');

  const pick = (place: Place) => {
    setQuery(place.label);
    listedFor.current = place.label;
    setOpen(false);
    onPick(place);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    if (q.length < 2) return;
    // Enter on a list that is already showing picks from it.
    if (open && places.length > 0 && listedFor.current === q) {
      pick(places[active]);
      return;
    }
    running.current?.abort();
    const abort = new AbortController();
    running.current = abort;
    setStatus('searching');
    searchPlaces(q, abort.signal)
      .then((found) => {
        listedFor.current = q;
        setPlaces(found);
        setActive(0);
        setOpen(true);
        setStatus(found.length ? 'idle' : 'empty');
      })
      .catch(() => {
        if (!abort.signal.aborted) setStatus('failed');
      });
  };

  const listed = open && places.length > 0;
  return (
    <form className="search" role="search" onSubmit={submit}>
      <div className="search-row">
        <input
          type="search"
          role="combobox"
          aria-expanded={listed}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label="Search for a place"
          placeholder="City, address, mountain, lake"
          value={query}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(false);
            if (status !== 'searching') setStatus('idle');
          }}
          onBlur={() => setTimeout(() => setOpen(false), 120)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && places.length > 0) {
              e.preventDefault();
              setOpen(true);
              setActive((a) => Math.min(places.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Escape') {
              setOpen(false);
            }
          }}
        />
        <button type="submit" className="btn btn-secondary search-go" disabled={disabled || status === 'searching' || query.trim().length < 2}>
          {status === 'searching' ? 'Searching' : 'Search'}
        </button>
      </div>
      {listed && (
        <ul className="search-results" id={listId} role="listbox">
          {places.map((place, i) => (
            <li
              key={`${place.label}-${place.center.join(',')}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : undefined}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(place);
              }}
            >
              <span className="search-name">{place.label}</span>
              {place.detail && <span className="search-detail">{place.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {status === 'empty' && <p className="note">No place found for that. Try a different spelling or a nearby town.</p>}
      {status === 'failed' && <p className="note">Search is not answering. You can still move the map by hand.</p>}
    </form>
  );
}

/** Best short name for whatever is at a coordinate, for naming the world. */
export async function nameOfPlace(lng: number, lat: number, signal: AbortSignal): Promise<string | null> {
  const res = await politely(signal, () => fetch(`${NOMINATIM}/reverse?format=jsonv2&zoom=12&accept-language=en&lon=${lng.toFixed(4)}&lat=${lat.toFixed(4)}`, { signal }));
  if (!res.ok) return null;
  const json = (await res.json()) as { name?: string; address?: Record<string, string> };
  const a = json.address ?? {};
  return a.city ?? a.town ?? a.village ?? a.hamlet ?? a.municipality ?? (json.name || null) ?? a.county ?? a.state ?? null;
}
