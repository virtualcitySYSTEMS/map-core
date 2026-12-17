/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Logger } from '@vcsuite/logger';
import { getLogger as getLoggerByName } from '@vcsuite/logger';
import { v4 as uuidv4 } from 'uuid';
import { check } from '@vcsuite/check';
import type { VcsModuleConfig } from './vcsModule.js';
import VcsModule from './vcsModule.js';
import {
  destroyCollection,
  deserializeViewpoint,
  deserializeMap,
  getLayerIndex,
  serializeLayer,
  deserializeLayer,
} from './vcsModuleHelpers.js';
import { rebindStyleByName } from './styleReferences.js';
import type { OverrideCollection } from './util/overrideCollection.js';
import makeOverrideCollection from './util/overrideCollection.js';
import MapCollection from './util/mapCollection.js';
import VcsMap from './map/vcsMap.js';
import Layer from './layer/layer.js';
import Collection from './util/collection.js';
import ObliqueCollection from './oblique/obliqueCollection.js';
import Viewpoint from './util/viewpoint.js';
import type { StyleItemOptions } from './style/styleItem.js';
import StyleItem from './style/styleItem.js';
import IndexedCollection from './util/indexedCollection.js';
import VcsEvent from './vcsEvent.js';
import { setDefaultProjectionOptions } from './util/projection.js';
import ObliqueMap from './map/obliqueMap.js';
import OverrideClassRegistry from './overrideClassRegistry.js';
import type { FeatureProviderClass } from './classRegistry.js';
import {
  featureProviderClassRegistry,
  getObjectFromClassRegistry,
  layerClassRegistry,
  mapClassRegistry,
  styleClassRegistry,
  tileProviderClassRegistry,
} from './classRegistry.js';
import { detectBrowserLocale } from './util/locale.js';
import { moduleIdSymbol } from './moduleIdSymbol.js';
import type LayerCollection from './util/layerCollection.js';
import type TileProvider from './layer/tileProvider/tileProvider.js';
import type { HiddenObject } from './util/hiddenObjects.js';
import { createHiddenObjectsCollection } from './util/hiddenObjects.js';
import type { FlightInstanceOptions } from './util/flight/flightInstance.js';
import FlightInstance from './util/flight/flightInstance.js';
import FlightCollection from './util/flight/flightCollection.js';
import DisplayQuality from './util/displayQuality/displayQuality.js';
import VectorClusterGroup from './vectorCluster/vectorClusterGroup.js';
import type VectorClusterGroupCollection from './vectorCluster/vectorClusterGroupCollection.js';
import type { ClippingPolygonObjectOptions } from './util/clipping/clippingPolygonObject.js';
import ClippingPolygonObject from './util/clipping/clippingPolygonObject.js';
import ClippingPolygonObjectCollection from './util/clipping/clippingPolygonObjectCollection.js';

function getLogger(): Logger {
  return getLoggerByName('init');
}

export type VcsAppOptions = {
  _id?: string | undefined;
  name?: string | undefined;
  description?: string | undefined;
  properties?: Record<string, unknown>;
};

const vcsApps = new Map<string, VcsApp>();

export const defaultDynamicModuleId = '_defaultDynamicModule';

/**
 * @group Application
 */
class VcsApp {
  private _id: string;

  name: string | undefined;

  description: string | undefined;

  properties: Record<string, unknown> | undefined;

  private _defaultDynamicModule: VcsModule;

  private _dynamicModule: VcsModule;

  private _dynamicModuleIdChanged: VcsEvent<string>;

  /**
   * represents the current Locale.
   */
  private _locale: string;

  /**
   * fires if the current Locale changes.
   */
  private _localeChanged: VcsEvent<string>;

  private _mapClassRegistry: OverrideClassRegistry<typeof VcsMap>;

  private _maps: OverrideCollection<VcsMap, MapCollection>;

  private _layerClassRegistry: OverrideClassRegistry<typeof Layer>;

  private _layers: OverrideCollection<Layer, LayerCollection>;

  private _vectorClusterGroups: OverrideCollection<
    VectorClusterGroup,
    VectorClusterGroupCollection
  >;

  private _obliqueCollections: OverrideCollection<ObliqueCollection>;

  private _viewpoints: OverrideCollection<Viewpoint>;

  private _styleClassRegistry: OverrideClassRegistry<typeof StyleItem>;

  private _styles: OverrideCollection<StyleItem>;

  private _pendingModuleId?: string;

  private _modules: IndexedCollection<VcsModule>;

