import { check, maybe, oneOf } from '@vcsuite/check';
import { getLogger } from '@vcsuite/logger';
import { v4 as uuidv4 } from 'uuid';
import { Math as CesiumMath } from '@vcmap-cesium/engine';
import VcsEvent from '../vcsEvent.js';
import Collection from './collection.js';
import EventHandler from '../interaction/eventHandler.js';
import LayerCollection from './layerCollection.js';
import ClippingObjectManager from './clipping/clippingObjectManager.js';
import type OpenlayersMap from '../map/openlayersMap.js';
import type CesiumMap from '../map/cesiumMap.js';
import type {
  // eslint-disable-next-line import/no-named-default
  default as VcsMap,
  VcsMapRenderEvent,
  VisualisationType,
} from '../map/vcsMap.js';
import type Viewpoint from './viewpoint.js';
import { getViewpointForPanoramaImage } from './viewpoint.js';
import Navigation from '../map/navigation/navigation.js';
import KeyboardController from '../map/navigation/controller/keyboardController.js';
import PanoramaImageSelection from '../interaction/panoramaImageSelection.js';
import type { PanoramaImage } from '../panorama/panoramaImage.js';
import type PanoramaMap from '../map/panoramaMap.js';
import PanoramaFeatureHighlight from '../interaction/panoramaFeatureHighlight.js';
import { EventType } from '../interaction/interactionType.js';
import { getCaughtError } from './error.js';
import { destroyCollection } from '../vcsModuleHelpers.js';

export type MapCollectionInitializationError = {
  error: Error;
  map: VcsMap;
};

export type DisableMapControlOptions = {
  apiCalls: boolean;
  pointerEvents: boolean;
  keyEvents: boolean;
};

async function setCesiumToOLViewpoint(
  cesiumMap: CesiumMap,
  olMap: OpenlayersMap,
): Promise<void> {
  const viewpoint = cesiumMap.getViewpointSync();
  if (!viewpoint) {
    return;
  }
  const northDownVp = viewpoint.clone();
  northDownVp.heading = 0;
  northDownVp.pitch = -90;
  if (viewpoint && !viewpoint.equals(northDownVp)) {
    if (olMap.fixedNorthOrientation) {
      viewpoint.heading = 0;
    }

    viewpoint.pitch = -90;
    viewpoint.animate = true;
    viewpoint.duration = 1;

    if (viewpoint.groundPosition) {
      viewpoint.cameraPosition = null;
    }

    await cesiumMap.gotoViewpoint(viewpoint);
  }
}

// ignored do to static issues, see https://github.com/microsoft/TypeScript/issues/4628
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore
class MapCollection extends Collection<VcsMap> {
  /**
   * Creates a MapCollection from an iterable of maps, such as an Array.
   */
  static from(iterable: Iterable<VcsMap>): MapCollection {
    const collection = new MapCollection();

    if (iterable) {
      for (const map of iterable) {
        collection.add(map);
      }
    }
    return collection;
  }

  private _activeMap: VcsMap | null = null;

  private _target: HTMLElement | null = null;

  /**
   * if the active map is removed the last viewpoint is cached for the next mapActivation.
   */
  private _cachedViewpoint: Viewpoint | null = null;

  /**
   * The map pointer event handler. The EventHandler is shared amongst all maps within the collection.
   */
  eventHandler = new EventHandler();

  /**
   * Collection of layers shared amongst the maps within this collection,
   * layers will be rendered if supported on the currently active map.
   */
  private _layerCollection = new LayerCollection();

  private _panoramaImageSelection = new PanoramaImageSelection(this);

  private _panoramaTileHighlight = new PanoramaFeatureHighlight();

  /**
   * Called once, if a map fails to initialize on setActiveMap. The map is failed and stays in the collection, so its
   * module is still saved with it. Activating it activates a fallback map instead.
   */
  initializeError = new VcsEvent<MapCollectionInitializationError>();

  /**
   * Called, when a map (typically an oblique map) cannot show the current viewpoint. Is passed
   * the map which cannot show the current viewpoint.
   */
  fallbackMapActivated = new VcsEvent<VcsMap>();

