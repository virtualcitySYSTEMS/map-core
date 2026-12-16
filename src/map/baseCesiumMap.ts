import {
  type Camera,
  Cartesian3,
  Cartographic,
  type Cesium3DTileset,
  type CesiumWidget,
  type CustomDataSource,
  type CzmlDataSource,
  Ellipsoid,
  type I3SDataProvider,
  ImageryLayer,
  type ImageryLayerCollection,
  JulianDate,
  KeyboardEventModifier,
  Math as CesiumMath,
  PrimitiveCollection,
  Ray,
  RequestScheduler,
  type Scene,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  type TerrainProvider,
  VoxelPrimitive,
} from '@vcmap-cesium/engine';
import { parseBoolean, parseInteger } from '@vcsuite/parsers';
import type { Coordinate } from 'ol/coordinate.js';
import type { VcsMapOptions } from './vcsMap.js';
import VcsMap from './vcsMap.js';
import type Layer from '../layer/layer.js';
import type LayerCollection from '../util/layerCollection.js';
import { vcsLayerName } from '../layer/layerSymbols.js';
import Viewpoint from '../util/viewpoint.js';
import {
  ModificationKeyType,
  PointerEventType,
  PointerKeyType,
} from '../interaction/interactionType.js';
import Projection from '../util/projection.js';
import CesiumSceneCursor from '../cursor/cesiumSceneCursor.js';
import TilesetDepthPass from '../cursor/TilesetDepthPass.js';

RequestScheduler.maximumRequestsPerServer = 12;

export type BaseCesiumMapOptions = VcsMapOptions & {
  /**
   * If true, ancestors will be preloaded
   */
  preloadAncestors?: boolean;
  /**
   * Number of globe tiles kept in the cache, including the terrain and its imagery. Defaults to 200.
   */
  tileCacheSize?: number;
};

/**
 * Ensures, a primitive/imageryLayer/entity is part of a collection and placed at the correct location
 * @param  cesiumCollection
 * @param  item
 * @param  layerCollection
 * @private
 */
function ensureInCollection<
  T extends PrimitiveCollection | ImageryLayerCollection,
>(
  cesiumCollection: T,
  item: T extends PrimitiveCollection
    ? PrimitiveCollection | Cesium3DTileset | I3SDataProvider | VoxelPrimitive
    : ImageryLayer,
  layerCollection: LayerCollection,
): void {
  const targetIndex = layerCollection.indexOfKey(item[vcsLayerName]) as number;
  if (targetIndex > -1) {
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    if (!cesiumCollection.contains(item)) {
      const primitivesLength = cesiumCollection.length;
      let index = primitivesLength;
      for (let i = 0; i < primitivesLength; i++) {
        const collectionItem = cesiumCollection.get(
          i,
        ) as T extends PrimitiveCollection
          ? | PrimitiveCollection
            | Cesium3DTileset
            | I3SDataProvider
            | VoxelPrimitive
          : ImageryLayer;
        if (
          (layerCollection.indexOfKey(collectionItem[vcsLayerName]) as number) >
          targetIndex
        ) {
          index = i;
          break;
        }
      }
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      cesiumCollection.add(item, index);
    }
  }
}

/**
 * @param  primitiveCollection
 * @param  item
 * @param  layerCollection
 * @private
 */
function indexChangedOnPrimitive(
  primitiveCollection: PrimitiveCollection,
  item: PrimitiveCollection | VoxelPrimitive,
  layerCollection: LayerCollection,
): void {
  const { destroyPrimitives } = primitiveCollection;
  primitiveCollection.destroyPrimitives = false;
  primitiveCollection.remove(item);
  ensureInCollection(primitiveCollection, item, layerCollection);
  primitiveCollection.destroyPrimitives = destroyPrimitives;
}

/**
 * @param  imageryLayerCollection
 * @param  item
 * @param  layerCollection
 * @private
 */
function indexChangedOnImageryLayer(
  imageryLayerCollection: ImageryLayerCollection,
  item: ImageryLayer,
  layerCollection: LayerCollection,
): void {
  imageryLayerCollection.remove(item, false);
  ensureInCollection(imageryLayerCollection, item, layerCollection);
}

