import { expect } from 'chai';
import sinon from 'sinon';
import { getLogger } from '@vcsuite/logger';
import { MapEvent } from 'ol';
import { JulianDate } from '@vcmap-cesium/engine';
import { getOpenlayersMap } from '../helpers/openlayersHelpers.js';
import Viewpoint from '../../../src/util/viewpoint.js';
import MapCollection from '../../../src/util/mapCollection.js';
import OpenlayersMap from '../../../src/map/openlayersMap.js';
import { getVcsEventSpy, getCesiumMap } from '../helpers/cesiumHelpers.js';
import LayerCollection from '../../../src/util/layerCollection.js';
import Layer from '../../../src/layer/layer.js';
import VcsMap, { type VcsMapOptions } from '../../../src/map/vcsMap.js';
import {
  makeOverrideCollection,
  type PanoramaImage,
  type PanoramaMap,
  type CesiumMap,
  type OverrideCollection,
  EventType,
  moduleIdSymbol,
} from '../../../index.js';
import {
  getPanoramaImage,
  getPanoramaMap,
} from '../helpers/panoramaHelpers.js';

describe('MapCollection', () => {
  let target: HTMLElement;
  let sandbox: sinon.SinonSandbox;

  before(() => {
    sandbox = sinon.createSandbox();
    target = document.createElement('div');
  });

  afterEach(() => {
    sandbox.restore();
  });

  describe('adding a map', () => {
    let mapCollection: MapCollection;
    let map: VcsMap;

    before(() => {
      mapCollection = new MapCollection();
      mapCollection.setTarget(target);
      map = new OpenlayersMap({});
      mapCollection.add(map);
    });

    after(() => {
      map.destroy();
      mapCollection.destroy();
    });

    it('should add a new map', () => {
      expect(mapCollection.has(map)).to.be.true;
    });

    it('should set the target on the map', () => {
      expect(map.target).to.equal(target);
    });

    it('should set the layerCollection to the map collections layerCollection', () => {
      expect(map.layerCollection).to.equal(mapCollection.layerCollection);
    });
  });

  describe('removing a map', () => {
    describe('which was part of the collection', () => {
      let mapCollection: MapCollection;
      let map: VcsMap;

      before(() => {
        mapCollection = new MapCollection();
        mapCollection.setTarget(target);
        map = new OpenlayersMap({});
        mapCollection.add(map);
        mapCollection.remove(map);
      });

      after(() => {
        map.destroy();
        mapCollection.destroy();
      });

      it('should remove a new map', () => {
        expect(mapCollection.has(map)).to.be.false;
      });

      it('should set the target on the map to null', () => {
        expect(map.target).to.be.null;
      });

      it('should set an empty layerCollection to the map', () => {
        expect(map.layerCollection).to.not.equal(mapCollection.layerCollection);
        expect(map.layerCollection).to.be.an.instanceOf(LayerCollection);
      });
    });

    describe('which was not part of the collection', () => {
      let mapCollection: MapCollection;
      let otherMapCollection: MapCollection;
      let map: VcsMap;

      before(() => {
        mapCollection = new MapCollection();
        otherMapCollection = new MapCollection();
        mapCollection.setTarget(target);
        map = new OpenlayersMap({});
        mapCollection.add(map);
        otherMapCollection.remove(map);
      });

      after(() => {
        map.destroy();
        mapCollection.destroy();
      });

      it('should maintain the collection', () => {
        expect(mapCollection.has(map)).to.be.true;
        expect(otherMapCollection.has(map)).to.be.false;
      });

      it('should set the target on the map', () => {
        expect(map.target).to.equal(target);
      });

      it('should set the layerCollection to the map collections layerCollection', () => {
        expect(map.layerCollection).to.equal(mapCollection.layerCollection);
      });
    });

    describe('which was the active map', () => {
      let mapCollection: MapCollection;
      let map: OpenlayersMap;

      before(async () => {
        mapCollection = new MapCollection();
        map = await getOpenlayersMap();
        mapCollection.add(map);
        mapCollection.setTarget(target);
        await mapCollection.setActiveMap(map.name);
        mapCollection.remove(map);
      });

      after(() => {
        map.destroy();
        mapCollection.destroy();
      });

      it('should set the activeMap to null', () => {
        expect(mapCollection.activeMap).to.be.null;
      });

      it('should no longer listen to the postRender event on said map', () => {
        const spy = getVcsEventSpy(mapCollection.postRender, sandbox);
        map.postRender.raiseEvent({
          originalEvent: new MapEvent('postrender', map.olMap!),
          map,
        });
        expect(spy).to.not.have.been.called;
      });
    });
  });

  describe('setting a layerCollection', () => {
    let mapCollection: MapCollection;
    let map: VcsMap;
    let layerCollection: LayerCollection;

    before(() => {
      mapCollection = new MapCollection();
      map = new OpenlayersMap({});
      mapCollection.add(map);
      layerCollection = LayerCollection.from([
        new Layer({
          name: 'layer1',
        }),
      ]);
      mapCollection.layerCollection = layerCollection;
    });

    after(() => {
      map.destroy();
      mapCollection.destroy();
    });

    it('should set the layerCollection', () => {
      expect(mapCollection.layerCollection).to.equal(layerCollection);
    });

    it('should set the layerCollection on the map', () => {
      expect(map.layerCollection).to.equal(layerCollection);
    });
  });

  describe('split position', () => {
    let mapCollection: MapCollection;
    let map: VcsMap;

    before(() => {
      mapCollection = new MapCollection();
      map = new OpenlayersMap({});
      mapCollection.add(map);
      mapCollection.setTarget(target);
    });

    after(() => {
      map.destroy();
      mapCollection.destroy();
    });

    it('should return position', () => {
      // @ts-expect-error private
      mapCollection._splitPosition = 0.1;
      expect(mapCollection.splitPosition).to.equal(0.1);
    });

    it('should set position', () => {
      mapCollection.splitPosition = 0.6;
      expect(mapCollection.splitPosition).to.equal(0.6);
    });

    it('should throw, when setting bellow 0', () => {
      function setBellowZero(): void {
        mapCollection.splitPosition = -1;
      }

      expect(setBellowZero).to.throw('Position must be between 0 and 1');
    });

    it('should throw, when setting above 1', () => {
      function setAboveZero(): void {
        mapCollection.splitPosition = 2;
      }

      expect(setAboveZero).to.throw('Position must be between 0 and 1');
    });

    it('should update splitPosition and raise splitPositionChanged event', () => {
      const { splitPosition } = mapCollection;
      const spy = sinon.spy();
      mapCollection.splitPositionChanged.addEventListener(spy);
      mapCollection.splitPosition += 0.1;
      expect(mapCollection.splitPosition).to.equal(splitPosition + 0.1);
      expect(map.splitPosition).to.equal(mapCollection.splitPosition);
      expect(spy).to.have.been.calledOnceWith(splitPosition + 0.1);
    });

    it('should NOT update splitPosition and raise splitPositionChanged event, if the delta is too small', () => {
      const { splitPosition } = mapCollection;
      const spy = sinon.spy();
      mapCollection.splitPositionChanged.addEventListener(spy);
      mapCollection.splitPosition += 0.00001;
      expect(mapCollection.splitPosition).to.equal(splitPosition);
      expect(map.splitPosition).to.equal(mapCollection.splitPosition);
      expect(spy).to.not.have.been.called;
    });
  });

  describe('setting a target', () => {
    let mapCollection: MapCollection;
    let map: VcsMap;

    before(() => {
      mapCollection = new MapCollection();
      map = new OpenlayersMap({});
      mapCollection.add(map);
      mapCollection.setTarget(target);
    });

    after(() => {
      map.destroy();
      mapCollection.destroy();
    });

    it('should set the target', () => {
      expect(mapCollection.target).to.equal(target);
    });

    it('should set the target on the map', () => {
      expect(map.target).to.equal(target);
    });
  });

  describe('setting the active map', () => {
    /** @type {import("@vcmap/core").MapCollection} */
    let mapCollection: MapCollection;
    let openlayers: OpenlayersMap;
    let cesiumMap: CesiumMap;

    beforeEach(async () => {
      openlayers = await getOpenlayersMap();
      cesiumMap = getCesiumMap();
      mapCollection = MapCollection.from([openlayers, cesiumMap]);
      mapCollection.setTarget(target);
    });

    afterEach(() => {
      openlayers.destroy();
      cesiumMap.destroy();
      mapCollection.destroy();
    });

    it('should set the map as the active map', async () => {
      await mapCollection.setActiveMap(openlayers.name);
      expect(mapCollection.activeMap).to.equal(openlayers);
    });

    it('should activate the map', async () => {
      await mapCollection.setActiveMap(openlayers.name);
      expect(openlayers.active).to.be.true;
    });

    it('should publish the map activated event', async () => {
      const spy = getVcsEventSpy(mapCollection.mapActivated, sandbox);
      await mapCollection.setActiveMap(openlayers.name);
      expect(spy).to.have.been.calledWithExactly(openlayers);
    });

    it('stops activation when a loading listener clears the maps', async () => {
      const activated = sandbox.spy();
      mapCollection.mapActivated.addEventListener(activated);
      openlayers.stateChanged.addEventListener(() => {
        if (openlayers.loading) {
          mapCollection.clear();
        }
      });

      await mapCollection.setActiveMap(openlayers.name);
      expect(mapCollection.activeMap).to.be.null;
      expect(openlayers.active).to.be.false;
      expect(openlayers.loading).to.be.false;
      expect(openlayers.mapElement.style.display).to.equal('none');
      expect(activated).to.not.have.been.called;
    });

    it('skips activation notifications if the map leaves during a viewpoint move', async () => {
      await mapCollection.setActiveMap(openlayers.name);
      sandbox.stub(openlayers, 'getViewpoint').resolves(new Viewpoint({}));
      sandbox.stub(cesiumMap, 'gotoViewpoint').callsFake(() => {
        mapCollection.remove(cesiumMap);
        return Promise.resolve();
      });
      const activated = sandbox.spy();
      mapCollection.mapActivated.addEventListener(activated);
      await mapCollection.setActiveMap(cesiumMap.name);
      expect(mapCollection.activeMap).to.be.null;
      expect(cesiumMap.active).to.be.false;
      expect(activated).to.not.have.been.called;
    });

    it('should raise the post render event from said map', async () => {
      await mapCollection.setActiveMap(openlayers.name);
      let event = null;
      mapCollection.postRender.addEventListener((e) => {
        event = e;
      });
      openlayers.requestRender();
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      expect(event).to.not.be.null;
      expect(event).to.have.property('map', openlayers);
    });

    describe('previous map is another map', () => {
      let vp;

      beforeEach(async () => {
        await mapCollection.setActiveMap(cesiumMap.name);
        vp = new Viewpoint({
          groundPosition: [0, 0, 0],
          cameraPosition: [0, 0, 200],
          distance: 200,
          pitch: -45,
        });
        await cesiumMap.gotoViewpoint(vp);
      });

      it('should check, if the current viewpoint can be shown', async () => {
        const canShowViewpoint = sandbox.spy(openlayers, 'canShowViewpoint');
        await mapCollection.setActiveMap(openlayers.name);
        expect(canShowViewpoint).to.have.been.called;
      });

      it('should deactivate the previous map', async () => {
        await mapCollection.setActiveMap(openlayers.name);
        expect(cesiumMap.active).to.be.false;
      });

      it('should set the previous maps viewpoint on the new map', async () => {
        await mapCollection.setActiveMap(openlayers.name);
        const newVp = await openlayers.getViewpoint();
        newVp!.pitch = -45;
        expect(newVp!.groundPosition).to.have.members([0, 0]);
        expect(newVp!.distance).to.equal(200);
      });

      it('should reset the prvious maps roll', async () => {
        cesiumMap.getScene()!.camera.setView({
          orientation: { heading: 0, pitch: 0, roll: Math.PI / 2 },
        });
        await mapCollection.setActiveMap(openlayers.name);
        const newVp = await openlayers.getViewpoint();
        newVp!.pitch = -45;
        expect(newVp!.groundPosition).to.have.members([0, 0]);
        expect(newVp!.distance).to.equal(200);
        expect(newVp!.roll).to.equal(0);
      });

      it('should no longer listen to post render events from the previous map', async () => {
        await mapCollection.setActiveMap(openlayers.name);
        const spy = getVcsEventSpy(mapCollection.postRender, sandbox);
        cesiumMap.postRender.raiseEvent({
          map: cesiumMap,
          // @ts-expect-error wront original event
          originalEven: { scene: cesiumMap.getScene(), time: JulianDate.now() },
        });
        expect(spy).to.not.have.been.called;
      });

      describe('cant show viewpoint & fallbackMap is defined', () => {
        let fallbackMap: VcsMap;

        beforeEach(async () => {
          fallbackMap = await getOpenlayersMap({ name: 'test' });
          mapCollection.add(fallbackMap);
          openlayers.fallbackMap = 'test';
          sandbox.stub(openlayers, 'canShowViewpoint').resolves(false);
        });

        it('should publish the MAP_FALLBACK_ACTIVATED event', async () => {
          const spy = getVcsEventSpy(
            mapCollection.fallbackMapActivated,
            sandbox,
          );
          await mapCollection.setActiveMap(openlayers.name);
          expect(spy).to.have.been.called;
        });

        it('should call _activateMapHandler with the fallback map', async () => {
          await mapCollection.setActiveMap(openlayers.name);
          expect(mapCollection.activeMap).to.equal(fallbackMap);
        });

        it('should activate the map, if the map has no fallbackMap defined', async () => {
          openlayers.fallbackMap = null;
          await mapCollection.setActiveMap(openlayers.name);
          expect(mapCollection.activeMap).to.equal(openlayers);
        });
      });

      describe('cant show viewpoint & fallbackToCurrent is defined', () => {
        beforeEach(() => {
          openlayers.fallbackToCurrentMap = true;
          sandbox.stub(openlayers, 'canShowViewpoint').resolves(false);
        });

        it('should publish the MAP_FALLBACK_ACTIVATED event', async () => {
          const spy = getVcsEventSpy(
            mapCollection.fallbackMapActivated,
            sandbox,
          );
          await mapCollection.setActiveMap(openlayers.name);
          expect(spy).to.have.been.called;
        });

        it('should call _activateMapHandler with the fallback map', async () => {
          await mapCollection.setActiveMap(openlayers.name);
          expect(mapCollection.activeMap).to.equal(cesiumMap);
        });
      });

      describe('map cannot be initialized', () => {
        let fallbackMap: VcsMap;
        let initialize: sinon.SinonStub;

        beforeEach(async () => {
          fallbackMap = await getOpenlayersMap({ name: 'test' });
          mapCollection.add(fallbackMap);
          openlayers.fallbackMap = 'test';
          initialize = sandbox.stub(openlayers, 'initialize').rejects();
        });

        it('should raise the initialize error event', async () => {
          const spy = getVcsEventSpy(mapCollection.initializeError, sandbox);
          await mapCollection.setActiveMap(openlayers.name);
          expect(spy).to.have.been.called;
        });

        it('should have failed the map, once the initialize error event is raised', async () => {
          let failed: boolean | undefined;
          mapCollection.initializeError.addEventListener(({ map }) => {
            ({ failed } = map);
          });
          await mapCollection.setActiveMap(openlayers.name);
          expect(failed).to.be.true;
        });

        it('should raise the fallback map activated event', async () => {
          const spy = getVcsEventSpy(
            mapCollection.fallbackMapActivated,
            sandbox,
          );
          await mapCollection.setActiveMap(openlayers.name);
          expect(spy).to.have.been.called;
        });

        it('should set the fallback map active', async () => {
          await mapCollection.setActiveMap(openlayers.name);
          expect(mapCollection.activeMap).to.equal(fallbackMap);
        });

        it('should keep the map in the collection', async () => {
          const removed = getVcsEventSpy(mapCollection.removed, sandbox);
          await mapCollection.setActiveMap(openlayers.name);
          expect(mapCollection.has(openlayers)).to.be.true;
          expect(removed).to.not.have.been.called;
        });

        it('should activate the fallback map without initializing the map again', async () => {
          const error = sandbox.spy();
          mapCollection.initializeError.addEventListener(error);
          await mapCollection.setActiveMap(openlayers.name);
          await mapCollection.setActiveMap(cesiumMap.name);
          await mapCollection.setActiveMap(openlayers.name);
          expect(mapCollection.activeMap).to.equal(fallbackMap);
          expect(initialize).to.have.been.calledOnce;
          expect(error).to.have.been.calledOnce;
        });

        it('should raise the initialize error event once for concurrent calls', async () => {
          const error = sandbox.spy();
          mapCollection.initializeError.addEventListener(error);
          await Promise.all([
            mapCollection.setActiveMap(openlayers.name),
            mapCollection.setActiveMap(openlayers.name),
          ]);
          expect(mapCollection.activeMap).to.equal(fallbackMap);
          expect(error).to.have.been.calledOnce;
        });

        it('should not use a failed map as the fallback', async () => {
          fallbackMap.fallbackMap = openlayers.name;
          sandbox.stub(fallbackMap, 'initialize').rejects();
          await mapCollection.setActiveMap(openlayers.name);
          expect(mapCollection.activeMap).to.equal(cesiumMap);
        });

        it('should reject, if no map can be activated, and only warn on the next call', async () => {
          fallbackMap.fallbackMap = openlayers.name;
          sandbox.stub(fallbackMap, 'initialize').rejects();
          mapCollection.remove(cesiumMap);
          let error: unknown;
          await mapCollection
            .setActiveMap(openlayers.name)
            .catch((e: unknown) => {
              error = e;
            });
          expect(error)
            .to.be.an.instanceOf(Error)
            .and.to.have.property('message', 'cannot activate a single map');
          const warning = sandbox.stub(getLogger('MapCollection'), 'warning');
          await mapCollection.setActiveMap(openlayers.name);
          expect(warning).to.have.been.calledOnce;
          expect(mapCollection.activeMap).to.be.null;
        });
      });
    });

    describe('previous active map was removed', () => {
      let vp;

      beforeEach(async () => {
        await mapCollection.setActiveMap(cesiumMap.name);
        vp = new Viewpoint({
          groundPosition: [0, 0, 0],
          cameraPosition: [0, 0, 200],
          distance: 200,
          pitch: -45,
        });
        await cesiumMap.gotoViewpoint(vp);
        mapCollection.remove(cesiumMap);
      });

      it('should use a cachedViewpoint from the last activeMap', async () => {
        await mapCollection.setActiveMap(openlayers.name);
        const newVp = await openlayers.getViewpoint();
        newVp!.pitch = -45;
        expect(newVp!.groundPosition).to.have.members([0, 0]);
        expect(newVp!.distance).to.equal(200);
      });
    });
  });

  describe('setting a panorama map with a specific image', () => {
    let mapCollection: MapCollection;
    let openlayers: OpenlayersMap;
    let cesiumMap: CesiumMap;
    let panoramaMap: PanoramaMap;
    let panoramaImage: PanoramaImage;
    let destroy: () => void;

    before(async () => {
      ({ panoramaImage, destroy } = await getPanoramaImage({}));
    });

    beforeEach(async () => {
      openlayers = await getOpenlayersMap();
      cesiumMap = getCesiumMap();
      panoramaMap = getPanoramaMap();
      mapCollection = MapCollection.from([openlayers, cesiumMap, panoramaMap]);
      mapCollection.setTarget(target);
      await mapCollection.setActiveMap(openlayers.name);
    });

    afterEach(() => {
      openlayers.destroy();
      cesiumMap.destroy();
      panoramaMap.destroy();
      mapCollection.destroy();
    });

    after(() => {
      destroy();
    });

    it('should set the panorama image on the panorama map', async () => {
      await mapCollection.activatePanoramaMap(panoramaMap, panoramaImage);
      expect(mapCollection.activeMap).to.equal(panoramaMap);
      expect(panoramaMap.currentPanoramaImage).to.equal(panoramaImage);
    });

    it('should keep the active map, if the panorama map failed', async () => {
      await mapCollection.setActiveMap(cesiumMap.name);
      panoramaMap.setFailed();
      await mapCollection.activatePanoramaMap(panoramaMap, panoramaImage);
      expect(mapCollection.activeMap).to.equal(cesiumMap);
      expect(cesiumMap.active).to.be.true;
    });

    it('should keep the active map, if the panorama map is removed while it initializes', async () => {
      await mapCollection.setActiveMap(cesiumMap.name);
      const promise = mapCollection.activatePanoramaMap(
        panoramaMap,
        panoramaImage,
      );
      mapCollection.remove(panoramaMap);
      await promise;
      expect(mapCollection.activeMap).to.equal(cesiumMap);
      expect(cesiumMap.active).to.be.true;
      expect(panoramaMap.active).to.be.false;
    });

    describe('if the panorama map fails to initialize', () => {
      let initializeError: sinon.SinonSpy;

      beforeEach(async () => {
        await mapCollection.setActiveMap(cesiumMap.name);
        sandbox
          .stub(panoramaMap, 'initialize')
          .rejects(new Error('WebGL is not supported'));
        sandbox.stub(getLogger('MapCollection'), 'error');
        initializeError = sandbox.spy();
        mapCollection.initializeError.addEventListener(initializeError);
        await mapCollection.activatePanoramaMap(panoramaMap, panoramaImage);
      });

      it('should fail the panorama map and keep it in the collection', () => {
        expect(panoramaMap.failed).to.be.true;
        expect(mapCollection.has(panoramaMap)).to.be.true;
      });

      it('should raise the initialize error event', () => {
        expect(initializeError).to.have.been.calledOnceWith(
          sinon.match({ map: panoramaMap }),
        );
      });

      it('should keep the active map', () => {
        expect(mapCollection.activeMap).to.equal(cesiumMap);
        expect(cesiumMap.active).to.be.true;
      });
    });

    describe('if the current map is a cesium map', () => {
      beforeEach(async () => {
        await mapCollection.setActiveMap(cesiumMap.name);
      });

      it('should go to the viewpoint of the panorama image, if the current map is a cesium map', async () => {
        const gotoVpSpy = sinon.spy(cesiumMap, 'gotoViewpoint');
        await mapCollection.activatePanoramaMap(panoramaMap, panoramaImage);
        expect(gotoVpSpy).to.have.been.calledOnce;
      });

      it('should set the heading of the current map on the panorama view', async () => {
        cesiumMap.getScene()!.camera.setView({
          orientation: { heading: Math.PI, pitch: 0, roll: 0 },
        });
        await mapCollection.activatePanoramaMap(panoramaMap, panoramaImage);
        expect(panoramaMap.panoramaView).to.have.property('heading', Math.PI);
      });
    });
  });

  describe('overrideMapCollection', () => {
    let mapCollection: OverrideCollection<VcsMap, MapCollection, VcsMapOptions>;

    beforeEach(() => {
      mapCollection = makeOverrideCollection<
        VcsMap,
        MapCollection,
        VcsMapOptions
      >(new MapCollection(), {
        getDynamicModuleId: () => {
          return 'uuid';
        },
        ctor: VcsMap,
      });
    });

    afterEach(() => {
      mapCollection.destroy();
    });

    describe('on override', () => {
      it('the originalMap should not be activeMap after override', async () => {
        const originalMap = new VcsMap({
          name: 'map',
        });
        /** @type {VcsMap} */
        const overrideMap = new VcsMap({
          name: 'map',
        });
        // a module only overrides the items of other modules
        originalMap[moduleIdSymbol] = 'otherModule';
        mapCollection.add(originalMap);
        await mapCollection.setActiveMap('map');
        mapCollection.override(overrideMap);
        expect(mapCollection.activeMap).to.not.be.equal(originalMap);
        originalMap.destroy();
        overrideMap.destroy();
      });

      it('should synchronize the viewpoint on overriding and setting again an activeMap', async () => {
        const olMap = await getOpenlayersMap({ name: 'map' });
        const olMap2 = await getOpenlayersMap({ name: 'map' });
        olMap[moduleIdSymbol] = 'otherModule';
        mapCollection.add(olMap);
        await mapCollection.setActiveMap('map');
        const vp = new Viewpoint({
          groundPosition: [0, 0, 0],
          cameraPosition: [0, 0, 200],
          distance: 200,
          pitch: -45,
        });
        await olMap.gotoViewpoint(vp);
        mapCollection.override(olMap2);
        await mapCollection.setActiveMap('map');
        const newVp = await olMap2.getViewpoint();
        expect(newVp!.groundPosition).to.have.members([0, 0]);
        expect(newVp!.distance).to.equal(200);
      });
    });
  });

  describe('requestExclusiveMapControls', () => {
    let mapCollection: MapCollection;
    let openlayers: OpenlayersMap;
    let cesiumMap: CesiumMap;
    const disableMovementOptions = {
      apiCalls: true,
      keyEvents: true,
      pointerEvents: true,
    };

    beforeEach(async () => {
      openlayers = await getOpenlayersMap();
      cesiumMap = getCesiumMap();
      mapCollection = MapCollection.from([openlayers, cesiumMap]);
      mapCollection.setTarget(target);
      await mapCollection.setActiveMap(cesiumMap.name);
    });

    afterEach(() => {
      openlayers.destroy();
      cesiumMap.destroy();
      mapCollection.destroy();
    });

    it('should pass options to activeMap.disableMovement', () => {
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      expect(mapCollection.activeMap!.movementApiCallsDisabled).to.be.true;
      expect(mapCollection.activeMap!.movementKeyEventsDisabled).to.be.true;
      expect(mapCollection.activeMap!.movementPointerEventsDisabled).to.be.true;
    });

    it('should listen to active map changes and reset prev map', async () => {
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      expect(openlayers.movementApiCallsDisabled).to.be.false;
      expect(cesiumMap.movementApiCallsDisabled).to.be.true;
      await mapCollection.setActiveMap(openlayers.name);
      expect(openlayers.movementApiCallsDisabled).to.be.true;
      expect(cesiumMap.movementApiCallsDisabled).to.be.false;
    });

    it('should hand the restrictions to the map, which supersedes a map still activating', async () => {
      const other = await getOpenlayersMap({ name: 'other' });
      mapCollection.add(other);
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      let release = (): void => {};
      const activating = new Promise<void>((resolve) => {
        sandbox.stub(openlayers, 'activate').callsFake(() => {
          resolve();
          return new Promise<void>((r) => {
            release = r;
          });
        });
      });
      const first = mapCollection.setActiveMap(openlayers.name);
      await activating;
      await mapCollection.setActiveMap(other.name);
      release();
      await first;
      expect(mapCollection.activeMap).to.equal(other);
      expect(other.movementApiCallsDisabled).to.be.true;
      expect(other.movementKeyEventsDisabled).to.be.true;
      expect(other.movementPointerEventsDisabled).to.be.true;
      expect(cesiumMap.movementApiCallsDisabled).to.be.false;
      expect(openlayers.movementApiCallsDisabled).to.be.false;
      other.destroy();
    });

    it('should reset after calling return function', () => {
      const reset = mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      reset();
      expect(cesiumMap.movementApiCallsDisabled).to.be.false;
    });

    it('should call removed callback when removed by another exclusive map control', () => {
      const spy = sinon.spy();
      mapCollection.requestExclusiveMapControls(disableMovementOptions, spy);
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      expect(spy).to.have.been.called;
    });

    it('should not reset if not exclusiveMapControls owner', () => {
      const reset1 = mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      reset1();
      expect(cesiumMap.movementApiCallsDisabled).to.be.true;
    });

    it('should raise the exclusiveMapControlsChanged event, when setting', () => {
      const spy = sinon.spy();
      mapCollection.exclusiveMapControlsChanged.addEventListener(spy);
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      expect(spy).to.have.been.calledOnce;
    });

    it('should reset exclusive map controls', () => {
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );

      mapCollection.resetExclusiveMapControls();

      expect(cesiumMap.movementApiCallsDisabled).to.be.false;
    });

    it('should call removed callback, when resetting to default navigation', () => {
      const spy = sinon.spy();
      mapCollection.requestExclusiveMapControls(disableMovementOptions, spy);
      mapCollection.resetExclusiveMapControls();
      expect(spy).to.have.been.called;
    });

    it('should raise the exclusiveMapControlsChanged event, when resetting', () => {
      const spy = sinon.spy();
      mapCollection.requestExclusiveMapControls(
        disableMovementOptions,
        () => {},
      );
      mapCollection.exclusiveMapControlsChanged.addEventListener(spy);
      mapCollection.resetExclusiveMapControls();
      expect(spy).to.have.been.calledOnce;
    });

    it('should not call exclusiveMapControlsChanged event, when resetting to default navigation without an exclusive map control set', () => {
      const spy = sinon.spy();
      mapCollection.exclusiveMapControlsChanged.addEventListener(spy);
      mapCollection.resetExclusiveMapControls();
      expect(spy).to.not.have.been.called;
    });
  });

  describe('pausing panorama selection tools', () => {
    let mapCollection: MapCollection;

    beforeEach(() => {
      mapCollection = new MapCollection();
    });

    afterEach(() => {
      mapCollection.destroy();
    });

    it('should set pausePanoramaSelectionTools to true', () => {
      mapCollection.pausePanoramaImageSelection = true;
      expect(mapCollection.pausePanoramaImageSelection).to.be.true;
    });

    it('should set pausePanoramaSelectionTools to false', () => {
      mapCollection.pausePanoramaImageSelection = true;
      mapCollection.pausePanoramaImageSelection = false;
      expect(mapCollection.pausePanoramaImageSelection).to.be.false;
    });

    it('should disable the selection tool when paused', () => {
      mapCollection.pausePanoramaImageSelection = true;
      expect(mapCollection.panoramaImageSelection.active).to.equal(
        EventType.NONE,
      );
    });

    it('should enable the selection tool when unpaused', () => {
      mapCollection.pausePanoramaImageSelection = true;
      mapCollection.pausePanoramaImageSelection = false;
      expect(mapCollection.panoramaImageSelection.active).to.not.equal(
        EventType.NONE,
      );
    });
  });

  describe('setup and teardown of maps', () => {
    let mapCollection: MapCollection;
    let map: VcsMap;

    beforeEach(() => {
      mapCollection = new MapCollection();
      mapCollection.setTarget(target);
      map = new OpenlayersMap({ name: 'map' });
    });

    afterEach(() => {
      mapCollection.destroy();
      map.destroy();
    });

    function raisePointerEvent(): void {
      // the event handler is stubbed: the payload does not matter
      const event: unknown = {};
      map.pointerInteractionEvent.raiseEvent(
        event as Parameters<typeof map.pointerInteractionEvent.raiseEvent>[0],
      );
    }

    it('should have set up the map, when the first added listener is called', () => {
      const handleMapEvent = sandbox.stub(
        mapCollection.eventHandler,
        'handleMapEvent',
      );
      const observed: Record<string, unknown> = {};
      mapCollection.added.addEventListener((m) => {
        observed.target = m.target;
        observed.layerCollection = m.layerCollection;
        raisePointerEvent();
        observed.pointer = handleMapEvent.called;
      });
      mapCollection.add(map);
      expect(observed).to.deep.equal({
        target,
        layerCollection: mapCollection.layerCollection,
        pointer: true,
      });
    });

    it('should no longer pass pointer events of a removed map', () => {
      const handleMapEvent = sandbox.stub(
        mapCollection.eventHandler,
        'handleMapEvent',
      );
      mapCollection.add(map);
      expect(mapCollection.remove(map)).to.be.true;
      raisePointerEvent();
      expect(handleMapEvent).to.not.have.been.called;
    });

    it('should not tear down a member, if another map with its name is removed', () => {
      mapCollection.add(map);
      const stale = new OpenlayersMap({ name: 'map' });
      expect(mapCollection.remove(stale)).to.be.false;
      expect(map.target).to.equal(target);
      expect(map.layerCollection).to.equal(mapCollection.layerCollection);
      stale.destroy();
    });

    it('should tear down each map on clear, as removing it does', async () => {
      const handleMapEvent = sandbox.stub(
        mapCollection.eventHandler,
        'handleMapEvent',
      );
      mapCollection.add(map);
      await mapCollection.setActiveMap('map');
      let targetInListener: HTMLElement | null | undefined;
      mapCollection.removed.addEventListener((m) => {
        targetInListener = m.target;
      });
      mapCollection.clear();
      expect(targetInListener).to.be.null;
      expect(mapCollection.activeMap).to.be.null;
      expect(map.layerCollection).to.not.equal(mapCollection.layerCollection);
      raisePointerEvent();
      expect(handleMapEvent).to.not.have.been.called;
    });

    it('should detach the active map, even if its deactivation throws', async () => {
      const logError = sandbox.stub(getLogger('Collection'), 'error');
      mapCollection.add(map);
      await mapCollection.setActiveMap('map');
      map.stateChanged.addEventListener(() => {
        throw new Error('listener');
      });
      expect(mapCollection.remove(map)).to.be.true;
      expect(mapCollection.has(map)).to.be.false;
      expect(mapCollection.activeMap).to.be.null;
      expect(map.target).to.be.null;
      expect(map.layerCollection).to.not.equal(mapCollection.layerCollection);
      expect(logError).to.have.been.calledOnce;
    });

    function makeOverrideMapCollection(): OverrideCollection<
      VcsMap,
      MapCollection,
      VcsMapOptions
    > {
      return makeOverrideCollection<VcsMap, MapCollection, VcsMapOptions>(
        mapCollection,
        {
          getDynamicModuleId: () => 'dynamicModuleId',
          deserializeItem: (options) => new OpenlayersMap(options),
          ctor: VcsMap,
        },
      );
    }

    function observeSetup(): Record<string, unknown> {
      const observed: Record<string, unknown> = {};
      mapCollection.added.addEventListener((m) => {
        observed.target = m.target;
        observed.layerCollection = m.layerCollection;
        observed.owner = m[moduleIdSymbol];
      });
      return observed;
    }

    it('should have set up the replacement of replaceConfig and torn down the source', () => {
      const overrideCollection = makeOverrideMapCollection();
      map[moduleIdSymbol] = 'dynamicModuleId';
      overrideCollection.add(map);
      const observed = observeSetup();
      const replacement = overrideCollection.replaceConfig(map, map.toJSON());
      expect(observed).to.deep.equal({
        target,
        layerCollection: overrideCollection.layerCollection,
        owner: 'dynamicModuleId',
      });
      expect(overrideCollection.getByKey('map')).to.equal(replacement);
      expect(map.isDestroyed).to.be.true;
    });

    it('should have set up the replacement of renameItem and torn down the source', () => {
      const overrideCollection = makeOverrideMapCollection();
      map[moduleIdSymbol] = 'dynamicModuleId';
      overrideCollection.add(map);
      const observed = observeSetup();
      const renamed = overrideCollection.renameItem(map, 'renamed');
      expect(observed).to.deep.equal({
        target,
        layerCollection: overrideCollection.layerCollection,
        owner: 'dynamicModuleId',
      });
      expect(overrideCollection.getByKey('renamed')).to.equal(renamed);
      expect(overrideCollection.hasKey('map')).to.be.false;
      expect(map.isDestroyed).to.be.true;
    });

    it('should tear down a map replaced by override', async () => {
      const overrideCollection = makeOverrideCollection<
        VcsMap,
        MapCollection,
        VcsMapOptions
      >(mapCollection, {
        getDynamicModuleId: () => 'dynamicModuleId',
        ctor: VcsMap,
      });
      const handleMapEvent = sandbox.stub(
        overrideCollection.eventHandler,
        'handleMapEvent',
      );
      map[moduleIdSymbol] = 'otherModule';
      overrideCollection.add(map);
      await overrideCollection.setActiveMap('map');
      const overrideMap = new OpenlayersMap({ name: 'map' });
      overrideCollection.override(overrideMap);
      expect(map.target).to.be.null;
      raisePointerEvent();
      expect(handleMapEvent).to.not.have.been.called;
      expect(overrideMap.target).to.equal(target);
      overrideMap.destroy();
    });
  });
});
