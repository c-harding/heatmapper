import { toGeoJSON } from '@mapbox/polyline';
import { type MapItem } from '@strava-heatmapper/shared/interfaces';
import { type Feature, type FeatureCollection, type LineString } from 'geojson';
import {
  type ControlPosition,
  type ExpressionSpecification,
  type GeoJSONSource,
  type GeoJSONSourceSpecification,
  type IControl,
  type LineLayerSpecification,
  type Map as MapboxMap,
  type MapMouseEvent,
  type Point,
  type PointLike,
} from 'mapbox-gl';
import { nextTick, watch } from 'vue';

import { useNetworkStore } from '@/stores/NetworkStore';
import { useSelectionStore } from '@/stores/SelectionStore';

import { MapStyle } from '../MapStyle';

export interface MapProperties {
  id: string;
}

type RGB = [r: number, g: number, b: number];

export enum MapSourceLayer {
  BACKGROUND = 'background',
  LINES = 'lines',
  SELECTED = 'selected',
}

const colorOpacityFromZoom = (
  [r, g, b]: RGB,
  ...pairs: [zoom: number, opacity: number][]
): ExpressionSpecification =>
  fromZoom(...pairs.map(([zoom, a]) => [zoom, ['rgba', r, g, b, a]] as const));

const fromZoom = (
  ...pairs: (readonly [zoom: number, value: unknown])[]
): ExpressionSpecification => [
  'interpolate',
  ['linear'],
  ['zoom'],
  ...pairs.flatMap(([zoomLevel, value]) => [zoomLevel, value]),
];

const makeGeoJsonData = (
  mapItems: readonly MapItem[] = [],
): FeatureCollection<LineString, MapProperties> => ({
  type: 'FeatureCollection',
  features: mapItems
    .filter((item) => item.map)
    .map<Feature<LineString, MapProperties>>((item) => ({
      type: 'Feature',
      properties: {
        id: item.id,
      },
      geometry: toGeoJSON(item.map),
    })),
});

const makeGeoJson = (mapItems: readonly MapItem[] = []): GeoJSONSourceSpecification => ({
  type: 'geojson',
  data: makeGeoJsonData(mapItems),
});

interface LayerDef {
  source: string;
  color: ExpressionSpecification | string;
  width: ExpressionSpecification | number;
  opacity?: number;
}

const lineWidth = fromZoom([5, 1], [14, 4], [22, 8]);
const selectedWidth = fromZoom([5, 4], [14, 8]);

const satelliteViews = new Set([MapStyle.SATELLITE, MapStyle.HYBRID]);

const darkViews = new Set([MapStyle.MINIMAL_DARK, MapStyle.NATURAL_DARK]);

export type MapTone = 'light' | 'dark' | 'imagery';

export const toneForStyle = (style: MapStyle): MapTone => {
  if (satelliteViews.has(style)) return 'imagery';
  return darkViews.has(style) ? 'dark' : 'light';
};

const colorsForStyle = (style: MapStyle): Record<'lines' | 'medium' | 'hot', RGB> => {
  const F = 255;
  const tone = toneForStyle(style);
  if (tone === 'imagery') {
    return { lines: [F, 0, F], medium: [F, 0, F], hot: [F, 0, F] };
  } else if (tone === 'dark') {
    return { lines: [F, 0x3d, 0x9a], medium: [F, 0xa2, 0x3a], hot: [F, 0xf7, 0xe0] };
  } else {
    return { lines: [0, 0, F], medium: [F, 0, 0], hot: [F, F, 0] };
  }
};

export const getLayersForStyle = (
  style: MapStyle,
): Record<'background' | 'lines' | 'medium' | 'hot' | 'selected', LayerDef> => ({
  background: {
    source: MapSourceLayer.BACKGROUND,
    color: '#7f7f7f',
    width: lineWidth,
    opacity: 0.4,
  },
  lines: {
    source: MapSourceLayer.LINES,
    color: colorOpacityFromZoom(colorsForStyle(style).lines, [5, 0.75], [10, 0.35]),
    width: lineWidth,
  },
  medium: {
    source: MapSourceLayer.LINES,
    color: colorOpacityFromZoom(colorsForStyle(style).medium, [5, 0.2], [10, 0.08]),
    width: lineWidth,
  },
  hot: {
    source: MapSourceLayer.LINES,
    color: colorOpacityFromZoom(colorsForStyle(style).hot, [5, 0.1], [10, 0.04]),
    width: lineWidth,
  },
  selected: {
    source: MapSourceLayer.SELECTED,
    color: '#0CF',
    width: selectedWidth,
  },
});

