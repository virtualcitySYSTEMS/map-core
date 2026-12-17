# Maps

VC Map is built upon open, proven, and reliable GIS and web technologies.
It uses [OpenLayers](https://github.com/openlayers/openlayers) for the 2D visualization and oblique view.
[Cesium](https://github.com/cesiumGS/cesium/) is used for the visualization of 3D geo-data.
Users can easily switch between the 2D, oblique and 3D views and dynamically add map layers to the scene that are accessible in all views.

All maps of an application are managed in a [MapCollection](../src/util/mapCollection.ts), which is a readonly property of the [VcsApp](../src/vcsApp.ts) instance.

## Map types

The abstract base [map](../src/map/vcsMap.ts) class is derived from the [VcsObject](../src/vcsObject.ts) class.
It defines the `target`, a HTMLElement where the map's canvas is rendered in, its state, `splitPosition` and `layerCollection`.

For all visualization technologies used, subclasses are derived.
For [OpenLayers](https://github.com/openlayers/openlayers) based visualization of 2D and oblique a [baseOLMap](../src/map/baseOLMap.ts) exists, which is further specialized in a [openlayersMap](../src/map/openlayersMap.ts) and an [obliqueMap](../src/map/obliqueMap.ts).
For [Cesium](https://github.com/cesiumGS/cesium/) based 3D visualization the [cesiumMap](../src/map/cesiumMap.ts) provides a wrapper around the Cesium Scene class.

## MapCollection

The [MapCollection](../src/util/mapCollection.ts) connects each map to the shared layer collection, target and pointer event handler before publishing `added`. Changing `splitPosition` updates the maps in the collection.

```js
await vcsApp.maps.setActiveMap('city-3d'); // use the configured map name
const activeMap = vcsApp.maps.activeMap;
```

`activeMap` can be `null` before first activation or after the selected map leaves. Removing the active map deactivates it. When editing a map with [`replaceConfig`](./collections.md#module-ownership), explicitly select the replacement if needed.

Use `vcsApp.maps.mapActivated` to observe activation and `vcsApp.maps.postRender` for render events from the active map.

### Maps which fail to initialize

A map can fail to initialize, for example a `CesiumMap` in a browser without WebGL. `setActiveMap` then raises `initializeError` and activates a fallback map: the `fallbackMap` of the failed map, otherwise an `OpenlayersMap` or the first other map. With `fallbackToCurrentMap` and without a `fallbackMap`, the current map stays active. `setActiveMap` rejects if there is no map to fall back to. `activatePanoramaMap` also raises `initializeError`, but keeps the current map instead of activating a fallback map.

The map stays in the collection, so saving its module does not lose it. Its state is `MapState.FAILED` and `map.failed` is `true`. This state is final: activating the map again activates the fallback map. To try again, create a new instance, for example with `replaceConfig`. Hide or disable controls of failed maps: check `map.failed` initially and listen to `map.stateChanged`.

## Map Target

The map target is an HTML element in which to render the maps.
You can easily define a `div` element and set it as map target.

Here is a very basic example defining an application container with a map div inside:

```html
<!doctype html>
<html class="vcs-ui" lang="en">
  <body>
    <div id="mySampleApp" class="myApplication">
      <span>Application</span>
      <div class="myMapContainer">
        <div id="myMapUUID"><span>Map</span></div>
      </div>
    </div>
    <style>
      .myApplication {
        position: relative;
        display: flex;
        width: 1200px;
        height: 800px;
        background-color: #ff0000;
      }
      .myMapContainer {
        position: absolute;
        top: 20px;
        left: 15px;
        right: 15px;
        bottom: 15px;
        background-color: #0000ff;
      }
      .mapElement {
        position: absolute;
        top: 0;
        bottom: 0;
        left: 0;
        right: 0;
        overflow: hidden; /* Fix for iFrame content */
      }

      .cesium-widget,
      .cesium-widget canvas {
        width: 100%;
        height: 100%;
        touch-action: none;
      }
    </style>
    <script type="module" src="./start.js"></script>
    <!-- start script, see @vcmap/ui for an example -->
  </body>
</html>
```

To set the map div above as target of your map collection call:

```js
vcsApp.maps.setTarget('myMapUUID');
```

> Notes to make this example working:
>
> - You'll need a container with an absolute position
> - You'll need to define `mapElement` css class like above
> - You'll need to manually set canvas size on `cesium-widget canvas` like above
> - You'll need a start script initializing vcs app

### Exclusive Map Control

Use `requestExclusiveMapControls` to restrict keyboard input, pointer input or programmatic movement such as `gotoViewpoint`. The restrictions affect the active map, including calls made by the owner.

```js
const release = vcsApp.maps.requestExclusiveMapControls(
  { pointerEvents: true, keyEvents: true, apiCalls: false },
  stopPlayback,
  'playback',
);
```

A new request replaces the previous owner and invokes its cleanup callback. Call `release()` when finished.
Use `resetExclusiveMapControls()` to force a reset. Passing three false flags still establishes an owner.
Listen to `exclusiveMapControlsChanged` for changes to the owner and restrictions.
