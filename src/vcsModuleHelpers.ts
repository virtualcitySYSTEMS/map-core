import { getLogger as getLoggerByName, type Logger } from '@vcsuite/logger';
import Viewpoint, { type ViewpointOptions } from './util/viewpoint.js';
import { getObjectFromClassRegistry } from './classRegistry.js';
// eslint-disable-next-line import/no-named-default
import type { default as Layer, LayerOptions } from './layer/layer.js';
// eslint-disable-next-line import/no-named-default
import type { default as VcsMap, VcsMapOptions } from './map/vcsMap.js';
import type {
  // eslint-disable-next-line import/no-named-default
  default as StyleItem,
  StyleItemOptions,
} from './style/styleItem.js';
import type { TileProviderOptions } from './layer/tileProvider/tileProvider.js';
import type {
  // eslint-disable-next-line import/no-named-default
  default as AbstractFeatureProvider,
  AbstractFeatureProviderOptions,
} from './featureProvider/abstractFeatureProvider.js';
import type VcsApp from './vcsApp.js';
import type { CompositeFeatureProviderOptions } from './featureProvider/compositeFeatureProvider.js';
import CompositeFeatureProvider from './featureProvider/compositeFeatureProvider.js';
import type {
  // eslint-disable-next-line import/no-named-default
  default as AbstractAttributeProvider,
  AbstractAttributeProviderOptions,
} from './featureProvider/abstractAttributeProvider.js';

function getLogger(): Logger {
  return getLoggerByName('init');
}

export type ModuleLayerOptions = LayerOptions & {
  style?: string | StyleItemOptions;
  highlightStyle?: string | StyleItemOptions;
  tileProvider?: TileProviderOptions;
  attributeProvider?: AbstractAttributeProviderOptions;
};

export function deserializeMap(
  vcsApp: VcsApp,
  mapConfig: VcsMapOptions,
): VcsMap | null {
  const map = getObjectFromClassRegistry(vcsApp.mapClassRegistry, mapConfig);
  if (map) {
    map.layerCollection = vcsApp.layers;
  }

  return map;
}

export function deserializeViewpoint(
  viewpointObject: ViewpointOptions,
): null | Viewpoint {
  const viewpoint = new Viewpoint(viewpointObject);
  if (viewpoint.isValid()) {
    return viewpoint;
  }
  getLogger().warning(`Viewpoint ${String(viewpointObject.name)} is not valid`);
  return null;
}

export function deserializeFeatureProvider(
  vcsApp: VcsApp,
  options:
    | AbstractFeatureProviderOptions
    | CompositeFeatureProviderOptions
    | AbstractAttributeProviderOptions,
): AbstractAttributeProvider | AbstractFeatureProvider | null {
  if (options.type === CompositeFeatureProvider.className) {
    const {
      featureProviders: featureProviderOptions,
      attributeProviders: attributeProviderOptions,
    } = options as CompositeFeatureProviderOptions;

    const featureProviders = featureProviderOptions
      .map((fpConfig) => deserializeFeatureProvider(vcsApp, fpConfig))
      .filter((fp): fp is AbstractFeatureProvider => !!fp);

    const attributeProviders = attributeProviderOptions
      .map((apConfig) => deserializeFeatureProvider(vcsApp, apConfig))
      .filter((ap): ap is AbstractAttributeProvider => !!ap);

    return new CompositeFeatureProvider({
      ...options,
      featureProviders,
      attributeProviders,
    });
  }

  if (options.type) {
    return getObjectFromClassRegistry(
      vcsApp.featureProviderClassRegistry,
      options,
    );
  }

  return null;
}