  private _hiddenObjects: OverrideCollection<HiddenObject>;

  private _clippingPolygons: OverrideCollection<ClippingPolygonObject>;

  private _flights: OverrideCollection<FlightInstance, FlightCollection>;

  private _displayQuality: DisplayQuality;

  private _destroyed: VcsEvent<void>;

  private _isDestroyed = false;

  private _moduleMutationChain: {
    running: boolean;
    items: Array<{
      moduleId: string;
      mutation: () => Promise<void>;
      resolve: () => void;
      reject: (reason?: any) => void;
    }>;
  };

  private _tileProviderClassRegistry: OverrideClassRegistry<
    typeof TileProvider
  >;

  private _featureProviderClassRegistry: OverrideClassRegistry<FeatureProviderClass>;

  /**
   * @param  options
   */
  constructor(options: VcsAppOptions = {}) {
    this._id = options?._id || uuidv4();
    this.name = options.name ?? this._id;
    this.description = options.description;
    this.properties = options.properties;
    this._defaultDynamicModule = new VcsModule({ _id: defaultDynamicModuleId });
    this._dynamicModule = this._defaultDynamicModule;

    const getDynamicModuleId = (): string => this._dynamicModule._id;
    const moduleOptions = {
      getDynamicModuleId,
      compareModulePriority: this.compareModulePriority.bind(this),
    };
    this._dynamicModuleIdChanged = new VcsEvent();
    this._locale = detectBrowserLocale();
    this._localeChanged = new VcsEvent();

    this._mapClassRegistry = new OverrideClassRegistry(mapClassRegistry);
    this._maps = makeOverrideCollection<VcsMap, MapCollection>(
      new MapCollection(),
      {
        ...moduleOptions,
        deserializeItem: deserializeMap.bind(null, this),
        ctor: VcsMap,
      },
    );
    this._layerClassRegistry = new OverrideClassRegistry(layerClassRegistry);
    this._layers = makeOverrideCollection<Layer, LayerCollection>(
      this._maps.layerCollection,
      {
        ...moduleOptions,
        serializeItem: serializeLayer.bind(null, this),
        deserializeItem: deserializeLayer.bind(null, this),
        ctor: Layer,
        determineShadowIndex: (incoming, displaced, index) =>
          getLayerIndex(incoming, displaced, index, this._layers.zIndexSymbol),
      },
    );
    this._layers.locale = this.locale;

    this._vectorClusterGroups = makeOverrideCollection(
      this._layers.vectorClusterGroups,
      {
        ...moduleOptions,
        deserializeItem: (config) => new VectorClusterGroup(config),
        ctor: VectorClusterGroup,
      },
    );

    this._obliqueCollections = makeOverrideCollection(new Collection(), {
      ...moduleOptions,
      deserializeItem: (config) => new ObliqueCollection(config),
      ctor: ObliqueCollection,
    });
    this._viewpoints = makeOverrideCollection(new Collection(), {
      ...moduleOptions,
      deserializeItem: deserializeViewpoint,
      ctor: Viewpoint,
    });

    this._styleClassRegistry = new OverrideClassRegistry(styleClassRegistry);

    this._styles = makeOverrideCollection(new Collection(), {
      ...moduleOptions,
      deserializeItem: (styleOptions: StyleItemOptions) =>
        getObjectFromClassRegistry(this._styleClassRegistry, styleOptions),
      ctor: StyleItem,
    });
    // layers reference styles by name: they get the style that takes the name, for example of a module overriding it
    rebindStyleByName(this._styles, this._layers);

    this._modules = new IndexedCollection('_id');
    this._modules.add(this._dynamicModule);

    this._hiddenObjects = createHiddenObjectsCollection(
      getDynamicModuleId,
      this._layers.globalHider,
      moduleOptions.compareModulePriority,
    );

    this._clippingPolygons = makeOverrideCollection(
      new ClippingPolygonObjectCollection(this),
      {
        ...moduleOptions,
        deserializeItem: (
          clippingPolygonOptions: ClippingPolygonObjectOptions,
        ) => new ClippingPolygonObject(clippingPolygonOptions),
      },
    );

    this._flights = makeOverrideCollection(new FlightCollection(this), {
      ...moduleOptions,
      deserializeItem: (flightOptions: FlightInstanceOptions) =>
        new FlightInstance(flightOptions),
    });

    this._displayQuality = new DisplayQuality(this);
    this._destroyed = new VcsEvent();
    this._moduleMutationChain = { running: false, items: [] };
    this._tileProviderClassRegistry = new OverrideClassRegistry(
      tileProviderClassRegistry,
    );
    this._featureProviderClassRegistry = new OverrideClassRegistry(
      featureProviderClassRegistry,
    );

    vcsApps.set(this._id, this);
  }