export function getResolution(
  cartesian: Cartesian3,
  camera: Camera,
  mapElement: HTMLElement,
  latitude?: number,
): number {
  const distance = Cartesian3.distance(cartesian, camera.position);
  const usedLatitude =
    latitude ?? Cartographic.fromCartesian(cartesian).latitude;

  const fov = Math.PI / 3.0;
  const width = mapElement.offsetWidth;
  const height = mapElement.offsetHeight;
  const aspectRatio = width / height;
  const fovy = Math.atan(Math.tan(fov * 0.5) / aspectRatio) * 2.0;
  const visibleMeters = 2 * distance * Math.tan(fovy / 2);
  const relativeCircumference = Math.cos(Math.abs(usedLatitude));
  const visibleMapUnits = visibleMeters / relativeCircumference;

  return visibleMapUnits / height;
}

export type CesiumVisualisationType =
  | CustomDataSource
  | CzmlDataSource
  | PrimitiveCollection
  | Cesium3DTileset
  | ImageryLayer
  | I3SDataProvider
  | VoxelPrimitive;

export default class BaseCesiumMap extends VcsMap<CesiumVisualisationType> {
  static get className(): string {
    return 'BaseCesiumMap';
  }

  static getDefaultOptions(): BaseCesiumMapOptions {
    return {
      ...VcsMap.getDefaultOptions(),
      preloadAncestors: false,
      tileCacheSize: 200,
    };
  }

  protected _cesiumWidget: CesiumWidget | null = null;

  protected _terrainProvider: TerrainProvider | null | undefined = null;

  private _screenSpaceListener: (() => void) | undefined;

  private _cursor: CesiumSceneCursor | undefined;

  private _depthPass: TilesetDepthPass | undefined;

  private _removeDepthPassSetup: (() => void) | undefined;

  private _preloadAncestors = false;

  private _tileCacheSize: number;

  screenSpaceEventHandler: ScreenSpaceEventHandler | null = null;

  defaultTerrainProvider: TerrainProvider | null = null;

  protected _listeners: (() => void)[] = [];

  constructor(options: BaseCesiumMapOptions) {
    const defaultOptions = BaseCesiumMap.getDefaultOptions();
    super({ ...defaultOptions, ...options });

    this._preloadAncestors = parseBoolean(
      options.preloadAncestors,
      defaultOptions.preloadAncestors,
    );
    this._tileCacheSize = parseInteger(
      options.tileCacheSize,
      defaultOptions.tileCacheSize,
    );
  }

  get preloadAncestors(): boolean {
    return this._preloadAncestors;
  }

  set preloadAncestors(value: boolean) {
    this._preloadAncestors = value;
    if (this._cesiumWidget) {
      this._cesiumWidget.scene.globe.preloadAncestors = value;
    }
  }

  /**
   * Number of globe tiles kept in the cache, including the terrain and its imagery.
   */
  get tileCacheSize(): number {
    return this._tileCacheSize;
  }

  set tileCacheSize(size: number) {
    if (Number.isInteger(size) && size >= 0 && this._tileCacheSize !== size) {
      this._tileCacheSize = size;
      if (this._cesiumWidget) {
        this._cesiumWidget.scene.globe.tileCacheSize = size;
      }
    }
  }

  get terrainProvider(): TerrainProvider | null | undefined {
    return this._terrainProvider;
  }

