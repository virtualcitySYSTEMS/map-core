import {
  Cartesian2,
  Cartesian3,
  Cartesian4,
  Math as CesiumMath,
  Matrix4,
  type PerspectiveFrustum,
  ScreenSpaceEventType,
  type ScreenSpaceEventHandler,
  Transforms,
} from '@vcmap-cesium/engine';
import { windowPositionToImageSpherical } from './fieldOfView.js';
import type PanoramaMap from '../map/panoramaMap.js';
import MapState from '../map/mapState.js';
import type { PanoramaImage } from './panoramaImage.js';
import {
  PointerEventType,
  PointerKeyType,
} from '../interaction/interactionType.js';

/**
 * maximum pitch allowed for the camera in radians
 */
export const MAX_PITCH = CesiumMath.toRadians(85);

/**
 * minimum pitch allowed for the camera in radians
 */
export const MIN_PITCH = -MAX_PITCH;

/**
 * maximum field of view allowed for the camera in radians
 */
export const MAX_FOV = CesiumMath.toRadians(120);

/**
 * minimum field of view allowed for the camera in radians
 */
export const MIN_FOV = CesiumMath.toRadians(10);

/**
 * decay factor for the inertia delay
 */
const INERTIA_DECAY = 0.8;

/**
 * number of frames to decay the inertia
 */
const DECAY_FRAMES = 60;

/**
 * The panorama camera controller allows to control the camera of a panorama map
 * by dragging the mouse and zooming in and out with the mouse wheel.
 */
export type PanoramaCameraController = {
  /**
   * Whether the controller is enabled. If false, the camera will not respond to user input.
   */
  enabled: boolean;
  /**
   * Zooms in, until MIN_FOV of 10 degrees is reached
   * @param [step=0.1] - optional step in radians
   */
  zoomIn: (step?: number) => void;
  /**
   * Zooms out, until MAX_FOV of 120 degrees is reached
   * @param [step=0.1] - optional step in radians
   */
  zoomOut: (step?: number) => void;
  destroy: () => void;
};

/**
 * this is typed wrong in cesium
 */
type TwoPointMotionEventCallback = (event: {
  distance: { startPosition: Cartesian2; endPosition: Cartesian2 };
}) => void;

function createPinchHandler(
  screenSpaceEventHandler: ScreenSpaceEventHandler,
  zoom: (e: number, step?: number, center?: Cartesian2) => void,
): void {
  const center = new Cartesian2();
  screenSpaceEventHandler.setInputAction(
    ((event): void => {
      Cartesian2.lerp(event.position1, event.position2, 0.5, center);
    }) satisfies ScreenSpaceEventHandler.TwoPointEventCallback,
    ScreenSpaceEventType.PINCH_START,
  );

  screenSpaceEventHandler.setInputAction(
    // @ts-expect-error wrongly typed in cesium
    ((event): void => {
      const startingDistance = event.distance.startPosition.y;
      const currentDistance = event.distance.endPosition.y;

      const delta = Math.abs(currentDistance - startingDistance);
      if (delta < 1) {
        return;
      }

      if (currentDistance > startingDistance) {
        zoom(1, undefined, center);
      } else if (currentDistance < startingDistance) {
        zoom(-1, undefined, center);
      }
    }) satisfies TwoPointMotionEventCallback,
    ScreenSpaceEventType.PINCH_MOVE,
  );
}

