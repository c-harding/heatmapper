import mapboxgl from 'mapbox-gl';
import mlcontour from 'maplibre-contour';

/** The tiles a style names to draw contours, as `contours://{z}/{x}/{y}` */
const SCHEME = 'contours://';

/** Made for the first contour tile, as it starts a worker that styles without contours never need */
const getContourGenerator = (() => {
  let generator: { demSource: InstanceType<typeof mlcontour.DemSource>; url: string } | undefined;
  return () => {
    if (generator) return generator;
    const demSource = new mlcontour.DemSource({
      url: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp',
      encoding: 'terrarium',
      maxzoom: 12,
      worker: true,
      // A screen's worth and its surroundings, at about 1 MiB for each decoded tile
      cacheSize: 30,
    });
    // Mapbox Terrain's intervals, with level 0–3 marking the lines its index calls 1, 2, 5 and 10
    const url = demSource.contourProtocolUrl({
      thresholds: {
        11: [100, 200, 500, 1000],
        12: [50, 100, 250, 500],
        13: [20, 40, 100, 200],
        14: [10, 20, 50, 100],
      },
      contourLayer: 'contour',
      elevationKey: 'ele',
      levelKey: 'level',
      overzoom: 2,
      buffer: 1,
    });
    return (generator = { demSource, url });
  };
})();

/** The parts of mapbox-gl's tile and vector source that are used here, which it does not export */
interface Tile {
  tileID: { canonical: { x: number; y: number; z: number; url(): string } };
  request?: { cancel(): void };
}
type Callback = (error?: Error | null) => void;
interface VectorSource {
  loadTile(tile: Tile, callback: Callback): void;
}
type VectorSourceArgs = [id: string, options: { tiles?: string[] }, ...rest: unknown[]];

const VectorTileSource = mapboxgl.Style.getSourceType('vector') as unknown as new (
  ...args: VectorSourceArgs
) => VectorSource;

/**
 * A vector source that generates contours:// tiles itself, as MapLibre's addProtocol would.
 *
 * It has to be registered as the vector type, the only one mapbox-gl places labels from, so every
 * other vector source is made as mapbox-gl's own instead.
 *
 * Each tile reaches mapbox-gl as a blob: URL, which its worker then loads like any other.
 */
class ContourVectorSource extends VectorTileSource {
  constructor(...args: VectorSourceArgs) {
    if (!args[1].tiles?.[0]?.startsWith(SCHEME)) return new VectorTileSource(...args);
    super(...args);
  }

  loadTile(tile: Tile, callback: Callback) {
    const { demSource, url: pattern } = getContourGenerator();
    const { z, x, y } = tile.tileID.canonical;
    const url = pattern.replace('{z}', `${z}`).replace('{x}', `${x}`).replace('{y}', `${y}`);
    const controller = new AbortController();
    tile.request = { cancel: () => controller.abort() };

    demSource.contourProtocolV4({ url }, controller).then(
      ({ data }) => {
        const blobUrl = URL.createObjectURL(new Blob([data]));
        // Read once by the load below, and gone again before anything else asks
        tile.tileID.canonical.url = () => {
          delete (tile.tileID.canonical as Partial<Tile['tileID']['canonical']>).url;
          return blobUrl;
        };
        super.loadTile(tile, (error) => {
          URL.revokeObjectURL(blobUrl);
          callback(error);
        });
      },
      (error: Error) => {
        if (!controller.signal.aborted) callback(error);
      },
    );
  }
}

/** Let styles draw contours:// tiles. Every other vector source loads as before. */
export function addContourSource() {
  mapboxgl.Style.setSourceType(
    'vector',
    ContourVectorSource as unknown as Parameters<typeof mapboxgl.Style.setSourceType>[1],
  );
}