  get id(): string {
    return this._id;
  }

  get locale(): string {
    return this._locale;
  }

  /**
   * sets the locale of the vcsApp and the linked layerCollection.
   * This will trigger the localeChanged Event.
   * @param  value new locale with 2 letters
   */
  set locale(value: string) {
    check(value, String);

    if (value.length !== 2) {
      getLogger().warning(
        'Provide a valid locale, for example "en", "de" with max. 2 letters',
      );
      return;
    }
    if (this._locale !== value) {
      this._locale = value;
      this.layers.locale = value;
      this._localeChanged.raiseEvent(value);
    }
  }

  get localeChanged(): VcsEvent<string> {
    return this._localeChanged;
  }

  get maps(): OverrideCollection<VcsMap, MapCollection> {
    return this._maps;
  }

  get layers(): OverrideCollection<Layer, LayerCollection> {
    return this._layers;
  }

  get vectorClusterGroups(): OverrideCollection<
    VectorClusterGroup,
    VectorClusterGroupCollection
  > {
    return this._vectorClusterGroups;
  }

  get obliqueCollections(): OverrideCollection<ObliqueCollection> {
    return this._obliqueCollections;
  }

  get viewpoints(): OverrideCollection<Viewpoint> {
    return this._viewpoints;
  }

  get styles(): OverrideCollection<StyleItem> {
    return this._styles;
  }

  get hiddenObject(): OverrideCollection<HiddenObject> {
    return this._hiddenObjects;
  }

  get clippingPolygons(): OverrideCollection<ClippingPolygonObject> {
    return this._clippingPolygons;
  }

  get flights(): OverrideCollection<FlightInstance, FlightCollection> {
    return this._flights;
  }

  get displayQuality(): DisplayQuality {
    return this._displayQuality;
  }

  get destroyed(): VcsEvent<void> {
    return this._destroyed;
  }

  /** Modules load from lowest to highest priority. During parsing the incoming module is last. */
  compareModulePriority(incoming: string, live: string): number {
    const rank = (id: string): number =>
      id === this._pendingModuleId
        ? this._modules.size
        : this._modules.indexOfKey(id);
    const a = rank(incoming);
    const b = rank(live);
    return a < 0 || b < 0 ? 0 : a - b;
  }

  get modules(): VcsModule[] {
    return [...this._modules];
  }

  get moduleAdded(): VcsEvent<VcsModule> {
    return this._modules.added;
  }

  get moduleRemoved(): VcsEvent<VcsModule> {
    return this._modules.removed;
  }

  get dynamicModuleId(): string {
    return this._dynamicModule._id;
  }

  get dynamicModuleIdChanged(): VcsEvent<string> {
    return this._dynamicModuleIdChanged;
  }

  get mapClassRegistry(): OverrideClassRegistry<typeof VcsMap> {
    return this._mapClassRegistry;
  }

  get layerClassRegistry(): OverrideClassRegistry<typeof Layer> {
    return this._layerClassRegistry;
  }

  get styleClassRegistry(): OverrideClassRegistry<typeof StyleItem> {
    return this._styleClassRegistry;
  }

  get tileProviderClassRegistry(): OverrideClassRegistry<typeof TileProvider> {
    return this._tileProviderClassRegistry;
  }

  get featureProviderClassRegistry(): OverrideClassRegistry<FeatureProviderClass> {
    return this._featureProviderClassRegistry;
  }

  getModuleById(id: string): VcsModule | undefined {
    return this._modules.getByKey(id);
  }

  /**
   * Parses all collections synchronously. A parsing error rejects the returned promise.
   * A subclass may await resources before parsing its first collection. Propagate the promise from
   * super._parseModule and wait until all collections have been parsed before awaiting it.
   */
  // eslint-disable-next-line @typescript-eslint/require-await -- async turns parsing errors into rejections without yielding between collections.
  protected async _parseModule(module: VcsModule): Promise<void> {
    const { config } = module;
    if (config.projection) {
      // XXX this needs fixing. this should be _projections_ and there should be a `defaultProjection`
      setDefaultProjectionOptions(config.projection);
    }

    this._styles.parseItems(config.styles, module._id);
    this._layers.parseItems(config.layers, module._id);
    this._vectorClusterGroups.parseItems(
      config.vectorClusterGroups,
      module._id,
    );
    // TODO add ade here

    this._obliqueCollections.parseItems(config.obliqueCollections, module._id);
    this._viewpoints.parseItems(config.viewpoints, module._id);
    this._maps.parseItems(config.maps, module._id);
    this._hiddenObjects.parseItems(config.hiddenObjects, module._id);
    this._clippingPolygons.parseItems(config.clippingPolygons, module._id);
    this._flights.parseItems(config.flights, module._id);
  }