  protected _initializeCesiumWidget(widget: CesiumWidget): void {
    if (this._cesiumWidget) {
      throw new Error('CesiumWidget already initialized');
    }
    this._cesiumWidget = widget;
    this._cesiumWidget.clock.currentTime = JulianDate.fromDate(
      new Date(new Date().getFullYear(), 6, 20, 13, 0, 0, 0),
    );
    this.screenSpaceEventHandler = new ScreenSpaceEventHandler(
      this._cesiumWidget.scene.canvas,
    );
    this._setupCesiumInteractions();

    this.defaultTerrainProvider = this._cesiumWidget.scene.terrainProvider;
    this._terrainProvider = this.defaultTerrainProvider;
    this._listeners.push(
      this._cesiumWidget.scene.terrainProviderChanged.addEventListener(
        this._terrainProviderChanged.bind(this),
      ),
    );

    this._cesiumWidget.scene.globe.preloadAncestors = this.preloadAncestors;
    this._cesiumWidget.scene.globe.tileCacheSize = this._tileCacheSize;
    this._cesiumWidget.scene.frameState.creditDisplay.update = (): void => {};
    this._cesiumWidget.scene.frameState.creditDisplay.beginFrame =
      (): void => {};
    this._cesiumWidget.scene.frameState.creditDisplay.endFrame = (): void => {};

    // hide default cesium credits container
    const creditsContainer = document.getElementsByClassName(
      'cesium-widget-credits',
    );
    if (creditsContainer) {
      for (let i = 0; i < creditsContainer.length; i++) {
        const element = creditsContainer[i] as HTMLElement;
        element.style.display = 'none';
      }
    }

    this._listeners.push(
      this._cesiumWidget.scene.postRender.addEventListener(
        (eventScene: Scene, time: JulianDate) => {
          this.postRender.raiseEvent({
            map: this,
            originalEvent: { scene: eventScene, time },
          });
        },
      ),
    );
  }

  override async activate(): Promise<void> {
    await super.activate();
    if (this.active && this._cesiumWidget) {
      this._cesiumWidget.useDefaultRenderLoop = true;
      this._cesiumWidget.resize();
    }
  }

  override deactivate(): void {
    super.deactivate();
    if (this._cesiumWidget) {
      this._cesiumWidget.useDefaultRenderLoop = false;
    }
  }

  override getViewpoint(): Promise<null | Viewpoint> {
    return Promise.resolve(this.getViewpointSync());
  }

  override getViewpointSync(): Viewpoint | null {
    if (!this._cesiumWidget || !this._cesiumWidget.scene || !this.target) {
      return null;
    }
    const cam = this._cesiumWidget.scene.camera;
    const cameraPositionCartesian = cam.position;
    let groundPosition;
    let distance;

    const groundPositionCartesian = this._cesiumWidget.scene.globe?.pick(
      new Ray(cam.position, cam.direction),
      this._cesiumWidget.scene,
    );

    if (groundPositionCartesian) {
      distance = Cartesian3.distance(
        groundPositionCartesian,
        cameraPositionCartesian,
      );
      const groundPositionCartographic =
        Ellipsoid.WGS84.cartesianToCartographic(groundPositionCartesian);
      groundPosition = [
        CesiumMath.toDegrees(groundPositionCartographic.longitude),
        CesiumMath.toDegrees(groundPositionCartographic.latitude),
        groundPositionCartographic.height,
      ];
    }

    const cameraPositionCartographic = cam.positionCartographic;
    const cameraPosition = [
      CesiumMath.toDegrees(cameraPositionCartographic.longitude),
      CesiumMath.toDegrees(cameraPositionCartographic.latitude),
      cameraPositionCartographic.height,
    ];

    return new Viewpoint({
      groundPosition,
      cameraPosition,
      distance,
      heading: CesiumMath.toDegrees(cam.heading),
      pitch: CesiumMath.toDegrees(cam.pitch),
      roll: CesiumMath.toDegrees(cam.roll),
    });
  }

  private _getCurrentResolutionFromCartesianLatitude(
    cartesian: Cartesian3,
    latitude?: number,
  ): number {
    if (!this._cesiumWidget) {
      return 1;
    }

    return getResolution(
      cartesian,
      this._cesiumWidget.camera,
      this.mapElement,
      latitude,
    );
  }

  getCurrentResolution(coordinate: Coordinate): number {
    const wgs84Coordinate = Projection.mercatorToWgs84(coordinate);
    const cartesian = Cartesian3.fromDegrees(
      wgs84Coordinate[0],
      wgs84Coordinate[1],
      wgs84Coordinate[2],
    );
    return this._getCurrentResolutionFromCartesianLatitude(
      cartesian,
      CesiumMath.toRadians(wgs84Coordinate[1]),
    );
  }