export function createPanoramaCameraController(
  map: PanoramaMap,
): PanoramaCameraController {
  const widget = map.getCesiumWidget();
  let enabled = true;
  const { camera } = widget;
  const frustum = camera.frustum as PerspectiveFrustum;

  const pointerInput: {
    startPosition: Cartesian2;
    position: Cartesian2;
    leftDown: boolean;
  } = {
    startPosition: new Cartesian2(),
    position: new Cartesian2(),
    leftDown: false,
  };

  const pointerListener = map.pointerInteractionEvent.addEventListener(
    (event) => {
      if (event.pointer === PointerKeyType.LEFT) {
        if (event.pointerEvent === PointerEventType.DOWN) {
          pointerInput.leftDown = true;
          // set the spherical position of the pointer on the sphere here.
          pointerInput.position = event.windowPosition.clone(
            pointerInput.position,
          );
          pointerInput.startPosition = event.windowPosition.clone(
            pointerInput.startPosition,
          );
        } else {
          pointerInput.leftDown = false;
        }
      } else if (event.pointerEvent === PointerEventType.MOVE) {
        pointerInput.position = event.windowPosition.clone(
          pointerInput.position,
        );
      }
    },
  );

  let yInertia = 0;
  let xInertia = 0;
  let decay = 0;

  function ensurePitch(): void {
    if (camera.pitch > MAX_PITCH) {
      camera.look(camera.right, camera.pitch - MAX_PITCH);
    } else if (camera.pitch < MIN_PITCH) {
      camera.look(camera.right, camera.pitch - MIN_PITCH);
    }
  }

  const localUp = new Cartesian3();
  const invLocalFrame = new Matrix4();
  const scratchLocalFrame = new Matrix4();
  const scratchUp = new Cartesian4();
  function setLocalFrame(image?: PanoramaImage): void {
    if (image) {
      Transforms.eastNorthUpToFixedFrame(
        image.position,
        undefined,
        scratchLocalFrame,
      );
      Matrix4.inverseTransformation(scratchLocalFrame, invLocalFrame);
      Matrix4.getColumn(scratchLocalFrame, 2, scratchUp);
      Cartesian3.fromCartesian4(scratchUp, localUp);
    }
  }

  let currentImage = map.currentPanoramaImage;
  setLocalFrame(currentImage);
  const imageListener = map.currentImageChanged.addEventListener((image) => {
    currentImage = image;
    setLocalFrame(image);
  });
  // stop any running inertia and drag, if the map is deactivated. Otherwise, they would continue on re-activation.
  const stateListener = map.stateChanged.addEventListener((state) => {
    if (state === MapState.INACTIVE) {
      decay = DECAY_FRAMES;
      pointerInput.leftDown = false;
    }
  });

  /**
   * Applies pointer drag & inertia to the camera. Runs in the scene's preUpdate, so camera changes
   * are rendered in the same frame and the canvas size is read before any DOM changes of the frame
   * (a separate requestAnimationFrame loop runs after the UI has updated the DOM and forces a reflow).
   */
  const update = (): void => {
    if (
      currentImage &&
      enabled &&
      !widget.scene.screenSpaceCameraController.enableInputs &&
      !map.movementPointerEventsDisabled
    ) {
      if (pointerInput.leftDown) {
        const { position, startPosition } = pointerInput;
        const startImagePosition = windowPositionToImageSpherical(
          startPosition,
          camera,
          invLocalFrame,
        );
        const newImagePosition = windowPositionToImageSpherical(
          position,
          camera,
          invLocalFrame,
        );

        if (startImagePosition && newImagePosition) {
          let diffX = startImagePosition[0] - newImagePosition[0];
          if (diffX > CesiumMath.PI) {
            diffX -= CesiumMath.TWO_PI;
          } else if (diffX < -CesiumMath.PI) {
            diffX += CesiumMath.TWO_PI;
          }
          const diffY = startImagePosition[1] - newImagePosition[1];
          widget.camera.look(localUp, diffX);
          widget.camera.look(camera.right, diffY);

          yInertia = diffY;
          xInertia = diffX;
          decay = 0;
          ensurePitch();
          pointerInput.startPosition = position.clone(startPosition);
        }
      } else if (decay < DECAY_FRAMES) {
        decay += 1;
        xInertia *= INERTIA_DECAY;
        widget.camera.look(localUp, xInertia);
        yInertia *= INERTIA_DECAY;
        widget.camera.look(camera.right, yInertia);

        ensurePitch();
      }
    }
  };
  const preUpdateListener = widget.scene.preUpdate.addEventListener(update);

  function panoZoom(event: number, step = 0.1, center?: Cartesian2): void {
    let startImagePosition: [number, number] | undefined;
    if (center && currentImage) {
      startImagePosition = windowPositionToImageSpherical(
        center,
        camera,
        invLocalFrame,
      );
    }

    let reRender = false;

    if (!frustum.fov) {
      frustum.fov = map.defaultFov;
    }
    if (event > 0 && frustum.fov > MIN_FOV) {
      frustum.fov -= step;
      if (frustum.fov < MIN_FOV) {
        frustum.fov = MIN_FOV;
      }
      reRender = true;
    } else if (event < 0 && frustum.fov < MAX_FOV) {
      frustum.fov += step;
      if (frustum.fov > MAX_FOV) {
        frustum.fov = MAX_FOV;
      }
      reRender = true;
    }

    if (reRender) {
      let newImagePosition: [number, number] | undefined;
      if (startImagePosition && currentImage) {
        newImagePosition = windowPositionToImageSpherical(
          center!,
          camera,
          invLocalFrame,
        );
        if (newImagePosition) {
          let diffX = startImagePosition[0] - newImagePosition[0];
          if (diffX > CesiumMath.PI) {
            diffX -= CesiumMath.TWO_PI;
          } else if (diffX < -CesiumMath.PI) {
            diffX += CesiumMath.TWO_PI;
          }
          const diffY = startImagePosition[1] - newImagePosition[1];
          camera.look(localUp, diffX);
          camera.look(camera.right, diffY);
        }
      }
      map.panoramaView.render();
    }
  }
  createPinchHandler(map.screenSpaceEventHandler!, panoZoom);

  map.screenSpaceEventHandler!.setInputAction((event: number): void => {
    if (!map.movementPointerEventsDisabled) {
      panoZoom(event, undefined, pointerInput.position);
    }
  }, ScreenSpaceEventType.WHEEL);

  return {
    get enabled(): boolean {
      return enabled;
    },
    set enabled(value: boolean) {
      enabled = value;
    },
    zoomIn(step = 0.1): void {
      if (!map.movementApiCallsDisabled) {
        panoZoom(1, step);
      }
    },
    zoomOut(step = 0.1): void {
      if (!map.movementApiCallsDisabled) {
        panoZoom(-1, step);
      }
    },
    destroy(): void {
      preUpdateListener();
      stateListener();
      imageListener();
      pointerListener();
      map.screenSpaceEventHandler?.removeInputAction(
        ScreenSpaceEventType.WHEEL,
      );
      map.screenSpaceEventHandler?.removeInputAction(
        ScreenSpaceEventType.PINCH_START,
      );
      map.screenSpaceEventHandler?.removeInputAction(
        ScreenSpaceEventType.PINCH_MOVE,
      );
    },
  };
}
