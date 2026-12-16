import { expect } from 'chai';
import sinon from 'sinon';
import type { PerspectiveFrustum } from '@vcmap-cesium/engine';
import {
  Math as CesiumMath,
  Cartesian2,
  Cartesian3,
  Cartesian4,
  HeadingPitchRoll,
  Matrix4,
  Transforms,
} from '@vcmap-cesium/engine';
import {
  getPanoramaImage,
  getPanoramaMap,
} from '../helpers/panoramaHelpers.js';
import type { PanoramaImage } from '../../../src/panorama/panoramaImage.js';
import type { PanoramaCameraController } from '../../../src/panorama/panoramaCameraController.js';
import {
  MIN_FOV,
  MAX_FOV,
  MAX_PITCH,
  MIN_PITCH,
} from '../../../src/panorama/panoramaCameraController.js';
import type PanoramaMap from '../../../src/map/panoramaMap.js';
import {
  ModificationKeyType,
  PointerEventType,
  PointerKeyType,
} from '../../../src/interaction/interactionType.js';
import MapState from '../../../src/map/mapState.js';

/**
 * Stubs the orientation of a panorama image and its matrices, the same way createPanoramaImage builds them.
 */
function stubImageOrientation(
  sandbox: sinon.SinonSandbox,
  image: PanoramaImage,
  orientation: HeadingPitchRoll,
): void {
  const modelMatrix = Transforms.headingPitchRollToFixedFrame(
    image.position,
    new HeadingPitchRoll(
      orientation.heading + Math.PI / 2,
      -orientation.pitch,
      -orientation.roll,
    ),
  );
  const invModelMatrix = Matrix4.inverseTransformation(
    modelMatrix,
    new Matrix4(),
  );
  const up = Cartesian3.fromCartesian4(
    Matrix4.getColumn(modelMatrix, 2, new Cartesian4()),
    new Cartesian3(),
  );
  sandbox.stub(image, 'orientation').get(() => orientation);
  sandbox.stub(image, 'modelMatrix').get(() => modelMatrix);
  sandbox.stub(image, 'invModelMatrix').get(() => invModelMatrix);
  sandbox.stub(image, 'up').get(() => up);
}