  getCurrentResolutionFromCartesian(cartesian: Cartesian3): number {
    return this._getCurrentResolutionFromCartesianLatitude(cartesian);
  }

  private _setupCesiumInteractions(): void {
    const scene = this.getScene()!;
    const raisePointerInteraction = (
      key: ModificationKeyType,
      pointer: number,
      pointerEvent: PointerEventType,
      csEvent:
        | ScreenSpaceEventHandler.PositionedEvent
        | ScreenSpaceEventHandler.MotionEvent,
    ): void => {
      const multipleTouch =
        // eslint-disable-next-line no-underscore-dangle
        (this.screenSpaceEventHandler?._positions?.length ?? 0) > 1;
      const windowPosition = (
        csEvent as ScreenSpaceEventHandler.PositionedEvent
      ).position
        ? (csEvent as ScreenSpaceEventHandler.PositionedEvent).position
        : (csEvent as ScreenSpaceEventHandler.MotionEvent).endPosition;

      this.pointerInteractionEvent.raiseEvent({
        map: this,
        windowPosition,
        key,
        pointer,
        multipleTouch,
        pointerEvent,
      });
    };

    const mods = [
      {
        csModifier: KeyboardEventModifier.ALT,
        vcsModifier: ModificationKeyType.ALT,
      },
      {
        csModifier: KeyboardEventModifier.CTRL,
        vcsModifier: ModificationKeyType.CTRL,
      },
      {
        csModifier: KeyboardEventModifier.SHIFT,
        vcsModifier: ModificationKeyType.SHIFT,
      },
      { csModifier: undefined, vcsModifier: ModificationKeyType.NONE },
    ];

    const types = [
      {
        type: ScreenSpaceEventType.LEFT_DOWN,
        pointerEvent: PointerEventType.DOWN,
        pointer: PointerKeyType.LEFT,
      },
      {
        type: ScreenSpaceEventType.LEFT_UP,
        pointerEvent: PointerEventType.UP,
        pointer: PointerKeyType.LEFT,
      },
      {
        type: ScreenSpaceEventType.RIGHT_DOWN,
        pointerEvent: PointerEventType.DOWN,
        pointer: PointerKeyType.RIGHT,
      },
      {
        type: ScreenSpaceEventType.RIGHT_UP,
        pointerEvent: PointerEventType.UP,
        pointer: PointerKeyType.RIGHT,
      },
      {
        type: ScreenSpaceEventType.MIDDLE_DOWN,
        pointerEvent: PointerEventType.DOWN,
        pointer: PointerKeyType.MIDDLE,
      },
      {
        type: ScreenSpaceEventType.MIDDLE_UP,
        pointerEvent: PointerEventType.UP,
        pointer: PointerKeyType.MIDDLE,
      },
      {
        type: ScreenSpaceEventType.MOUSE_MOVE,
        pointerEvent: PointerEventType.MOVE,
        pointer: PointerKeyType.ALL,
      },
    ];
    let lastEventFrameNumber = 0;
    const screenSpaceListeners = types
      .map(({ pointerEvent, pointer, type }) => {
        return mods.map(({ csModifier, vcsModifier }) => {
          const handler:
            | ScreenSpaceEventHandler.PositionedEventCallback
            | ScreenSpaceEventHandler.MotionEventCallback =
            type === ScreenSpaceEventType.MOUSE_MOVE
              ? (csEvent: ScreenSpaceEventHandler.MotionEvent): void => {
                  this._cursor?.setWindowPosition(csEvent.endPosition);
                  if (scene.frameState.frameNumber !== lastEventFrameNumber) {
                    lastEventFrameNumber = scene.frameState.frameNumber;
                    raisePointerInteraction(
                      vcsModifier,
                      pointer,
                      pointerEvent,
                      csEvent,
                    );
                  }
                }
              : (csEvent: ScreenSpaceEventHandler.PositionedEvent): void => {
                  raisePointerInteraction(
                    vcsModifier,
                    pointer,
                    pointerEvent,
                    csEvent,
                  );
                };

          this.screenSpaceEventHandler!.setInputAction?.(
            handler,
            type,
            csModifier,
          );
          return (): void => {
            this.screenSpaceEventHandler?.removeInputAction?.(type, csModifier);
          };
        });
      })
      .flat();

    this._screenSpaceListener = (): void => {
      screenSpaceListeners.forEach((removeListener) => {
        removeListener();
      });
    };
  }

