import { expect } from 'chai';
import sinon from 'sinon';
import type { Cesium3DTileset, Globe } from '@vcmap-cesium/engine';
import {
  getCesiumMap,
  setCesiumMap,
  createInitializedTilesetLayer,
} from '../../helpers/cesiumHelpers.js';
import VcsApp from '../../../../src/vcsApp.js';
import type CesiumMap from '../../../../src/map/cesiumMap.js';
import ClippingPolygonObject, {
  type ClippingPolygonObjectOptions,
} from '../../../../src/util/clipping/clippingPolygonObject.js';
import type { CesiumTilesetLayer } from '../../../../index.js';
// adds ClippingPolygonCollection.prototype.setDirty, which the clipping polygon helpers call
import '../../../../src/cesium/clippingPolygonCollection.js';

function getTilesetVisualization(
  map: CesiumMap,
  layer: CesiumTilesetLayer,
): Cesium3DTileset | undefined {
  const vis = map.getVisualizationsForLayer(layer);
  if (vis) {
    return [...vis][0] as Cesium3DTileset;
  }
  return vis;
}

const coordinates = [
  [1, 1, 1],
  [2, 2, 2],
  [3, 3, 3],
];

describe('clippingPolygonObjectCollection', () => {
  describe('adding an item', () => {
    let app: VcsApp;
    let cesiumMap: CesiumMap;

    before(async () => {
      app = new VcsApp();
      cesiumMap = await setCesiumMap(app);
    });

    after(() => {
      cesiumMap.destroy();
      app.destroy();
    });

    it('should not activate an item, which is active on startup', () => {
      const globe = cesiumMap.getScene()?.globe;
      const clippingPolygonObject = new ClippingPolygonObject({
        coordinates,
        activeOnStartup: true,
        terrain: true,
      });
      app.clippingPolygons.add(clippingPolygonObject);
      expect(clippingPolygonObject.active).to.be.false;
      expect(
        globe?.clippingPolygons?.contains(
          clippingPolygonObject.clippingPolygon!,
        ) ?? false,
      ).to.be.false;
      app.clippingPolygons.remove(clippingPolygonObject);
      clippingPolygonObject.destroy();
    });

    it('should add the ClippingPolygons of an active item to the active maps', async () => {
      const layer = await createInitializedTilesetLayer(cesiumMap, 'layer1');
      await layer.activate();
      app.layers.add(layer);
      const vis = getTilesetVisualization(cesiumMap, layer);
      const globe = cesiumMap.getScene()?.globe;
      const clippingPolygonObject = new ClippingPolygonObject({
        coordinates,
        terrain: true,
      });
      clippingPolygonObject.activate();
      app.clippingPolygons.add(clippingPolygonObject);
      expect(
        globe?.clippingPolygons?.contains(
          clippingPolygonObject.clippingPolygon!,
        ),
      ).to.be.true;
      expect(
        vis?.clippingPolygons?.contains(clippingPolygonObject.clippingPolygon!),
      ).to.be.true;
      app.layers.remove(layer);
      cesiumMap.layerCollection.remove(layer);
      layer.destroy();
      app.clippingPolygons.remove(clippingPolygonObject);
      clippingPolygonObject.destroy();
    });

    describe('should set item listener', () => {
      let clippingPolygonObject: ClippingPolygonObject;
      let layer: CesiumTilesetLayer;
      let vis: Cesium3DTileset;
      let globe: Globe;

      before(async () => {
        layer = await createInitializedTilesetLayer(cesiumMap, 'layer2');
        await layer.activate();
        app.layers.add(layer);
        vis = getTilesetVisualization(cesiumMap, layer)!;
        globe = cesiumMap.getScene()!.globe!;
        clippingPolygonObject = new ClippingPolygonObject({
          terrain: true,
          coordinates,
        });
        app.clippingPolygons.add(clippingPolygonObject);
      });

      after(() => {
        app.clippingPolygons.remove(clippingPolygonObject);
        clippingPolygonObject.destroy();
        app.layers.remove(layer);
        cesiumMap.layerCollection.remove(layer);
        layer.destroy();
      });

      it('should listen to state changes', () => {
        clippingPolygonObject.activate();
        expect(
          globe?.clippingPolygons?.contains(
            clippingPolygonObject.clippingPolygon!,
          ),
        ).to.be.true;
        expect(
          vis?.clippingPolygons?.contains(
            clippingPolygonObject.clippingPolygon!,
          ),
        ).to.be.true;
        clippingPolygonObject.deactivate();
        expect(globe?.clippingPolygons?.length).to.be.equal(0);
        expect(vis?.clippingPolygons?.length).to.be.equal(0);
      });

      it('should listen to clipping polygon changes', () => {
        clippingPolygonObject.activate();
        clippingPolygonObject.setCoordinates([
          [13, 52],
          [14, 53],
          [13, 54],
        ]);
        expect(vis.clippingPolygons.get(0)?.positions).to.deep.equal(
          clippingPolygonObject.clippingPolygon?.positions,
        );
        expect(globe.clippingPolygons.get(0)?.positions).to.deep.equal(
          clippingPolygonObject.clippingPolygon?.positions,
        );
      });

      it('should listen to terrain change', () => {
        clippingPolygonObject.activate();
        clippingPolygonObject.terrain = false;
        expect(
          globe?.clippingPolygons?.contains(
            clippingPolygonObject.clippingPolygon!,
          ),
        ).to.be.false;
        clippingPolygonObject.terrain = true;
        expect(
          globe?.clippingPolygons?.contains(
            clippingPolygonObject.clippingPolygon!,
          ),
        ).to.be.true;
      });

      it('should listen to layerNames changes', () => {
        clippingPolygonObject.activate();
        expect(
          vis?.clippingPolygons?.contains(
            clippingPolygonObject.clippingPolygon!,
          ),
        ).to.be.true;
        clippingPolygonObject.setLayerNames([]);
        expect(
          vis?.clippingPolygons?.contains(
            clippingPolygonObject.clippingPolygon!,
          ),
        ).to.be.false;
      });
    });
  });

  describe('removing an item', () => {
    let app: VcsApp;
    let cesiumMap: CesiumMap;

    before(async () => {
      app = new VcsApp();
      cesiumMap = await setCesiumMap(app);
    });

    after(() => {
      cesiumMap.destroy();
      app.destroy();
    });

    it('should remove ClippingPolygons from active CesiumMaps', async () => {
      const layer = await createInitializedTilesetLayer(cesiumMap, 'layer3');
      await layer.activate();
      app.layers.add(layer);
      const vis = getTilesetVisualization(cesiumMap, layer);
      const globe = cesiumMap.getScene()?.globe;
      const clippingPolygonObject = new ClippingPolygonObject({
        coordinates,
        terrain: true,
      });
      app.clippingPolygons.add(clippingPolygonObject);
      clippingPolygonObject.activate();
      app.clippingPolygons.remove(clippingPolygonObject);
      expect(
        globe?.clippingPolygons?.contains(
          clippingPolygonObject.clippingPolygon!,
        ),
      ).to.be.false;
      expect(
        vis?.clippingPolygons?.contains(clippingPolygonObject.clippingPolygon!),
      ).to.be.false;
      app.layers.remove(layer);
      cesiumMap.layerCollection.remove(layer);
      layer.destroy();
      clippingPolygonObject.destroy();
    });

    // each change below would add the clipping polygon to the maps, if the listeners of the removed item were left
    describe('should unset item listener', () => {
      let clippingPolygonObject: ClippingPolygonObject | undefined;
      let layer: CesiumTilesetLayer;
      let vis: Cesium3DTileset;
      let globe: Globe;

      function expectNoClippingPolygons(): void {
        expect(globe.clippingPolygons?.length ?? 0).to.equal(0);
        expect(vis.clippingPolygons?.length ?? 0).to.equal(0);
      }

      /** adds and removes an item, so the listeners it had in the collection must be unset */
      function addAndRemove(
        options: Omit<ClippingPolygonObjectOptions, 'coordinates'>,
        active = false,
      ): ClippingPolygonObject {
        clippingPolygonObject = new ClippingPolygonObject({
          coordinates,
          ...options,
        });
        app.clippingPolygons.add(clippingPolygonObject);
        if (active) {
          clippingPolygonObject.activate();
        }
        app.clippingPolygons.remove(clippingPolygonObject);
        expectNoClippingPolygons();
        return clippingPolygonObject;
      }

      before(async () => {
        layer = await createInitializedTilesetLayer(cesiumMap, 'layer4');
        await layer.activate();
        app.layers.add(layer);
        vis = getTilesetVisualization(cesiumMap, layer)!;
        globe = cesiumMap.getScene()!.globe!;
      });

      afterEach(() => {
        clippingPolygonObject?.destroy();
        clippingPolygonObject = undefined;
      });

      after(() => {
        app.layers.remove(layer);
        cesiumMap.layerCollection.remove(layer);
        layer.destroy();
      });

      it('should not listen to state changes', () => {
        const item = addAndRemove({ terrain: true });
        item.activate();
        expectNoClippingPolygons();
      });

      it('should not listen to clipping polygon changes', () => {
        const item = addAndRemove({ terrain: true }, true);
        item.setCoordinates([
          [13, 52],
          [14, 53],
          [13, 54],
        ]);
        expectNoClippingPolygons();
      });

      it('should not listen to terrain changes', () => {
        const item = addAndRemove({ terrain: false }, true);
        item.terrain = true;
        expectNoClippingPolygons();
      });

      it('should not listen to layerNames changes', () => {
        const item = addAndRemove({ layerNames: [] }, true);
        item.setLayerNames('all');
        expectNoClippingPolygons();
      });
    });

    it('should remove the ClippingPolygons from active CesiumMaps, if the collection is cleared', () => {
      const { globe } = cesiumMap.getScene()!;
      const item = new ClippingPolygonObject({
        coordinates,
        terrain: true,
      });
      app.clippingPolygons.add(item);
      item.activate();
      expect(globe.clippingPolygons?.contains(item.clippingPolygon!)).to.be
        .true;
      app.clippingPolygons.clear();
      expect(globe.clippingPolygons?.contains(item.clippingPolygon!)).to.be
        .false;
      item.destroy();
    });
  });

  describe('replacing an item', () => {
    let app: VcsApp;
    let cesiumMap: CesiumMap;
    let layer: CesiumTilesetLayer;
    let vis: Cesium3DTileset;
    let globe: Globe;

    before(async () => {
      app = new VcsApp();
      cesiumMap = await setCesiumMap(app);
      layer = await createInitializedTilesetLayer(cesiumMap, 'layer5');
      await layer.activate();
      app.layers.add(layer);
      vis = getTilesetVisualization(cesiumMap, layer)!;
      globe = cesiumMap.getScene()!.globe!;
    });

    after(() => {
      app.layers.remove(layer);
      cesiumMap.layerCollection.remove(layer);
      layer.destroy();
      cesiumMap.destroy();
      app.destroy();
    });

    it('should remove the ClippingPolygon of the replaced item from active CesiumMaps', () => {
      const current = new ClippingPolygonObject({
        coordinates,
        activeOnStartup: true,
        terrain: true,
      });
      app.clippingPolygons.add(current);
      current.activate();
      const replacement = app.clippingPolygons.replaceConfig(current, {
        ...current.toJSON(),
        coordinates: [
          [13, 52],
          [14, 53],
          [13, 54],
        ],
      });
      expect(globe.clippingPolygons?.contains(current.clippingPolygon!)).to.be
        .false;
      expect(vis.clippingPolygons?.contains(current.clippingPolygon!)).to.be
        .false;
      // the state is up to the caller of replaceConfig, also if the replacement is active on startup
      expect(replacement.active).to.be.false;
      expect(globe.clippingPolygons?.contains(replacement.clippingPolygon!)).to
        .be.false;
      replacement.activate();
      expect(globe.clippingPolygons?.contains(replacement.clippingPolygon!)).to
        .be.true;
      app.clippingPolygons.remove(replacement);
      current.destroy();
      replacement.destroy();
    });

    describe('if the setup of the replacement fails', () => {
      let current: ClippingPolygonObject;

      beforeEach(() => {
        current = new ClippingPolygonObject({
          coordinates,
          activeOnStartup: true,
          terrain: true,
        });
        app.clippingPolygons.add(current);
        const collection = app.clippingPolygons as unknown as {
          // eslint-disable-next-line @typescript-eslint/naming-convention
          _setItemListener(item: ClippingPolygonObject): () => void;
        };
        const setItemListener = collection._setItemListener.bind(collection);
        sinon
          .stub(collection, '_setItemListener')
          .callsFake((item: ClippingPolygonObject) => {
            if (item !== current) {
              throw new Error('setup');
            }
            return setItemListener(item);
          });
      });

      afterEach(() => {
        sinon.restore();
        app.clippingPolygons.remove(current);
        current.destroy();
      });

      function replace(): void {
        expect(() =>
          app.clippingPolygons.replaceConfig(current, current.toJSON()),
        ).to.throw('setup');
        expect(app.clippingPolygons.has(current)).to.be.true;
      }

      it('should keep an item, which was deactivated, inactive', () => {
        replace();
        expect(current.active).to.be.false;
        expect(globe.clippingPolygons?.contains(current.clippingPolygon!)).to.be
          .false;
      });

      it('should add an active item to the active maps again', () => {
        current.activate();
        replace();
        expect(current.active).to.be.true;
        expect(globe.clippingPolygons?.contains(current.clippingPolygon!)).to.be
          .true;
        expect(vis.clippingPolygons?.contains(current.clippingPolygon!)).to.be
          .true;
      });

      it('should listen to the item again', () => {
        replace();
        current.activate();
        expect(globe.clippingPolygons?.contains(current.clippingPolygon!)).to.be
          .true;
      });
    });
  });

  describe('map listener', () => {
    let app: VcsApp;
    let cesiumMap: CesiumMap;
    let layer: CesiumTilesetLayer;
    let clippingPolygonObject: ClippingPolygonObject;

    before(async () => {
      app = new VcsApp();
      // not added to a map: the map of this block is only created by the first test
      layer = await createInitializedTilesetLayer(undefined, 'layer6');
      app.layers.add(layer);
    });

    after(() => {
      if (!cesiumMap.isDestroyed) cesiumMap.destroy();
      layer.destroy();
      app.destroy();
    });

    beforeEach(() => {
      clippingPolygonObject = new ClippingPolygonObject({
        coordinates,
        terrain: true,
      });
      app.clippingPolygons.add(clippingPolygonObject);
      clippingPolygonObject.activate();
    });

    afterEach(() => {
      app.clippingPolygons.remove(clippingPolygonObject);
      clippingPolygonObject.destroy();
    });

    it('should track map state changes', async () => {
      cesiumMap = getCesiumMap(app);
      app.maps.add(cesiumMap);
      const globe = cesiumMap.getScene()?.globe;
      expect(globe?.clippingPolygons).to.be.undefined;
      await app.maps.setActiveMap(cesiumMap.name);
      expect(
        globe?.clippingPolygons?.contains(
          clippingPolygonObject.clippingPolygon!,
        ),
      ).to.be.true;
    });

    it('should track visualizations being added', async () => {
      expect(getTilesetVisualization(cesiumMap, layer)).to.be.undefined;
      await layer.activate();
      const vis = getTilesetVisualization(cesiumMap, layer);
      expect(
        vis?.clippingPolygons?.contains(clippingPolygonObject.clippingPolygon!),
      ).to.be.true;
    });

    it('should track visualizations being removed', () => {
      const vis = getTilesetVisualization(cesiumMap, layer)!;
      expect(
        vis.clippingPolygons?.contains(clippingPolygonObject.clippingPolygon!),
      ).to.be.true;
      const remove = sinon.spy(vis.clippingPolygons, 'remove');
      app.layers.remove(layer);
      expect(getTilesetVisualization(cesiumMap, layer)).to.be.undefined;
      expect(remove).to.have.been.calledWith(
        clippingPolygonObject.clippingPolygon,
      );
      remove.restore();
    });

    it('should handle removed CesiumMaps', () => {
      const globe = cesiumMap.getScene()?.globe;
      const remove = sinon.spy(globe!.clippingPolygons, 'remove');
      app.maps.remove(cesiumMap);
      expect(remove).to.have.been.calledWith(
        clippingPolygonObject.clippingPolygon,
      );
    });

    it('should handle replaced CesiumMaps', async () => {
      cesiumMap = await setCesiumMap(app);
      const globe = cesiumMap.getScene()?.globe;
      expect(
        globe?.clippingPolygons?.contains(
          clippingPolygonObject.clippingPolygon!,
        ),
      ).to.be.true;
      const remove = sinon.spy(globe!.clippingPolygons, 'remove');
      app.maps.replaceConfig(cesiumMap, cesiumMap.toJSON());
      expect(remove).to.have.been.calledWith(
        clippingPolygonObject.clippingPolygon,
      );
      expect(cesiumMap.isDestroyed).to.be.true;
    });
  });
});