const buildLineLayer = (id: string, layer: LayerDef): LineLayerSpecification => ({
  id,
  type: 'line',
  source: layer.source,
  layout: { 'line-join': 'round', 'line-cap': 'round' },
  paint: {
    'line-color': layer.color,
    'line-width': layer.width,
    'line-opacity': layer.opacity ?? 1,
  },
});

/** The corner this app never fills, where a control waits to be moved to its parent. */
const STAGING_POSITION: ControlPosition = 'left';

/** Add a control to a parent of our choosing, registered as map.addControl would. */
export function addControl<T extends IControl>(map: MapboxMap, parent: HTMLElement, control: T): T {
  const staging = map.getContainer().querySelector(`.mapboxgl-ctrl-${STAGING_POSITION}`);

  if (!staging) {
    console.error(`No .mapboxgl-ctrl-${STAGING_POSITION} to stage a control in`, control);
    return control;
  }
  if (staging.childElementCount) {
    console.warn(`Expected .mapboxgl-ctrl-${STAGING_POSITION} to be empty`, [...staging.children]);
  }

  map.addControl(control, STAGING_POSITION);

  // A position without "bottom" in its name appends, so the control just added is the last child
  const staged = staging.lastElementChild;
  if (staged) parent.appendChild(staged);
  else console.error('Staged control left no element to move', control);

  return control;
}

export const addLayersToMap = (map: MapboxMap, style: MapStyle) => {
  Object.values(MapSourceLayer).forEach(
    (id) => map.getSource(id) ?? map.addSource(id, makeGeoJson()),
  );

  Object.entries(getLayersForStyle(style)).forEach(([id, layer]) => {
    if (map.getLayer(id)) map.removeLayer(id);
    map.addLayer(buildLineLayer(id, layer));
  });
};

export const applyMapItems = (
  map: MapboxMap,
  next: readonly MapItem[],
  sourceID: MapSourceLayer,
): void => {
  const source = map.getSource<GeoJSONSource>(sourceID);
  source?.setData(makeGeoJsonData(next));
};

const surround = (point: Point, offset: number): [PointLike, PointLike] => [
  [point.x - offset, point.y + offset],
  [point.x + offset, point.y - offset],
];

interface UseMapSelectionConfig {
  flyToSelection: () => void;
}

interface UseMapSelection {
  click: (e: MapMouseEvent) => void;
}

export const useMapSelection = ({ flyToSelection }: UseMapSelectionConfig): UseMapSelection => {
  const selectionStore = useSelectionStore();
  const networkStore = useNetworkStore();

  watch(selectionStore.selected, () => {
    if (selectionStore.updateSource !== 'map') {
      nextTick(() => flyToSelection());
    }
  });

  const click = (e: MapMouseEvent): void => {
    const map = e.target;
    const originalEvent = e.originalEvent;
    // Ignore duplicate clicks
    if (originalEvent.detail > 1) return;

    const keepExisting = originalEvent.metaKey || originalEvent.ctrlKey;

    for (let i = 0; i < 5; i += 1) {
      const neighbours = map.queryRenderedFeatures(surround(e.point, i), {
        layers: [MapSourceLayer.LINES, MapSourceLayer.SELECTED],
      });
      if (neighbours.length > 0) {
        const { id } = neighbours[0].properties as MapProperties;
        // On the network page a line stands for its whole cluster
        const ids = networkStore.active ? networkStore.clusterOf(id) : id;
        selectionStore.select(ids, 'map', keepExisting);
        return;
      }
    }
    selectionStore.select([], 'map', keepExisting);
  };

  return { click };
};