  /**
   * Called, when a map is activated. Is passed the activated map.
   */
  mapActivated = new VcsEvent<VcsMap>();

  /**
   * Manages the clipping object for the maps in this collection.
   */
  clippingObjectManager: ClippingObjectManager;

  /**
   * Allows map navigation using controller, e.g. keyboard, spacemouse, ...
   */
  readonly navigation: Navigation;

  private _mapPointerListeners = new Map<VcsMap, () => void>();

  private _splitPosition = 0.5;

  /**
   * Event raised when the maps split position changes. It passed the position as its only argument.
   */
  splitPositionChanged = new VcsEvent<number>();

  private _postRender = new VcsEvent<VcsMapRenderEvent<VisualisationType>>();

  // eslint-disable-next-line class-methods-use-this
  private _postRenderListener: () => void = () => {};

  private _exclusiveMapControls:
    | {
        id: string | symbol;
        removed: () => void;
      }
    | undefined;

  private _exclusiveMapControlsChanged = new VcsEvent<{
    options: DisableMapControlOptions;
    id?: string | symbol;
  }>();

  constructor() {
    super();

    this.clippingObjectManager = new ClippingObjectManager(
      this._layerCollection,
    );

    this.navigation = new Navigation();
    this.navigation.addController(
      new KeyboardController({ id: 'keyboard', target: this._target }),
    );

    this.eventHandler.addPersistentInteraction(this._panoramaImageSelection);
    const indexOfEnsurePosition = this.eventHandler.interactions.indexOf(
      this.eventHandler.ensurePositionInteraction,
    );
    // we don't need a position for the highlighting. ensure position stops propagation. thus we insert the highlight interaction before ensure position.
    this.eventHandler.addPersistentInteraction(
      this._panoramaTileHighlight,
      indexOfEnsurePosition,
    );
  }

  /**
   * The currently active map
   */
  get activeMap(): VcsMap | null {
    return this._activeMap;
  }

  get panoramaImageSelection(): PanoramaImageSelection {
    return this._panoramaImageSelection;
  }

  /**
   * The currently set HTML element in which to render the maps
   */
  get target(): HTMLElement | null {
    return this._target;
  }

  /**
   * The current layer collection
   */
  get layerCollection(): LayerCollection {
    return this._layerCollection;
  }

  /**
   * Set the layer collection for these maps.
   */
  set layerCollection(layerCollection: LayerCollection) {
    check(layerCollection, LayerCollection);

    this._layerCollection = layerCollection;
    this._array.forEach((map) => {
      map.layerCollection = this._layerCollection;
    });
  }

  /**
   * The current splitPosition
   */
  get splitPosition(): number {
    return this._splitPosition;
  }

  /**
   * Set the splitPosition for these maps.
   */
  set splitPosition(position: number) {
    check(position, Number);
    if (position < 0 || position > 1) {
      throw new Error('Position must be between 0 and 1');
    }

    if (Math.abs(this._splitPosition - position) > 0.0001) {
      this._splitPosition = position;
      this._array.forEach((map) => {
        map.splitPosition = this._splitPosition;
      });
      this.splitPositionChanged.raiseEvent(position);
    }
  }

  /**
   * Raised on the active maps post render event
   */
  get postRender(): VcsEvent<VcsMapRenderEvent<VisualisationType>> {
    return this._postRender;
  }

  /**
   * Event raised when exclusive map controls are changed. If the Id is empty the default map controls have been reinstated
   */
  get exclusiveMapControlsChanged(): VcsEvent<{
    options: DisableMapControlOptions;
    id?: string | symbol;
  }> {
    return this._exclusiveMapControlsChanged;
  }

  /**
   * The id of the current exclusive map controls owner.
   */
  get exclusiveMapControlsId(): string | symbol | undefined {
    return this._exclusiveMapControls?.id;
  }

  /**
   * Indicates whether panorama image selection is paused.
   */
  get pausePanoramaImageSelection(): boolean {
    return (
      this._panoramaImageSelection.active === EventType.NONE &&
      this._panoramaTileHighlight.active === EventType.NONE
    );
  }

  set pausePanoramaImageSelection(paused: boolean) {
    check(paused, Boolean);
    const active = paused ? false : undefined;
    this._panoramaImageSelection.setActive(active);
    this._panoramaTileHighlight.setActive(active);
  }