describe('panoramaCameraController', () => {
  let map: PanoramaMap;
  let destroyImage: () => void;
  let controller: PanoramaCameraController;
  let sandbox: sinon.SinonSandbox;
  /**
   * renders a frame: the controller is updated in the scenes preUpdate
   */
  const tick = (): void => {
    const { scene } = map.getCesiumWidget();
    scene.preUpdate.raiseEvent(scene);
  };

  beforeEach(async () => {
    map = getPanoramaMap();
    sandbox = sinon.createSandbox();
    controller = map.panoramaCameraController;
    const { panoramaImage, destroy } = await getPanoramaImage({
      fileName: 'badOrientation.tif', // forces heading and pitch to be set to 0
    });
    map.setCurrentImage(panoramaImage);
    map.getCesiumWidget().camera.setView({
      destination: panoramaImage.position,
      orientation: panoramaImage.orientation,
    });
    destroyImage = destroy;
    const { canvas } = map.getCesiumWidget().scene;
    sandbox.stub(canvas, 'clientWidth').get(() => 100);
    sandbox.stub(canvas, 'clientHeight').get(() => 50);
  });

  afterEach(() => {
    map.destroy();
    destroyImage();
    sandbox.restore();
  });

  describe('zoomIn', () => {
    it('should decrease the frustum FOV when zooming in', () => {
      const frustum = map.getCesiumWidget().camera
        .frustum as PerspectiveFrustum;
      const initialFov = frustum.fov ?? 1;
      controller.zoomIn();
      expect(frustum.fov).to.lessThan(initialFov);
    });

    it('should respect the minimum FOV limit', () => {
      const frustum = map.getCesiumWidget().camera
        .frustum as PerspectiveFrustum;

      controller.zoomIn(CesiumMath.TWO_PI);
      expect(frustum.fov).to.be.at.least(MIN_FOV);
    });

    it('should use the provided step value', () => {
      const frustum = map.getCesiumWidget().camera
        .frustum as PerspectiveFrustum;
      const initialFov = frustum.fov ?? Number.NEGATIVE_INFINITY;
      const step = 0.2;

      controller.zoomIn(step);

      expect(frustum.fov).to.equal(initialFov - step);
    });

    it('should call render, after zooming in', () => {
      const spy = sandbox.spy(map.panoramaView, 'render');
      controller.zoomIn();
      expect(spy).to.have.been.calledOnce;
    });
  });

  describe('zoomOut', () => {
    it('should increase the frustum FOV when zooming out', () => {
      const frustum = map.getCesiumWidget().camera
        .frustum as PerspectiveFrustum;
      const initialFov = frustum.fov ?? Number.NEGATIVE_INFINITY;

      controller.zoomOut();

      expect(frustum.fov).to.be.greaterThan(initialFov);
    });

    it('should respect the maximum FOV limit', () => {
      const frustum = map.getCesiumWidget().camera
        .frustum as PerspectiveFrustum;
      controller.zoomOut(CesiumMath.TWO_PI);
      expect(frustum.fov).to.be.at.most(MAX_FOV);
    });

    it('should use the provided step value', () => {
      const frustum = map.getCesiumWidget().camera
        .frustum as PerspectiveFrustum;
      const initialFov = frustum.fov ?? Number.NEGATIVE_INFINITY;
      const step = 0.2;

      controller.zoomOut(step);

      expect(frustum.fov).to.equal(initialFov + step);
    });

    it('should call render, after zooming out', () => {
      const spy = sandbox.spy(map.panoramaView, 'render');
      controller.zoomOut();
      expect(spy).to.have.been.calledOnce;
    });
  });

  describe('pointer events', () => {
    it('should ensure pitch does not exceed maximum bounds', () => {
      const { camera } = map.getCesiumWidget();

      camera.setView({
        orientation: {
          pitch: MAX_PITCH - 0.1, // Just below the maximum
        },
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(50, 12),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        pointerEvent: PointerEventType.DOWN,
      });
      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(50, 0),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.ALL,
        pointerEvent: PointerEventType.MOVE,
      });
      tick();
      tick();

      expect(camera.pitch).to.be.closeTo(MAX_PITCH, CesiumMath.EPSILON8);
    });

    it('should ensure pitch does not go below minimum bounds', () => {
      const { camera } = map.getCesiumWidget();

      camera.setView({
        orientation: {
          pitch: MIN_PITCH + 0.1, // Just above the minimum
        },
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(50, 30),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.DOWN,
      });
      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(50, 22),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.ALL,
        multipleTouch: false,
        pointerEvent: PointerEventType.MOVE,
      });
      tick();
      tick();

      expect(camera.pitch).to.be.closeTo(MIN_PITCH, CesiumMath.EPSILON8);
    });

    it('should handle traversing the 0 meridian', () => {
      const { camera } = map.getCesiumWidget();
      camera.setView({
        orientation: {
          heading: 0,
        },
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(0, 25),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.DOWN,
      });
      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(100, 50),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.ALL,
        multipleTouch: false,
        pointerEvent: PointerEventType.MOVE,
      });

      tick();
      tick();

      expect(camera.heading).to.be.closeTo(
        CesiumMath.PI + 3 * CesiumMath.PI_OVER_FOUR,
        CesiumMath.EPSILON6,
      );
    });

    it('should move the camera the same way on a level and a tilted image', () => {
      const { camera } = map.getCesiumWidget();
      // drags diagonally, releases & lets the inertia run out
      const drag = (): HeadingPitchRoll => {
        camera.setView({ orientation: { heading: 0, pitch: 0, roll: 0 } });
        map.pointerInteractionEvent.raiseEvent({
          map,
          windowPosition: new Cartesian2(10, 20),
          key: ModificationKeyType.NONE,
          pointer: PointerKeyType.LEFT,
          multipleTouch: false,
          pointerEvent: PointerEventType.DOWN,
        });
        map.pointerInteractionEvent.raiseEvent({
          map,
          windowPosition: new Cartesian2(80, 35),
          key: ModificationKeyType.NONE,
          pointer: PointerKeyType.ALL,
          multipleTouch: false,
          pointerEvent: PointerEventType.MOVE,
        });
        tick();
        tick();
        map.pointerInteractionEvent.raiseEvent({
          map,
          windowPosition: new Cartesian2(80, 35),
          key: ModificationKeyType.NONE,
          pointer: PointerKeyType.LEFT,
          multipleTouch: false,
          pointerEvent: PointerEventType.UP,
        });
        for (let i = 0; i < 61; i++) {
          tick();
        }
        return new HeadingPitchRoll(camera.heading, camera.pitch, camera.roll);
      };

      const level = drag();
      stubImageOrientation(
        sandbox,
        map.currentPanoramaImage!,
        HeadingPitchRoll.fromDegrees(30, 20, 10),
      );
      const tilted = drag();

      expect(level.heading).to.not.be.closeTo(0, CesiumMath.EPSILON3);
      expect(level.pitch).to.not.be.closeTo(0, CesiumMath.EPSILON3);
      expect(tilted.heading).to.be.closeTo(level.heading, CesiumMath.EPSILON10);
      expect(tilted.pitch).to.be.closeTo(level.pitch, CesiumMath.EPSILON10);
      expect(CesiumMath.negativePiToPi(tilted.roll)).to.be.closeTo(
        0,
        CesiumMath.EPSILON8,
      );
    });

    it('should emulate inertia when dragging', () => {
      const { camera } = map.getCesiumWidget();
      camera.setView({
        orientation: {
          heading: 0,
        },
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(0, 25),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.DOWN,
      });
      tick();

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(100, 50),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.ALL,
        multipleTouch: false,
        pointerEvent: PointerEventType.MOVE,
      });
      tick();

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(0, 25),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.UP,
      });
      tick();
      tick();
      tick();
      tick();
      tick();

      expect(camera.heading).to.be.lessThan(
        CesiumMath.PI + 3 * CesiumMath.PI_OVER_FOUR - 0.1,
      );
    });
  });

  describe('frame updates', () => {
    /**
     * drags from left to right and releases, leaving inertia to run out
     */
    function dragAndRelease(): void {
      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(0, 25),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.DOWN,
      });
      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(100, 50),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.ALL,
        multipleTouch: false,
        pointerEvent: PointerEventType.MOVE,
      });
      tick();
      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(100, 50),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.UP,
      });
    }

    it('should no longer move the camera, once the controller is destroyed', () => {
      const { camera } = map.getCesiumWidget();
      camera.setView({ orientation: { heading: CesiumMath.PI } });
      controller.destroy();
      dragAndRelease();
      tick();
      expect(camera.heading).to.equal(CesiumMath.PI);
    });

    it('should stop the inertia, if the map is deactivated', () => {
      const { camera } = map.getCesiumWidget();
      camera.setView({ orientation: { heading: 0 } });
      dragAndRelease();
      tick();
      map.stateChanged.raiseEvent(MapState.INACTIVE);
      const { heading } = camera;
      tick();
      tick();
      expect(camera.heading).to.be.closeTo(heading, CesiumMath.EPSILON10);
    });
  });

  describe('disabling the camera controller', () => {
    it('should not be active, when API movements are disabled on the map', () => {
      map.disableMovement({
        pointerEvents: true,
        apiCalls: false,
        keyEvents: false,
      });
      const { camera } = map.getCesiumWidget();
      camera.setView({
        orientation: {
          heading: CesiumMath.PI,
        },
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(0, 25),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.DOWN,
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(100, 50),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.ALL,
        multipleTouch: false,
        pointerEvent: PointerEventType.MOVE,
      });

      tick();
      tick();
      tick();
      tick();
      tick();
      expect(camera.heading).to.equal(CesiumMath.PI);
    });

    it('should not zoom in when API movements are disabled on the map', () => {
      const frustum = map.getCesiumWidget().camera
        .frustum as PerspectiveFrustum;
      const initialFov = frustum.fov;
      map.disableMovement({
        pointerEvents: false,
        apiCalls: true,
        keyEvents: false,
      });
      controller.zoomIn();
      expect(frustum.fov).to.equal(initialFov);
    });

    it('should not pan when the cesium default input is active', () => {
      const { camera, scene } = map.getCesiumWidget();
      scene.screenSpaceCameraController.enableInputs = true;
      camera.setView({
        orientation: {
          heading: CesiumMath.PI,
        },
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(0, 25),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.LEFT,
        multipleTouch: false,
        pointerEvent: PointerEventType.DOWN,
      });

      map.pointerInteractionEvent.raiseEvent({
        map,
        windowPosition: new Cartesian2(100, 50),
        key: ModificationKeyType.NONE,
        pointer: PointerKeyType.ALL,
        multipleTouch: false,
        pointerEvent: PointerEventType.MOVE,
      });

      tick();
      tick();
      tick();
      tick();
      tick();
      expect(camera.heading).to.equal(CesiumMath.PI);
    });
  });
});