  /**
   * The depth cursor of this map. Only available, if the map enabled it.
   */
  get cursor(): CesiumSceneCursor | undefined {
    return this._cursor;
  }

  /**
   * The shared depth pass of all tilesets added with addToDepthPass. Undefined, if there are none.
   */
  get depthPass(): TilesetDepthPass | undefined {
    return this._depthPass;
  }

  /**
   * Adds a (hidden) tileset to this maps shared depth pass, creating it if necessary. The depth pass is destroyed, once its last tileset is removed.
   * @returns a function to remove the tileset again
   */
  addToDepthPass(tileset: Cesium3DTileset): () => void {
    const scene = this.getScene();
    if (!scene) {
      throw new Error('CesiumWidget not initialized');
    }
    if (!this._depthPass) {
      this._depthPass = new TilesetDepthPass(scene);
      this._removeDepthPassSetup = this._setupDepthPass(this._depthPass);
    }
    const depthPass = this._depthPass;
    const removeTileset = depthPass.addTileset(tileset);
    return (): void => {
      removeTileset();
      if (depthPass.size === 0 && this._depthPass === depthPass) {
        this._destroyDepthPass();
      }
    };
  }

  /**
   * Called once the shared depth pass has been created, to couple it to the map, e.g. its loading.
   * @returns a function to undo the setup, called before the depth pass is destroyed
   */
  // eslint-disable-next-line class-methods-use-this
  protected _setupDepthPass(
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    _depthPass: TilesetDepthPass,
  ): (() => void) | undefined {
    return undefined;
  }

  private _destroyDepthPass(): void {
    this._removeDepthPassSetup?.();
    this._removeDepthPassSetup = undefined;
    this._depthPass?.destroy();
    this._depthPass = undefined;
  }

  /**
   * Creates the depth cursor post processing stage on the scene. The cursor follows the pointer using the maps ScreenSpaceEventHandler.
   * Must be called after the cesium widget has been initialized. Is destroyed with the map.
   */
  protected _initializeCursor(): CesiumSceneCursor {
    if (!this._cesiumWidget) {
      throw new Error('CesiumWidget not initialized');
    }
    this._cursor ??= new CesiumSceneCursor(this._cesiumWidget.scene, this);
    return this._cursor;
  }

  /**
   * returns the cesium Widget Object
   */
  getCesiumWidget(): CesiumWidget | null {
    return this._cesiumWidget;
  }

  /**
   * returns the cesium Scene Object, returns null on non initialized or destroyed maps
   */
  getScene(): Scene | undefined {
    return this._cesiumWidget?.scene;
  }

  /**
   * defines whether ancestors are preloaded or not
   */
  setPreloadAncestors(value: boolean): void {
    this.preloadAncestors = value;
  }

  protected _indexChangedOnVisualization(vis: CesiumVisualisationType): void {
    if (vis instanceof PrimitiveCollection || vis instanceof VoxelPrimitive) {
      indexChangedOnPrimitive(
        (this.getScene() as Scene).primitives,
        vis,
        this.layerCollection,
      );
    } else if (vis instanceof ImageryLayer) {
      indexChangedOnImageryLayer(
        (this.getScene() as Scene).imageryLayers,
        vis,
        this.layerCollection,
      );
    }
  }

  override indexChanged(layer: Layer): void {
    const viz = this.getVisualizationsForLayer(layer);
    if (viz) {
      viz.forEach((item) => {
        this._indexChangedOnVisualization(item);
      });
    }
  }