  /**
   * Sets the target and the layer collection of the collection on a map, before added is raised. Passes the pointer
   * events of the map to the event handler of this collection.
   */
  protected _setupItem(map: VcsMap): void {
    this._mapPointerListeners.set(
      map,
      map.pointerInteractionEvent.addEventListener(
        this.eventHandler.handleMapEvent.bind(this.eventHandler),
      ),
    );
    map.layerCollection = this._layerCollection;
    map.setTarget(this._target);
  }

  /**
   * Deactivates the map, if it is the active map, and detaches it from the target and the layer collection. The map is
   * detached even if its deactivation throws, for example in a state listener.
   */
  protected _teardownItem(map: VcsMap): void {
    this._mapPointerListeners.get(map)?.();
    this._mapPointerListeners.delete(map);
    try {
      if (this._activeMap === map) {
        this._postRenderListener();
        this._postRenderListener = (): void => {};
        this._cachedViewpoint = map.getViewpointSync();
        if (this._target) {
          const mapClassName = this._activeMap.className;
          this._target.classList.remove(mapClassName);
        }
        this._activeMap = null;
        map.deactivate();
      }
    } finally {
      map.setTarget(null);
      map.layerCollection = new LayerCollection();
    }
  }

  private _setActiveMapCSSClass(): void {
    if (this._target && this._activeMap) {
      const mapClassName = this._activeMap.className;
      this._target.classList.add(mapClassName);
    }
  }

  /**
   * Set the target for these maps.
   */
  setTarget(target: string | HTMLElement): void {
    check(target, maybe(oneOf(String, HTMLElement)));

    this._target =
      typeof target === 'string' ? document.getElementById(target) : target;
    this._array.forEach((map) => {
      map.setTarget(this._target);
    });

    this._setActiveMapCSSClass();
    this.navigation.getControllers().forEach((c) => {
      c.setMapTarget(this._target);
    });
  }

  private _getFallbackMap(map: VcsMap): null | VcsMap {
    const { fallbackMap } = map;
    if (fallbackMap) {
      const fMap = this.getByKey(fallbackMap);
      if (fMap && fMap !== map) {
        return fMap.failed ? null : fMap;
      } else {
        getLogger().warning(
          `the fallback map with the name: ${fallbackMap} is missconfigured`,
        );
      }
    }
    return null;
  }

  private _getFallbackMapOrDefault(map: VcsMap): null | VcsMap {
    const fallbackMap = this._getFallbackMap(map);
    const usable = this._array.filter((m) => !m.failed);
    return (
      fallbackMap ||
      usable.find((m) => m.className === 'OpenlayersMap') ||
      usable[0]
    );
  }

  /**
   * Activates another map in place of a failed one. A failed map is never the fallback, so circular fallbacks end.
   * @returns whether there is a map to fall back to
   */
  private async _activateFallback(map: VcsMap): Promise<boolean> {
    const fallbackMap = this._getFallbackMapOrDefault(map);
    if (!map.fallbackMap && map.fallbackToCurrentMap && this._activeMap) {
      this.fallbackMapActivated.raiseEvent(map);
      return true;
    }
    if (fallbackMap) {
      this.fallbackMapActivated.raiseEvent(map);
      await this.setActiveMap(fallbackMap.name);
      return true;
    }
    return false;
  }

