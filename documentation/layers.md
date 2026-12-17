# Layers

A layer is the representation of a geographic dataset within a map environment.
Layers can contain vector or raster data. The [@vcmap/core](../README.md) offers a variety of layer classes to visualize different types of data.

All layers of a map are managed in a [LayerCollection](../src/util/layerCollection.ts), which takes care of rendering order and layer exclusivity.
The app's [maps](./maps.md) share `app.layers`, an [indexed override collection](./collections.md). Layer names must be unique among live layers. By default, insertion follows `zIndex`. An explicit position or move can change the local rendering order saved with the module.

## Layer types

The abstract base [layer](../src/layer/layer.ts) class is derived from the [VcsObject](../src/vcsObject.ts) class.
It defines standard properties of layers, like `extent`, `state`, `mapNames`, its source (`url`) and attributions (`copyright`).

Further child classes for both vector and raster data are available.
Since the [@vcmap/core](../README.md) is a framework supporting a 2D, 3D and oblique view, it has a concept called LayerImplementations.
A [LayerImplementation](../src/layer/layerImplementation.ts) represents an implementation for a [Layer](../src/layer/layer.ts) for a specific [Map](../src/map/vcsMap.ts).
Whenever a map is active an implementation of all supported layers will be generated for this map type.
The implementation takes care of initializing and viewing the datasource on the specific map.
Some layers only relevant for one specific map, e.g. [TerrainLayer](../src/layer/terrainLayer.ts) for 3D, only provide an implementation for this map, in that case [CesiumMap](../src/map/cesiumMap.ts).

For details on supported OGC API services and configuring an [OGC API - Maps layer](../src/layer/ogcMapLayer.ts), see [OGC API services](./OGCAPIServices.md).

The following diagram gives an overview over all available layer types and their corresponding implementations:
![VcsLayerDiagram](VcsLayer.png)

## SplitLayer

The SplitLayer interface is implemented by split-able layers, namely (and their childs):

- CesiumTilesetLayer
- VectorLayer
- RasterLayer
- OpenStreetMapLayer
- I3SLayer

The interface is defined as:

```js
/**
 * @typedef {import("@vcmap/core").Layer} SplitLayer
 * @property {import("@vcmap-cesium/engine").SplitDirection} splitDirection
 * @property {VcsEvent<import("@vcmap-cesium/engine").SplitDirection>} splitDirectionChanged
 */
```

## Configuration

When instancing a [Layer](../src/layer/layer.ts) options can be provided. The options vary depending on the layer type.
The base options of a layer are defined as:

```js
/**
 * @typedef {VcsObjectOptions} LayerOptions
 * @property {string|undefined} name - the name of the layer, used to retrieve the layer from the framework. if not specified, a uuid is generated
 * @property {boolean} [activeOnStartup=false] -  if true VcsApp starts activation during module startup
 * @property {boolean} [allowPicking=true] - whether to allow picking on this layer
 * @property {number|undefined} zIndex - zIndex of this layer
 * @property {ExtentOptions|undefined} extent - metadata on the data extent of the layer.
 * @property {Array<string|symbol>|undefined} [exclusiveGroups=[]] -
 * @property {Array<string>|undefined} mapNames - the map names on which this layer is shown, all if empty
 * @property {string|Object|undefined} url - for most layers, a resource url will be needed
 * @property {Array<string>|undefined} hiddenObjectIds - an array of building ids which should be hidden if this layer is active
 * @property {CopyrightOptions|undefined} copyright
 */
```

For specific layer options please refer to the API docs or class definition.