  protected async _setModuleState(module: VcsModule): Promise<void> {
    const { config } = module;
    [...this._layers]
      .filter((l) => l[moduleIdSymbol] === module._id)
      .forEach((l) => {
        if (l.activeOnStartup) {
          l.activate().catch((err: unknown) => {
            getLogger().error(
              `Failed to activate active on startup layer ${l.name}`,
            );
            getLogger().error(String(err));
          });
        }
      });

    [...this._clippingPolygons]
      .filter((c) => c[moduleIdSymbol] === module._id)
      .forEach((c) => {
        if (c.activeOnStartup) {
          c.activate();
        }
      });

    if (config.startingObliqueCollectionName) {
      const startingObliqueCollection = this._obliqueCollections.getByKey(
        config.startingObliqueCollectionName,
      );
      if (startingObliqueCollection) {
        await Promise.all(
          [...this._maps]
            .filter((m) => m instanceof ObliqueMap)
            .map((m) => {
              return m.setCollection(startingObliqueCollection);
            }),
        );
      }
    }

    if (config.startingMapName) {
      await this._maps.setActiveMap(config.startingMapName);
    } else if (!this._maps.activeMap) {
      const firstMap = [...this._maps].find((map) => !map.failed);
      if (firstMap) {
        await this._maps.setActiveMap(firstMap.name);
      }
    }

    if (config.startingViewpointName && this._maps.activeMap) {
      const startViewpoint = this._viewpoints.getByKey(
        config.startingViewpointName,
      );
      if (startViewpoint) {
        await this._maps.activeMap.gotoViewpoint(startViewpoint);
      }
    }
  }

  /**
   * When adding multiple modules, adding of previous modules are awaited.
   * If an invalid module is added an error is thrown and already added items of invalid module are removed.
   * The same applies, if the app is destroyed while the module is loading.
   * @param module
   */
  async addModule(module: VcsModule): Promise<void> {
    check(module, VcsModule);

    const assertNotDestroyed = (): void => {
      if (this._isDestroyed) {
        throw new Error('VcsApp was destroyed');
      }
    };
    const mutation = async (): Promise<void> => {
      try {
        if (this._modules.hasKey(module._id)) {
          getLogger().info(`module with id ${module._id} already loaded`);
          return;
        }

        this._pendingModuleId = module._id;
        await this._parseModule(module);
        assertNotDestroyed();
        await this._setModuleState(module);
        assertNotDestroyed();
        this._modules.add(module);
      } catch (err) {
        try {
          await this._removeModule(module._id);
        } catch (cleanupError) {
          getLogger().error(
            `Failed to clean up module ${module._id}, which could not be loaded`,
            cleanupError,
          );
        }
        throw err;
      } finally {
        this._pendingModuleId = undefined;
      }
    };
    return new Promise((resolve, reject) => {
      this._moduleMutationChain.items.push({
        moduleId: module._id,
        mutation,
        resolve,
        reject,
      });
      this._startModuleMutationChain();
    });
  }

  private _startModuleMutationChain(): void {
    if (!this._moduleMutationChain.running) {
      const item = this._moduleMutationChain.items.shift();
      if (item) {
        try {
          this._moduleMutationChain.running = true;
          item
            .mutation()
            .then(() => {
              item.resolve();
            })
            .catch((err: unknown) => {
              item.reject(err);
            })
            .finally(() => {
              if (this._isDestroyed) {
                return;
              }
              this._moduleMutationChain.running = false;
              this._startModuleMutationChain();
            });
        } catch (err) {
          item.reject(err);
          this._moduleMutationChain.running = false;
          this._startModuleMutationChain();
        }
      }
    }
  }