  private async _setActiveMap(
    map: VcsMap,
    viewpoint?: Viewpoint | null,
  ): Promise<void> {
    if (this._activeMap) {
      this._activeMap.deactivate();
      if (this._target) {
        const mapClassName = this._activeMap.className;
        this._target.classList.remove(mapClassName);
      }
    }

    // Hand the movement restrictions over before awaiting: a call, which supersedes this one, takes them from this map.
    const previousMap = this._activeMap;
    const restrictions: DisableMapControlOptions = {
      apiCalls: !!previousMap?.movementApiCallsDisabled,
      keyEvents: !!previousMap?.movementKeyEventsDisabled,
      pointerEvents: !!previousMap?.movementPointerEventsDisabled,
    };
    previousMap?.disableMovement(false);
    map.disableMovement(restrictions);
    this._activeMap = map;
    await map.activate();
    if (this._activeMap !== map) {
      return;
    }
    this._setActiveMapCSSClass();

    if (viewpoint) {
      await map.gotoViewpoint(viewpoint);
      if (this._activeMap !== map) {
        return;
      }
    }

    // apply the restrictions again: a map applies them to its controls only once it is initialized
    map.disableMovement({
      apiCalls: map.movementApiCallsDisabled,
      keyEvents: map.movementKeyEventsDisabled,
      pointerEvents: map.movementPointerEventsDisabled,
    });

    this.clippingObjectManager.mapActivated(map);
    this.navigation.mapActivated(map);
    this._postRenderListener();
    this._postRenderListener = this._activeMap.postRender.addEventListener(
      (event) => {
        this.postRender.raiseEvent(event);
      },
    );
    this.mapActivated.raiseEvent(map);
  }

  /**
   * Activates a panorama map with the given image. If the map fails to initialize, the current map stays active.
   */
  async activatePanoramaMap(
    map: PanoramaMap,
    panoramaImage: PanoramaImage,
  ): Promise<void> {
    if (!this._array.includes(map)) {
      getLogger('MapCollection').warning(
        'this map is not part of this collection',
      );
      return;
    }
    if (map.failed) {
      getLogger('MapCollection').warning(
        `map ${map.name} failed to initialize and cannot be activated`,
      );
      return;
    }

    // initialize before the current map is deactivated: if it fails, the current map stays active
    try {
      await map.initialize();
    } catch (err: unknown) {
      // a concurrent call may already have handled the failure
      if (!map.failed) {
        getLogger('MapCollection').error(getCaughtError(err).message);
        map.setFailed();
        this.initializeError.raiseEventSafe({
          map,
          error: getCaughtError(err),
        });
      }
      return;
    }

    const viewpoint = getViewpointForPanoramaImage(panoramaImage);
    if (this._activeMap?.className === 'CesiumMap') {
      viewpoint.heading =
        this._activeMap.getViewpointSync()?.heading ?? viewpoint.heading;
      viewpoint.animate = true;
      viewpoint.duration = 1;
      await this._activeMap.gotoViewpoint(viewpoint);
    }

    // the map may be removed while it initializes or the current map moves
    if (!this._array.includes(map)) {
      return;
    }

    map.setCurrentImage(panoramaImage);
    await this._setActiveMap(map);
    if (map.initialized) {
      map.panoramaView.heading = CesiumMath.toRadians(viewpoint.heading);
    }
  }

