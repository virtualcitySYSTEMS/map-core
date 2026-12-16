/* eslint-disable @typescript-eslint/no-namespace */
/* eslint-disable @typescript-eslint/no-explicit-any,@typescript-eslint/consistent-type-imports,@typescript-eslint/naming-convention */
/**
 * Type overrides for types extended by the @vcmap/core API
 */
// eslint-disable-next-line max-classes-per-file
import type VectorStyleItem from '../style/vectorStyleItem.js';
import type { allowPicking, vcsLayerName } from '../layer/layerSymbols.js';
import type {
  globalHidden,
  hidden,
  highlighted,
} from '../layer/featureVisibility.js';
import type { handlerSymbol } from '../util/editor/editorSymbols.js';
import type { AxisAndPlanes } from '../util/editor/transformation/transformationTypes.js';
import type {
  cesiumTilesetLastUpdated,
  updateFeatureOverride,
} from '../layer/cesium/cesiumTilesetCesiumImpl.js';
import type { isTiledFeature } from '../layer/featureStoreLayer.js';
import type { vectorClusterGroupName } from '../vectorCluster/vectorClusterSymbols.js';
import type { isPanoramaCamera } from '../panorama/panoramaSymbols.js';
import { scaleSymbol } from '../layer/vectorSymbols.js';
import { attributeProviderName } from '../featureProvider/abstractAttributeProvider.js';

declare module '@vcmap-cesium/engine' {
  interface DrawCommand {
    renderState?: unknown;
    execute(context: unknown, passState: PassState): void;
  }

  class Cesium3DTilePassState {
    constructor(options: {
      pass: number;
      commandList?: DrawCommand[];
      camera?: Camera;
      cullingVolume?: CullingVolume;
    });

    pass: number;
    commandList: DrawCommand[];
    camera?: Camera;
    cullingVolume?: CullingVolume;
  }

  enum TextureWarp {
    CLAMP_TO_EDGE = 33071,
    REPEAT = 10497,
    MIRRORED_REPEAT = 33648,
  }

  enum BoundingSphereState {
    // error in cesium types
    DONE = 0,
    PENDING = 1,
    FAILED = 2,
  }

  class Sampler {
    static readonly NEAREST: Sampler;

    constructor(options: {
      warpS?: TextureWarp;
      warpT?: TextureWarp;
      minificationFilter?: TextureMinificationFilter;
      magnificationFilter?: TextureMagnificationFilter;
      maximumAnisotropy?: number;
    });

    readonly warpS: TextureWarp;
    readonly warpT: TextureWarp;
    readonly minificationFilter: TextureMinificationFilter;
    readonly magnificationFilter: TextureMagnificationFilter;
    readonly maximumAnisotropy: number;
  }

  class Texture {
    width: number;
    height: number;
    constructor(options: {
      context: Context;
      source?: any;
      pixelFormat?: PixelFormat;
      pixelDatatype?: PixelDatatype;
      width?: number;
      height?: number;
      sampler?: Sampler;
      flipY?: boolean;
      preMultiplyAlpha?: boolean;
      skipColorSpaceConversion?: boolean;
    });

    isDestroyed(): boolean;
    destroy(): void;
  }

  interface Scene {
    render(): void;
    frameState: FrameState;
    context: Context;
    view: unknown;
    updateHeight(
      cartographic: Cartographic,
      callback: (cartographic: Cartographic) => void,
      heightReference: HeightReference,
    ): () => void;
    getHeight(
      cartographic: Cartographic,
      heightReference: HeightReference,
    ): number | undefined;
    pickFromRay(
      ray: Ray,
      objectToExclude?: any[],
      width?: number,
    ): { object: any; position: Cartesian3; exclude?: boolean } | undefined;

    drillPickFromRay(
      ray: Ray,
      drill: number,
    ): Promise<{ object: any; position: Cartesian3; exclude?: boolean }[]>;
  }

  interface TileBoundingVolume {
    boundingVolume?: object;
    boundingSphere?: BoundingSphere;
    rectangle?: Rectangle;
    distanceToCamera(frameState: object): number;
    intersectPlane(plane: Plane): Intersect;
  }

  interface Entity {
    allowPicking?: boolean;
    attributes?: Record<string, unknown>;
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
    getId(): number | string;
    getProperty(key: string): any;
    getPropertyInherited(key: string): any;
    getAttributes(): Record<string, unknown>;
    [vcsLayerName]?: string;
    [vectorClusterGroupName]?: string;
    [globalHidden]?: boolean;
    [hidden]?: boolean;
    [highlighted]?: VectorStyleItem;
    [attributeProviderName]?: string;
  }

  interface Primitive {
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
    [handlerSymbol]?: AxisAndPlanes;
    [scaleSymbol]?: number;
  }

  interface Model {
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
    allowPicking?: boolean;
    [scaleSymbol]?: number;
  }

  interface GroundPrimitive {
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
  }

  interface GroundPolylinePrimitive {
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
  }

