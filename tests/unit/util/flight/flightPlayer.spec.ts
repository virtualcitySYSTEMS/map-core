import sinon from 'sinon';
import { expect } from 'chai';
import type { Scene } from '@vcmap-cesium/engine';
import getDummyFlight from './getDummyFlightInstance.js';
import { getVcsEventSpy, setCesiumMap } from '../../helpers/cesiumHelpers.js';
import type { FlightPlayer, CesiumMap } from '../../../../index.js';
import {
  FlightInstance,
  OpenlayersMap,
  VcsApp,
  Viewpoint,
  createFlightPlayer,
} from '../../../../index.js';

function raisePostRender(cesiumMap: CesiumMap): void {
  const cesiumWidget = cesiumMap.getCesiumWidget()!;
  cesiumWidget.scene.postRender.raiseEvent(
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    cesiumWidget.scene,
    cesiumWidget.clock.currentTime,
  );
}

describe('FlightPlayer', () => {
  let sandbox: sinon.SinonSandbox;
  let FP: FlightPlayer;
  let flight: FlightInstance;
  let scene: Scene;
  let app: VcsApp;
  let cesiumMap: CesiumMap;

  before(async () => {
    app = new VcsApp();
    sandbox = sinon.createSandbox();
    cesiumMap = await setCesiumMap(app);
    scene = cesiumMap.getScene()!;
  });

  beforeEach(async () => {
    flight = getDummyFlight();
    FP = await createFlightPlayer(flight, app);
  });

  afterEach(() => {
    FP.destroy();
    flight.destroy();
    sandbox.restore();
  });

  after(() => {
    flight.destroy();
    app.destroy();
  });

  describe('play', () => {
    it('removes the map listener on stop and on destruction during playback', () => {
      const initial = cesiumMap.stateChanged.numberOfListeners;
      FP.play();
      FP.pause();
      FP.play();
      expect(cesiumMap.stateChanged.numberOfListeners).to.equal(initial + 1);
      FP.stop();
      expect(cesiumMap.stateChanged.numberOfListeners).to.equal(initial);
      FP.play();
      FP.destroy();
      expect(cesiumMap.stateChanged.numberOfListeners).to.equal(initial);
    });

    it('releases the flight controls before transferring the viewpoint to 2D', async () => {
      const map = new OpenlayersMap({ name: '2d' });
      app.maps.add(map);
      const viewpoint = new Viewpoint({
        groundPosition: [13, 52],
        distance: 200,
      });
      sandbox.stub(cesiumMap, 'getViewpoint').resolves(viewpoint);
      try {
        FP.play();
        raisePostRender(cesiumMap);
        expect(cesiumMap.movementApiCallsDisabled).to.be.true;
        await app.maps.setActiveMap(map.name);
        expect(FP.state).to.equal('stopped');
        expect(map.movementApiCallsDisabled).to.be.false;
        const center = map.getViewpointSync()?.groundPosition;
        expect(center?.[0]).to.be.closeTo(13, 1e-6);
        expect(center?.[1]).to.be.closeTo(52, 1e-6);
      } finally {
        app.maps.remove(map);
        map.destroy();
        await app.maps.setActiveMap(cesiumMap.name);
      }
    });

    it('should not play invalid flight', async () => {
      const invalidFP = await createFlightPlayer(new FlightInstance({}), app);
      invalidFP.play();
      expect(FP.state).to.equal('stopped');
    });

    it('should set the state to playing', () => {
      FP.play();
      expect(FP.state).to.equal('playing');
    });

    it('should set the clocks current system time to null', () => {
      FP.clock.currentSystemTime = Date.now();
      FP.play();
      expect(FP.clock.currentSystemTime).to.be.undefined;
    });

    it('should emit stateChanged', () => {
      const spy = getVcsEventSpy(FP.stateChanged, sandbox);
      FP.play();
      expect(spy).to.have.been.calledOnceWith('playing');
    });

    it('should not emit stateChanged if already playing', () => {
      FP.play();
      const spy = getVcsEventSpy(FP.stateChanged, sandbox);
      FP.play();
      expect(spy).to.not.have.been.called;
    });
  });

  describe('cesiumPostRender', () => {
    let clock: sinon.SinonFakeTimers;
    let pastEnd: number;

    beforeEach(() => {
      clock = sandbox.useFakeTimers(10000);
      pastEnd = FP.clock.endTime + 10;
      FP.play();
    });

    it('should emit clock changed event', () => {
      const spy = getVcsEventSpy(FP.clock.changed, sandbox);
      raisePostRender(cesiumMap);
      expect(spy).to.have.been.calledOnceWith(FP.clock);
    });

    it('should set the current system time to the seconds of day', () => {
      raisePostRender(cesiumMap);
      expect(FP.clock).to.have.property('currentSystemTime', 10);
      clock.tick(1000);
      raisePostRender(cesiumMap);
      expect(FP.clock).to.have.property('currentSystemTime', 11);
    });

    it('should add the difference of the last system time to now to the current time', () => {
      raisePostRender(cesiumMap);
      clock.tick(1000);
      raisePostRender(cesiumMap);
      expect(FP.clock).to.have.property('currentTime', 1);
    });

    it('should multiply the difference with the current multiplier', () => {
      raisePostRender(cesiumMap);
      flight.multiplier = 0.1;
      clock.tick(1000);
      raisePostRender(cesiumMap);
      expect(FP.clock).to.have.property('currentTime', flight.multiplier);
    });

    it('should disable inputs on CesiumMap', () => {
      raisePostRender(cesiumMap);
      expect(cesiumMap.movementPointerEventsDisabled).to.be.true;
      expect(cesiumMap.movementKeyEventsDisabled).to.be.true;
      expect(cesiumMap.movementApiCallsDisabled).to.be.true;
    });

    it('should set the view on the camera', () => {
      const setView = sandbox.spy(scene.camera, 'setView');
      raisePostRender(cesiumMap);
      expect(setView).to.have.been.called;
    });

    describe('currentTime > endTime', () => {
      beforeEach(() => {
        FP.play();
        raisePostRender(cesiumMap);
      });

      it('should call stop and return', () => {
        const stateChanged = getVcsEventSpy(FP.stateChanged, sandbox);
        clock.tick(pastEnd * 1000);
        raisePostRender(cesiumMap);
        expect(stateChanged).to.have.been.calledOnceWith('stopped');
      });

      it('should subtract the end time from the current time and continue if repeating', () => {
        flight.loop = true;
        clock.tick(pastEnd * 1000);
        raisePostRender(cesiumMap);
        expect(FP.clock)
          .to.have.property('currentTime')
          .and.to.be.closeTo(4, 0.001);
      });
    });

    describe('currentTime < startTime', () => {
      beforeEach(() => {
        FP.play();
        raisePostRender(cesiumMap);
        FP.clock.setCurrentTime(-1);
      });

      it('should set the start time as the current time', () => {
        raisePostRender(cesiumMap);
        expect(FP.clock).to.have.property('currentTime', FP.clock.startTime);
      });

      it('should double back, if repeat is true', () => {
        flight.loop = true;
        raisePostRender(cesiumMap);
        expect(FP.clock).to.have.property('currentTime', FP.clock.endTime - 1);
      });
    });

    describe('paused', () => {
      beforeEach(() => {
        FP.play();
        raisePostRender(cesiumMap);
        FP.pause();
      });

      it('should set the state to pauses', () => {
        expect(FP.state).to.equal('paused');
      });

      it('should not emit clock changed event', () => {
        FP.play();
        const spy = getVcsEventSpy(FP.clock.changed, sandbox);
        FP.pause();
        raisePostRender(cesiumMap);
        expect(spy).to.not.have.been.called;
      });

      it('should emit stateChanged', () => {
        FP.play();
        const spy = getVcsEventSpy(FP.stateChanged, sandbox);
        FP.pause();
        expect(spy).to.have.been.calledOnceWith('paused');
      });

      it('should not emit stateChange if already paused', () => {
        const spy = getVcsEventSpy(FP.stateChanged, sandbox);
        FP.pause();
        expect(spy).to.not.have.been.called;
      });

      it('should not update currentTime', () => {
        clock.tick(1000);
        raisePostRender(cesiumMap);
        expect(FP.clock).to.have.property('currentTime', 0);
      });

      it('should enable input on CesiumMap', () => {
        clock.tick(1000);
        raisePostRender(cesiumMap);
        expect(cesiumMap.movementPointerEventsDisabled).to.be.false;
        expect(cesiumMap.movementKeyEventsDisabled).to.be.false;
        expect(cesiumMap.movementApiCallsDisabled).to.be.false;
      });
    });
  });

  describe('manipulation the flights collection', () => {
    it('should destroy the player, when adding another flight with the same name to the app', () => {
      const spy = getVcsEventSpy(FP.destroyed, sandbox);
      app.flights.add(new FlightInstance({ name: flight.name }));
      expect(spy).to.have.been.called;
    });

    it('should keep the player, when adding the flight itself to the app', () => {
      const spy = getVcsEventSpy(FP.destroyed, sandbox);
      app.flights.add(flight);
      expect(spy).to.not.have.been.called;
    });

    it('should destroy the player when removing the flight', async () => {
      FP.destroy();
      app.flights.add(flight);
      FP = await createFlightPlayer(flight, app);
      const spy = getVcsEventSpy(FP.destroyed, sandbox);
      app.flights.remove(flight);
      expect(spy).to.have.been.called;
    });
  });

  describe('stop', () => {
    beforeEach(() => {
      FP.play();
    });

    it('should enable input on CesiumMap', () => {
      FP.stop();
      expect(cesiumMap.movementPointerEventsDisabled).to.be.false;
      expect(cesiumMap.movementKeyEventsDisabled).to.be.false;
      expect(cesiumMap.movementApiCallsDisabled).to.be.false;
    });

    it('should emit clock changed event', () => {
      const spy = getVcsEventSpy(FP.clock.changed, sandbox);
      FP.stop();
      expect(spy).to.have.been.calledOnceWith(FP.clock);
    });

    it('should change the state', () => {
      FP.stop();
      expect(FP.state).to.equal('stopped');
    });

    it('should emit state changed', () => {
      const stateChanged = getVcsEventSpy(FP.stateChanged, sandbox);
      FP.stop();
      expect(stateChanged).to.have.been.calledOnceWith('stopped');
    });

    it('should not emit state changed if already stopped', () => {
      FP.stop();
      const stateChanged = getVcsEventSpy(FP.stateChanged, sandbox);
      FP.stop();
      expect(stateChanged).to.not.have.been.called;
    });

    it('should reset the clock', () => {
      FP.clock.currentSystemTime = Date.now();
      FP.clock.setCurrentTime(10);
      FP.stop();
      expect(FP.clock).to.have.property('currentSystemTime', undefined);
      expect(FP.clock).to.have.property('currentTime', 0);
    });

    it('should emit the clock changed event', () => {
      const spy = getVcsEventSpy(FP.clock.changed, sandbox);
      FP.stop();
      expect(spy).to.have.been.calledOnceWith(FP.clock);
    });
  });

  describe('goToTime', () => {
    beforeEach(() => {
      FP.play();
    });

    it('should emit clock changed event', () => {
      const spy = getVcsEventSpy(FP.clock.changed, sandbox);
      FP.goToTime(2);
      expect(spy).to.have.been.calledOnceWith(FP.clock);
    });

    it('should set the clocks currentTime to the time', () => {
      FP.goToTime(2);
      expect(FP.clock.currentTime).to.equal(2);
    });

    it('should set the current system time to null', () => {
      FP.goToTime(2);
      expect(FP.clock.currentSystemTime).to.be.undefined;
    });

    describe('setting view', () => {
      let setView: sinon.SinonSpy;

      beforeEach(() => {
        setView = sandbox.spy(scene.camera, 'setView');
      });

      it('should set the view if not playing', () => {
        FP.stop();
        FP.goToTime(2);
        expect(setView).to.have.been.called;
      });

      it('should set the view if playing and paused', () => {
        FP.pause();
        FP.goToTime(2);
        expect(setView).to.have.been.called;
      });

      it('should not set the view if playing', () => {
        FP.goToTime(2);
        expect(setView).to.not.have.been.called;
      });
    });
  });

  describe('forward', () => {
    it('should set the time to the next closest vp', () => {
      FP.forward();
      expect(FP.clock.currentTime).to.equal(FP.clock.times[1]);
    });

    it('should set the last, if no time is found', () => {
      FP.clock.setCurrentTime(FP.clock.times[4]);
      FP.forward();
      expect(FP.clock.currentTime).to.equal(FP.clock.times[4]);
    });
  });

  describe('backward', () => {
    it('should find the previous time', () => {
      FP.clock.setCurrentTime(10);
      FP.backward();
      expect(FP.clock.currentTime).to.equal(0);
    });

    it('should set a timeout, skipping back one more index', () => {
      sandbox.useFakeTimers(10);
      FP.clock.setCurrentTime(FP.clock.times[4]);
      FP.backward();
      FP.backward();
      expect(FP.clock.currentTime).to.equal(FP.clock.times[1]);
    });

    it('should not skip back twice, if the timeout has passed', () => {
      const clock = sandbox.useFakeTimers(10);
      FP.clock.setCurrentTime(FP.clock.times[4]);
      FP.backward();
      clock.tick(800);
      FP.backward();
      expect(FP.clock.currentTime).to.equal(FP.clock.times[2]);
    });
  });
});