  /**
   * Sets the active map. This will 1. get the current viewpoint of an acitve map (if one is set) 2.
   * determine that the map to be activated can show this viewpoint or has no fallback map set and 3.
   * activates the map 4. calls gotoViewpoint with the previous maps viewpoint
   * If the map fails to initialize, a fallback map is activated instead. Rejects, if there is none.
   */
  async setActiveMap(mapName: string): Promise<void> {
    const map = this.getByKey(mapName);
    if (!map) {
      getLogger('MapCollection').warning(
        `could not find map with name ${mapName}`,
      );
      return Promise.resolve();
    }

    if (map.failed) {
      if (!(await this._activateFallback(map))) {
        getLogger('MapCollection').warning(
          `map ${mapName} failed to initialize and there is no map to fall back to`,
        );
      }
      return Promise.resolve();
    }

    if (
      this._activeMap &&
      this._activeMap.className === 'CesiumMap' &&
      map.className === 'OpenlayersMap'
    ) {
      await setCesiumToOLViewpoint(
        this._activeMap as CesiumMap,
        map as OpenlayersMap,
      );
    }

    // the map may be replaced while it initializes: its replacement is activated instead
    const replacedMeanwhile = (): boolean => this.getByKey(mapName) !== map;
    try {
      await map.initialize();
    } catch (err: unknown) {
      // a concurrent call may already have handled the failure
      if (replacedMeanwhile() || map.failed) {
        return this.setActiveMap(mapName);
      }
      // typically unsupported webGL and cesium map
      getLogger('MapCollection').error(getCaughtError(err).message);
      map.setFailed();
      this.initializeError.raiseEventSafe({
        map,
        error: getCaughtError(err),
      });
      if (!(await this._activateFallback(map))) {
        throw new Error('cannot activate a single map');
      }
      return Promise.resolve();
    }
    if (replacedMeanwhile()) {
      return this.setActiveMap(mapName);
    }

    if (this._activeMap === map) {
      return map.activate();
    }

    let viewpoint;
    if (this._activeMap || this._cachedViewpoint) {
      if (this._activeMap) {
        viewpoint = await this._activeMap.getViewpoint();
        if (viewpoint) {
          // reset panorama roll
          viewpoint.roll = 0;
        }
      } else {
        viewpoint = this._cachedViewpoint;
      }

      let canShow = false;
      if (map.className === 'PanoramaMap' && viewpoint) {
        const panoramaImage = await (
          map as PanoramaMap
        ).getClosestImageFromViewpoint(viewpoint);
        if (panoramaImage) {
          return this.activatePanoramaMap(map as PanoramaMap, panoramaImage);
        }
      } else {
        canShow = await map.canShowViewpoint(viewpoint as Viewpoint);
      }

      if (!canShow) {
        const fallbackMap = this._getFallbackMap(map);
        if (fallbackMap) {
          this.fallbackMapActivated.raiseEvent(map);
          return this.setActiveMap(fallbackMap.name);
        }
        if (map.fallbackToCurrentMap && this._activeMap) {
          this.fallbackMapActivated.raiseEvent(map);
          return Promise.resolve();
        }
      }

      if (replacedMeanwhile()) {
        return this.setActiveMap(mapName);
      }
      this._cachedViewpoint = null;
    }

    return this._setActiveMap(map, viewpoint);
  }

  /**
   * Returns all maps of a specified type
   */
  getByType(type: string): VcsMap[] {
    return this._array.filter((m) => m.className === type);
  }

  /**
   * Manages the disabling of map navigation controls. By calling this function the map navigation controls passed in the options are disabled.
   * The remove function passed by the previous caller is executed.
   * @param options - which of the movement controls should be disabled.
   * @param removed - the callback for when the interaction is forcefully removed.
   * @param id - an optional id to identify the owner of the exclusive map controls.
   * @returns function to reset map controls.
   */
  requestExclusiveMapControls(
    options: DisableMapControlOptions,
    removed: () => void,
    id?: string | symbol,
  ): () => void {
    this._exclusiveMapControls?.removed();
    if (this._activeMap) {
      this._activeMap.disableMovement(options);
    }

    const usedId = id || uuidv4();
    this._exclusiveMapControls = {
      id: usedId,
      removed,
    };

    this._exclusiveMapControlsChanged.raiseEvent({
      options,
      id: usedId,
    });

    return () => {
      // only reset if this function is called by the current exclusiveMapControls owner.
      if (this._exclusiveMapControls?.id === usedId) {
        if (this._activeMap) {
          this._activeMap.disableMovement(false);
        }
        this._exclusiveMapControls = undefined;
        this._exclusiveMapControlsChanged.raiseEvent({
          options: { apiCalls: false, keyEvents: false, pointerEvents: false },
        });
      }
    };
  }

  resetExclusiveMapControls(): void {
    if (this._exclusiveMapControls) {
      this._exclusiveMapControls.removed();
      if (this._activeMap) {
        this._activeMap.disableMovement(false);
      }
      this._exclusiveMapControls = undefined;

      this._exclusiveMapControlsChanged.raiseEvent({
        options: { apiCalls: false, keyEvents: false, pointerEvents: false },
      });
    }
  }

  destroy(): void {
    super.destroy();
    destroyCollection(this._layerCollection);
    this._panoramaImageSelection.destroy();
    this._panoramaTileHighlight.destroy();
    this.eventHandler.destroy();
    this.mapActivated.destroy();
    this.clippingObjectManager.destroy();
    this.navigation.destroy();
    this.splitPositionChanged.destroy();
    this.fallbackMapActivated.destroy();
    this.initializeError.destroy();

    this._mapPointerListeners.forEach((cb) => {
      cb();
    });
    this._mapPointerListeners.clear();

    this._target = null;
  }
}

export default MapCollection;