  interface ClassificationPrimitive {
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
    _primitive?: Primitive; // internal API used to create clamped primitives
    _primitiveOptions: ConstructorParameters<typeof Primitive>[0];
  }

  interface Label {
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
  }

  interface Billboard {
    olFeature?: import('ol').Feature<import('ol/geom.js').Geometry>;
  }

  interface ImageryProvider {
    _reload?(): void;
  }

  interface PrimitiveCollection {
    VCMLayerIndex?: number;
    [vcsLayerName]?: string;
  }

  interface CustomDataSource {
    [vcsLayerName]?: string;
    [vectorClusterGroupName]?: string;
  }

  interface CzmlDataSource {
    [vcsLayerName]?: string;
  }

  interface DataSource {
    [vcsLayerName]?: string;
  }

  interface ImageryLayer {
    VCMLayerIndex?: number;
    [vcsLayerName]?: string;
  }

  interface TerrainProvider {
    [vcsLayerName]?: string;
  }

  interface I3SDataProvider {
    [vcsLayerName]?: string;
    [allowPicking]?: boolean;
  }

  interface Camera {
    [isPanoramaCamera]?: boolean;
  }

  interface Cesium3DTile {
    boundingVolume: TileBoundingVolume;
    contentBoundingVolume: TileBoundingVolume;
    contentReady: boolean;
    _distanceToCamera: number;
    getScreenSpaceError(
      frameState: FrameState,
      useParentGeometricError: boolean,
      progressiveResolutionHeightFraction?: number,
    ): number;
    [cesiumTilesetLastUpdated]?: number;
  }

  interface Cesium3DTileContent {
    readonly batchTable: Cesium3DTileBatchTable;
    isDestroyed(): boolean;
    [cesiumTilesetLastUpdated]?: number;
    [updateFeatureOverride]?: () => void;
  }

  interface Cesium3DTileset {
    clippingPlanesOriginMatrix: Matrix4;
    updateForPass(frameState: unknown, tilesetPassState: unknown): void;
    [vcsLayerName]: string;
    [isTiledFeature]?: boolean;
    [allowPicking]?: boolean;
  }

  interface VoxelPrimitive {
    [vcsLayerName]?: string;
    [allowPicking]?: boolean;
  }

  interface VoxelCell {
    getId(): string | number;
    getAttributes(): Record<string, unknown>;
    [vcsLayerName]?: string;
    [attributeProviderName]?: string;
  }

  interface CesiumTerrainProvider {
    [vcsLayerName]?: string;
  }

  interface DataSourceDisplay {
    getBoundingSphere(
      entity: Entity,
      allowPartial: boolean,
      result: BoundingSphere,
    ): BoundingSphereState;
  }

  interface Cesium3DTileFeature {
    content: Cesium3DTileContent;
    _batchId: number;
    getId(): number | string;
    getAttributes(): Record<string, unknown>;
    setAttribute(key: string, value: unknown): void;
    [vcsLayerName]?: string;
    [globalHidden]?: boolean;
    [hidden]?: boolean;
    [highlighted]?: VectorStyleItem;
    [isTiledFeature]?: boolean;
    [allowPicking]?: boolean;
    [attributeProviderName]?: string;
  }

  interface Cesium3DTilePointFeature {
    content: Cesium3DTileContent;
    _batchId: number;
    getId(): number | string;
    getAttributes(): Record<string, unknown>;
    setAttribute(key: string, value: unknown): void;
    [vcsLayerName]?: string;
    [globalHidden]?: boolean;
    [hidden]?: boolean;
    [highlighted]?: VectorStyleItem;
    [allowPicking]?: boolean;
    [attributeProviderName]?: string;
  }

  interface Cesium3DTileStyle {
    strokeColor: StyleExpression;
    strokeWidth: StyleExpression;
    scale: StyleExpression;
  }

  interface StyleExpression {
    evaluate<
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
      T extends
        | boolean
        | number
        | string
        | RegExp
        | Cartesian2
        | Cartesian3
        | Cartesian4
        | Color = string,
    >(
      feature:
        | Cesium3DTileFeature
        | import('ol/Feature.js').default<
            import('ol/geom/Geometry.js').default
          >,
      result?: any,
    ): T | undefined;
    evaluateColor(
      feature:
        | Cesium3DTileFeature
        | import('ol/Feature.js').default<
            import('ol/geom/Geometry.js').default
          >,
      result?: Color,
    ): Color;
  }

  interface Expression {
    evaluate(
      feature:
        | Cesium3DTileFeature
        | import('ol/Feature.js').default<
            import('ol/geom/Geometry.js').default
          >,
      result?: any,
    ): any;
    evaluateColor(
      feature:
        | Cesium3DTileFeature
        | import('ol/Feature.js').default<
            import('ol/geom/Geometry.js').default
          >,
      result?: Color,
    ): Color;
  }

  interface ShadowMap {
    viewshed?: {
      shadowColor?: Color;
      visibleColor?: Color;
      distance?: number;
    };
  }

  interface ScreenSpaceEventHandler {
    _positions: Cartesian2[];
  }