export function deserializeLayer(
  vcsApp: VcsApp,
  layerConfig: ModuleLayerOptions,
): Layer | null {
  let style: StyleItem | undefined | null;
  if (layerConfig.style) {
    if (typeof layerConfig.style === 'string') {
      style = vcsApp.styles.getByKey(layerConfig.style);
    } else {
      style = getObjectFromClassRegistry(
        vcsApp.styleClassRegistry,
        layerConfig.style,
      );
    }
  }
  let highlightStyle: StyleItem | undefined | null;
  if (layerConfig.highlightStyle) {
    if (typeof layerConfig.highlightStyle === 'string') {
      highlightStyle = vcsApp.styles.getByKey(layerConfig.highlightStyle);
    } else {
      highlightStyle = getObjectFromClassRegistry(
        vcsApp.styleClassRegistry,
        layerConfig.highlightStyle,
      );
    }
  }

  let tileProvider;
  if (layerConfig.tileProvider) {
    tileProvider = getObjectFromClassRegistry(
      vcsApp.tileProviderClassRegistry,
      layerConfig.tileProvider,
    );
  }

  let attributeProvider;
  if (layerConfig.attributeProvider) {
    attributeProvider = deserializeFeatureProvider(
      vcsApp,
      layerConfig.attributeProvider,
    ) as AbstractAttributeProvider | null;
  }

  let featureProvider;
  if (layerConfig.featureProvider) {
    featureProvider = deserializeFeatureProvider(
      vcsApp,
      layerConfig.featureProvider,
    );
  }

  return getObjectFromClassRegistry(vcsApp.layerClassRegistry, {
    ...layerConfig,
    style,
    highlightStyle,
    tileProvider,
    featureProvider,
    attributeProvider,
  });
}

export function serializeLayer(
  vcsApp: VcsApp,
  layer: Layer,
): ModuleLayerOptions {
  const serializedLayer: ModuleLayerOptions = layer.toJSON();
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  serializedLayer.zIndex = layer[vcsApp.layers.zIndexSymbol] as number;
  // FeatureLayer omits styles that look like the default. A registered style still needs its name
  // when saving a module or capturing a shadow, even if an override currently looks like the default.
  if (serializedLayer.style === undefined) {
    const { style } = layer as Layer & { readonly style?: StyleItem };
    if (style && vcsApp.styles.getByKey(style.name) === style) {
      serializedLayer.style = style.name;
    }
  }
  if (
    (serializedLayer.style as StyleItemOptions | undefined)?.name &&
    vcsApp.styles.hasKey((serializedLayer.style as StyleItemOptions).name)
  ) {
    serializedLayer.style = (serializedLayer.style as StyleItemOptions).name;
  }
  if (
    (serializedLayer.highlightStyle as StyleItemOptions | undefined)?.name &&
    vcsApp.styles.hasKey(
      (serializedLayer.highlightStyle as StyleItemOptions).name,
    )
  ) {
    serializedLayer.highlightStyle = (
      serializedLayer.highlightStyle as StyleItemOptions
    ).name;
  }
  return serializedLayer;
}

/**
 * The position of a layer, which takes the key of another layer: the position of the displaced layer, if both have the
 * same z index, otherwise null for the z index position.
 * Pass the zIndexSymbol of the layer collection, if its layers are serialized with their local z index, as by
 * serializeLayer: the z index of a moved layer differs from its local one, which is the one in its config.
 */
export function getLayerIndex(
  incoming: Layer,
  displaced?: Layer,
  index?: number,
  zIndexSymbol?: symbol,
): number | null | undefined {
  const localZIndex =
    zIndexSymbol &&
    (displaced as Partial<Record<symbol, number>> | undefined)?.[zIndexSymbol];
  if (incoming.zIndex !== (localZIndex ?? displaced?.zIndex)) {
    return null;
  }
  return index;
}

/**
 * Destroys the items of a collection, then the collection. An error of an item is logged, so the others are still
 * destroyed.
 */
export function destroyCollection(
  collection: Iterable<{ destroy?: () => void; isDestroyed?: boolean }> & {
    destroy: () => void;
  },
): void {
  [...collection].forEach((i) => {
    if (i.destroy && !i.isDestroyed) {
      try {
        i.destroy();
      } catch (error) {
        getLogger().error('Failed to destroy an item of a collection', error);
      }
    }
  });
  collection.destroy();
}