  /**
   * Internal API used to register visualizations from layer implementations
   * @param  primitiveCollection
   */
  addPrimitiveCollection(
    primitiveCollection:
      PrimitiveCollection | Cesium3DTileset | I3SDataProvider | VoxelPrimitive,
  ): void {
    if (!this._cesiumWidget) {
      throw new Error('Cannot add primitive to uninitialized map');
    }
    if (this.validateVisualization(primitiveCollection)) {
      this.addVisualization(primitiveCollection);
      ensureInCollection(
        this._cesiumWidget.scene.primitives,
        primitiveCollection,
        this.layerCollection,
      );
    }
  }

  /**
   * Internal API to unregister the visualization for a layers implementation
   * @param  primitiveCollection
   */
  removePrimitiveCollection(
    primitiveCollection:
      PrimitiveCollection | Cesium3DTileset | I3SDataProvider | VoxelPrimitive,
  ): void {
    // XXX add destroy as boolean?
    this.removeVisualization(primitiveCollection);
    this.getScene()?.primitives.remove(primitiveCollection);
  }

  /**
   * Internal API used to register visualizations from layer implementations
   * @param  imageryLayer
   */
  addImageryLayer(imageryLayer: ImageryLayer): void {
    if (!this._cesiumWidget) {
      throw new Error('Cannot add primitive to uninitialized map');
    }
    if (this.validateVisualization(imageryLayer)) {
      this.addVisualization(imageryLayer);
      ensureInCollection(
        this._cesiumWidget.scene.imageryLayers,
        imageryLayer,
        this.layerCollection,
      );
    }
  }

  /**
   * Internal API used to unregister visualizations from layer implementations
   */
  removeImageryLayer(imageryLayer: ImageryLayer): void {
    this.removeVisualization(imageryLayer);
    this.getScene()?.imageryLayers.remove(imageryLayer);
  }

  /**
   * set the cesium TerrainProvider
   */
  setTerrainProvider(terrainProvider: TerrainProvider): void {
    if (this.terrainProvider !== terrainProvider && this._cesiumWidget) {
      this._cesiumWidget.scene.terrainProvider = terrainProvider;
    }
  }

  /**
   * unsets the TerrainProvider (changes to the default TerrainProvider if the given terranProvider is currently active)
   */
  unsetTerrainProvider(terrainProvider: TerrainProvider): void {
    if (this.terrainProvider === terrainProvider) {
      this._terrainProvider = this.defaultTerrainProvider;
      if (this._cesiumWidget && this.defaultTerrainProvider) {
        this._cesiumWidget.scene.terrainProvider = this.defaultTerrainProvider;
      }
    }
  }

  /**
   * is called when the cesium Terrainprovider changes. Sets the .terrainProvider and deactivates currently
   * active TerrainLayer layer if necessary
   */
  private _terrainProviderChanged(terrainProvider: TerrainProvider): void {
    if (this.terrainProvider !== terrainProvider) {
      const layer = this.layerCollection.getByKey(
        this?.terrainProvider?.[vcsLayerName],
      );
      this._terrainProvider = terrainProvider;
      if (layer) {
        layer.deactivate();
      }
    }
  }

  toJSON(
    defaultOptions = BaseCesiumMap.getDefaultOptions(),
  ): BaseCesiumMapOptions {
    const config: BaseCesiumMapOptions = super.toJSON(defaultOptions);
    if (this.preloadAncestors !== defaultOptions.preloadAncestors) {
      config.preloadAncestors = this.preloadAncestors;
    }
    if (this._tileCacheSize !== defaultOptions.tileCacheSize) {
      config.tileCacheSize = this._tileCacheSize;
    }
    return config;
  }

  override destroy(): void {
    this._listeners.forEach((cb) => {
      cb();
    });
    this._listeners = [];
    this._screenSpaceListener?.();
    this._cursor?.destroy();
    this._cursor = undefined;
    this._destroyDepthPass();

    this.screenSpaceEventHandler?.destroy();
    this.screenSpaceEventHandler = null;

    this._terrainProvider = null;
    this.defaultTerrainProvider = null;

    super.destroy();

    this._cesiumWidget?.destroy(); // destroy widget last to not throw
    this._cesiumWidget = null;
  }
}