  serializeModule(moduleId: string): VcsModuleConfig {
    check(moduleId, String);
    if (!this._modules.hasKey(moduleId)) {
      throw new Error(
        'VcsModule is not managed by this app, call add(module) before',
      );
    }
    const config = this._modules.getByKey(moduleId)!.toJSON();
    config.maps = this._maps.serializeModule(moduleId);
    config.layers = this._layers.serializeModule(moduleId);
    config.vectorClusterGroups =
      this._vectorClusterGroups.serializeModule(moduleId);
    config.obliqueCollections =
      this._obliqueCollections.serializeModule(moduleId);
    config.viewpoints = this._viewpoints.serializeModule(moduleId);
    config.styles = this._styles.serializeModule(moduleId);
    config.hiddenObjects = this._hiddenObjects.serializeModule(moduleId);
    config.clippingPolygons = this._clippingPolygons.serializeModule(moduleId);
    config.flights = this._flights.serializeModule(moduleId);

    return config;
  }

  /**
   * sets the given module as the dynamic
   * @param  module
   */
  setDynamicModule(module: VcsModule): void {
    if (!this._modules.has(module)) {
      throw new Error(
        'VcsModule is not managed by this app, call add(module) before',
      );
    }
    if (this._dynamicModule !== module) {
      this._dynamicModule = module;
      this.dynamicModuleIdChanged.raiseEvent(this.dynamicModuleId);
    }
  }

  /**
   * resets the dynamic VcsModule to the "defaultDynamicModule"
   */
  resetDynamicModule(): void {
    this.setDynamicModule(this._defaultDynamicModule);
  }

  protected async _removeModule(moduleId: string): Promise<void> {
    this._maps.removeModule(moduleId);
    this._layers.removeModule(moduleId);
    this._viewpoints.removeModule(moduleId);
    this._styles.removeModule(moduleId);
    this._obliqueCollections.removeModule(moduleId);
    this._hiddenObjects.removeModule(moduleId);
    this._clippingPolygons.removeModule(moduleId);
    this._flights.removeModule(moduleId);
    this._vectorClusterGroups.removeModule(moduleId);
    return Promise.resolve();
  }

  /**
   * Removes a module and its items. Removing the dynamic module does not change the dynamic module: call
   * setDynamicModule or resetDynamicModule, otherwise new items still belong to the removed module and are not saved.
   * @param moduleId
   */
  async removeModule(moduleId: string): Promise<void> {
    const mutation = async (): Promise<void> => {
      const module = this._modules.getByKey(moduleId);
      if (!module) {
        getLogger().info(`module with id ${moduleId} has already been removed`);
        return;
      }
      await this._removeModule(moduleId);
      this._modules.remove(module);
    };
    return new Promise((resolve, reject) => {
      this._moduleMutationChain.items.push({
        moduleId,
        mutation,
        resolve,
        reject,
      });
      this._startModuleMutationChain();
    });
  }

  /**
   * Rejects queued module operations and destroys the app, its collections and their contents.
   */
  destroy(): void {
    this._isDestroyed = true;
    this._moduleMutationChain.running = false;
    for (const { reject } of this._moduleMutationChain.items.splice(0)) {
      reject(new Error('VcsApp was destroyed'));
    }
    Object.defineProperty(this, '_moduleMutationChain', {
      get() {
        throw new Error('VcsApp was destroyed');
      },
    });
    vcsApps.delete(this._id);
    // MapCollection destroys its layer collection, which normally is the app's.
    const sharedLayers = this._maps.layerCollection === this._layers;
    destroyCollection(this._maps);
    if (!sharedLayers) {
      destroyCollection(this._layers);
    }
    destroyCollection(this._obliqueCollections);
    destroyCollection(this._viewpoints);
    destroyCollection(this._flights);
    destroyCollection(this._styles);
    destroyCollection(this._clippingPolygons);
    this._modules.destroy();
    this._hiddenObjects.destroy();
    this._mapClassRegistry.destroy();
    this._layerClassRegistry.destroy();
    this._styleClassRegistry.destroy();
    this._tileProviderClassRegistry.destroy();
    this._featureProviderClassRegistry.destroy();
    this._displayQuality.destroy();
    this.destroyed.raiseEvent();
    this.destroyed.destroy();
    this.localeChanged.destroy();
    this.dynamicModuleIdChanged.destroy();
  }
}

export function getVcsAppById(id: string): VcsApp | undefined {
  return vcsApps.get(id);
}

window.vcs = window.vcs || {};
window.vcs.apps = vcsApps;
window.vcs.getFirstApp = (): VcsApp | undefined => {
  return vcsApps.values().next().value;
};
window.vcs.createModuleFromConfig = (config: VcsModuleConfig): VcsModule =>
  new VcsModule(config);

export default VcsApp;