  export class Cesium3DTileBatchTable {
    isDestroyed(): boolean;
  }

  class Context {
    fragmentDepth: boolean;
    drawingBufferWidth?: number;
    drawingBufferHeight?: number;
    uniformState?: {
      updatePass(pass: number): void;
      inverseProjection: Matrix4;
      inverseView: Matrix4;
    };
    readPixels(options: {
      x: number;
      y: number;
      width: number;
      height: number;
      framebuffer?: Framebuffer;
    }): Uint8Array;
    createViewportQuadCommand(
      fragmentShaderSource: string,
      overrides?: { uniformMap?: Record<string, () => unknown> },
    ): DrawCommand;
  }

  class FrameState {
    context: Context;

    creditDisplay: CreditDisplay;

    frameNumber: number;

    passes: Record<string, unknown>;

    fog: Fog;

    cullingVolume: CullingVolume;

    camera: Camera;
  }

  export namespace PolygonPipeline {
    function triangulate(positions: Cartesian2[], holes?: number[]): number[];
  }

  enum QuadtreeTileLoadState {
    START = 0,
    LOADING = 1,
    DONE = 2,
    FAILED = 3,
  }

  class TileBoundingRegion {
    constructor(options: {
      rectangle: Rectangle;
      minimumHeight: number;
      maximumHeight: number;
      ellipsoid?: Ellipsoid;
      computeBoundingVolumes?: boolean;
    });

    distanceToCamera(frameState: FrameState): number;

    boundingVolume: OrientedBoundingBox;
  }

  class QuadtreeTile<T = any> {
    constructor(options: {
      level: number;
      x: number;
      y: number;
      tilingScheme: TilingScheme;
      parent?: QuadtreeTile<T>;
    });

    data: T | undefined;

    level: number;

    x: number;

    y: number;

    tilingScheme: TilingScheme;

    parent: QuadtreeTile<T> | undefined;

    rectangle: Rectangle;

    children: QuadtreeTile[];

    state: QuadtreeTileLoadState;

    renderable: boolean;

    _distance?: number;

    upsampledFromParent: boolean;
  }

  namespace QuadtreeTileProvider {
    function computeDefaultLevelZeroMaximumGeometricError(
      tilingScheme: TilingScheme,
    ): number;
  }

  interface QuadtreeTileProviderInterface {
    quadtree: QuadtreePrimitive | undefined;
    readonly tilingScheme: TilingScheme;
    readonly errorEvent: Event;
    initialize(frameState: FrameState): void;
    update(frameState: FrameState): void;
    beginUpdate(frameState: FrameState, drawCommands: unknown[]): void;
    endUpdate(frameState: FrameState, drawCommands: unknown[]): void;
    updateForPick(frameState: FrameState): void;
    getLevelMaximumGeometricError(level: number): number;
    loadTile(frameState: FrameState, tile: QuadtreeTile): void;
    computeTileVisibility(
      tile: QuadtreeTile,
      frameState: FrameState,
    ): Visibility;
    showTileThisFrame(tile: QuadtreeTile, frameState: FrameState): void;
    computeDistanceToTile(tile: QuadtreeTile, frameState: FrameState): number;
    computeTileLoadPriority(tile: QuadtreeTile, frameState: FrameState): number;
    cancelReprojections(): void;
    isDestroyed(): boolean;
    canRefine(tile: QuadtreeTile): boolean;
    destroy(): void;
  }

  class QuadtreePrimitive {
    constructor(options: {
      tileProvider: QuadtreeTileProviderInterface;
      tileCacheSize?: number;
    });

    forEachLoadedTile(cb: (tile: QuadtreeTile) => void): void;
    forEachRenderedTile(cb: (tile: QuadtreeTile) => void): void;
    invalidateAllTiles(): void;

    beginFrame(f: FrameState): void;
    endFrame(f: FrameState): void;
    render(f: FrameState): void;
  }

  export namespace Math {
    function fog(distanceToCamera: number, density: number): number;
  }

  interface ClippingPolygon {
    _cachedPackedCartesians: number[];
    _cachedRectangle: Rectangle;
  }

  interface ClippingPolygonCollection {
    _totalPositions: number;
    setDirty(): void;
  }

  interface WebMercatorTilingScheme {
    _projection: MapProjection;
    _rectangle: Rectangle;
  }

  class ClearCommand {
    constructor(options: { depth: number });
    execute(context: unknown, passState: unknown): void;
  }

  namespace DerivedCommand {
    function createDepthOnlyDerivedCommand(
      scene: Scene,
      command: unknown,
      context: Context,
      derivedCommand?: unknown,
    ): unknown;
  }

  class Framebuffer {
    constructor(options: any);
    destroy(): void;
  }

  class PassState {
    constructor(context: any);
    framebuffer: any;
    viewport: any;
  }

  export namespace Pass {
    const CESIUM_3D_TILE: number;
    const GLOBE: number;
    const OPAQUE: number;
    const TRANSLUCENT: number;
    const OVERLAY: number;
    const SILHOUETTE: number;
  }
}
