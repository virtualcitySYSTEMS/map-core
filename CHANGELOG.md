### 7.0.0

#### Breaking Changes

- Updated Cesium to 1.142
- Updated OpenLayers to 10.9.0
- Changed CI/CD from Node 20 to 24
- Updated Geotiff to 3.0.5
- Removed `PanoramaImageDecoder`
- Removed `rectangleToExtent`, use `rectangleToMercatorExtent` instead
- Removed `originalStyle` symbol and the `cacheOriginalStyle`, `resetOriginalStyle` and `updateOriginalStyle` helpers of the `featureVisibility` module. Use the new `Feature.getOriginalStyle()` to get the style set on a feature, ignoring hidden & highlighted states.
- Removed the `splitDirection` option of `RasterLayer`, `FeatureLayer`, `MapboxStyleLayer` and `OpenStreetMapLayer` and their subclasses. The split direction is runtime state: it is no longer read from the layer config or written by `toJSON`, and layers always start with `SplitDirection.NONE`. Set the `splitDirection` property at runtime instead, or configure an initial split in the swipe tool's `swipeLayerStates`.
- Changed `renderTemplate` to render invalid template content (invalid ol style expressions, unbalanced blocks, `{{else}}` before `{{elseif}}`) as text and log a warning instead of throwing. Pass the new `strict` option to throw. `compileTemplate` has the same default. Empty placeholders (`{{ }}`) are kept as text, also in strict mode.
- Changed template placeholders starting with `'` to be string literals: `{{ 'foo' }}` renders `foo` instead of looking up the property `'foo'`, and `{{#t 'my.key'}}` translates `my.key` instead of `'my.key'` (quotes included).
- Changed template placeholder parsing: placeholders and block tags end at the first closing delimiter (`}}`), so their content may contain `}` (e.g. `{{ ["concat", "}", "a"] }}`, `{{#if ["==", ["get", "a"], "}"]}}`). A placeholder containing `{{` renders the inner placeholder and keeps the outer `{{` as text. Block tags outside of a block (`{{else}}`, `{{elseif a}}`) are kept as text and log a warning, instead of being rendered as an empty string.

##### Collections

See the [collection guide](documentation/collections.md) for examples and the callback policy.

- `Collection` and `IndexedCollection` constructors and `from` accept a string or symbol property (including the empty string). Other values throw `TypeError`.
- Removed unkeyed collections: `false` is no longer a supported unique key and throws `TypeError`. `uniqueKey` is always defined, `hasKey` always returns a boolean and `indexOfKey` a number. Use an array for primitives or repeated references.
- `add` returns the insertion index captured before `added` or `null` on rejection. Index zero is a success. `remove` returns a boolean. Subclass overrides must return that result.
- `IndexedCollection.get` returns `T | undefined`. `add` and `moveTo` clamp integer indices and throw `RangeError` for fractions, `NaN` and infinities. `raise` and `lower` throw `RangeError` for `NaN`. Removed `previousIndexSymbol`. Capture `indexOf(item)` before removal.
- Iteration is live. Iterate `[...collection]` when changing membership during traversal.
- `added`, `removed` and `moved` are readonly. Core logs listener errors and continues notifying listeners. Validate before mutation. Callbacks may read the collection and modify other collections. Wait until the operation returns before modifying the same collection or its kept configs. This policy also covers setup, teardown, conversion and placement. Core does not enforce it.
- Subclasses use `_setupItem` before `added` and `_teardownItem` before `removed`. `clear` detaches and tears down all members before publishing removals in order. Teardown errors are logged.
- `ClippingPolygonObjectCollection` no longer activates `activeOnStartup` items on insertion. `VcsApp` still activates them during module startup. Activate runtime additions and replacements yourself. Already active items join active Cesium maps.

##### Override collections

- Changed `makeOverrideCollection` to take an empty collection and an options object with `getDynamicModuleId` and optional `compareModulePriority`, `serializeItem`, `deserializeItem`, `ctor` and `determineShadowIndex`. The decorated collection keeps its identity. `determineShadowIndex(incoming, displaced, index)` gets the incoming item first, when it shadows the live item, when `replaceConfig` replaces it and when a shadow is restored, and the index of the displaced item.
- Collection subclasses decorated with `makeOverrideCollection` must validate items in the protected `_replace` and compute their position in `_insert`. The override collection inserts through `_replace`, so an override of the public `add` is not called.
- Use `isOverrideCollection(value)` in place of the marker symbol and `getShadowedItems(moduleId)` in place of `shadowMap`. Replace `replace(item)` with `replaceConfig(current, config)`. `replaced`, `renamed` and their payloads are readonly. Core logs listener errors and destroys the outgoing item after `replaced`.
- `remove` and `clear` of override collections destroy the removed items after `removed`, as `removeModule` does. This includes the collections of `VcsApp`. Remove your own `destroy` calls and do not use or add a removed item again: create a new one from its config. Plain collections still leave their items to the caller.
- `remove` restores the previous owner synchronously after `removed`. Failed restoration keeps the unresolved config and tries the next shadow. `clear` drops all shadows and kept configs before publishing removals.
- App collections reject writes over a later module's live key. Selecting an editing target leaves priority unchanged. Standalone collections default to equal priority. Use `getKeyConflict` to check a proposed write. A blocked runtime import skips that key and continues the batch.
- `override` returns `null` and logs a warning if the incoming module already holds the key. Use `replaceConfig` for edits. Direct `add` respects unresolved owners.
- The first occurrence of a key in `parseItems` owns it even if unresolved. Later occurrences in the batch are kept as duplicates. Keys held from previous calls are skipped with a warning. Use `keptConfigs.apply` or remove the entry before reusing a key.
- `parseItems` passes a structured clone of each config to the deserializer, preserving top-level symbol keys. Without a deserializer, the item is a separate object, not the config itself. Pass plain data such as GeoJSON and unwrap Vue proxies first. A config which cannot be cloned is logged and skipped without keeping a copy.
- `parseItems` returns directly instead of a promise, and deserializers must synchronously return an item or `null`. A deserializer returning a promise or thenable is logged as failed and the config is kept. Core logs later rejections and destroys late results unless already members.

##### Maps

- A map which fails to initialize stays in its `MapCollection` with the new state `MapState.FAILED`, so its module is still saved with it. `removed` is no longer raised for it. Check `map.failed` and listen to `map.stateChanged` to hide its controls. Activating it again activates the fallback map. To try again, create a new instance, for example with `replaceConfig`. Core logs errors of `initializeError` listeners. See [the documentation](documentation/maps.md#maps-which-fail-to-initialize).

##### Categories

- Removed categories from Core. They move to `@vcmap/ui`. This removes `VcsApp.categories`, `Category`, `CategoryCollection`, `categoryClassRegistry`, `VcsApp.categoryClassRegistry`, `VcsApp.categoryItemClassRegistry` and their types. `VcsModuleConfig` has no `categories` anymore: Core ignores them in a module config and `VcsApp.serializeModule` does not write them.

##### Module loading and saving

- Overrides of the protected `VcsApp._parseModule` must load asynchronous resources, such as plugin code, before parsing their first collection, since collections no longer accept asynchronous deserializers. Once parsing has started, do not await until every collection is parsed. The base method parses synchronously and returns a promise that rejects on failure. Propagate that promise so `addModule` can roll back a failed parse.
- `serializeModule` includes shadows even at vacant keys, unresolved configs and duplicates. Core retains original config positions where possible and writes owners before their duplicates.

#### Features

##### Collections

- `deserializeItem(config)` creates a detached instance. `replaceConfig` and `renameItem` return a new instance and destroy the outgoing one. Callers handle references and runtime state. All three pass a structured clone to the deserializer and throw before changing the collection, if the config cannot be cloned or converted. Errors while inserting the new item are thrown too. After commit, Core logs listener and disposal errors and returns the replacement.
- `renameItem` inserts after the source at a free key or shadows an inherited destination. It raises `renamed` before removing the source. It throws a `TypeError` if the current key is not a string, and rejects an empty destination key or one held by the dynamic module. Exported `RenamedEvent`.
- `hasModuleKey(moduleId, key)` checks live, shadowed and unresolved ownership. A duplicate holds no key. Listen to `shadowsChanged` for shadow metadata. Notifications are synchronous and can repeat during parsing.
- Added `keptConfigs` to override collections. Use `getEntries(moduleId)`, `remove(moduleId, id)`, `apply(moduleId, id, config?)` and `changed`. Applying a config returns `loaded`, `conflict` or, if it still cannot be loaded, `kept`. Exported `KeptConfigs`, `KeptConfig`, `KeptConfigReason` (`unresolved` or `duplicate`) and `ApplyConfigResult`.
- Added an optional `onSkipped` callback to `serializeModule` of override collections, to leave out items which cannot be serialized instead of throwing.
- Added `VcsEvent.raiseEventSafe`, which logs errors thrown by listeners and calls the remaining listeners.

##### Other features

- Added `OGCMapLayer` to display map images of an OGC API - Maps service in 2D and 3D, see [the documentation](documentation/OGCAPIServices.md).
- Export `ImageStyleOptions` type and `getRegularShapeImageUrl`helper
- Export new `getCaughtError` helper
- Added `inputChanged` event and `eventDriven` option to `Controller`. Controllers are polled by default; event-driven controllers must raise `inputChanged` to start navigation updates.
- add `VoxelLayer` which allows 3D visualization of Voxel 3D Tiles
- Added `compileTemplate` to compile a template once and render it multiple times, see [the documentation](documentation/vcsTemplate.md).
  - The `delimiters` option allows other placeholder delimiters than `{{ }}`, e.g. single braces (`{foo}`).
  - The `strict` option throws on invalid template content, when it is rendered (templates without blocks: when compiled).
  - String literals (`{{ '{{' }}`) render text as is and can be used to escape the delimiters and block tags (`{{ '{{#if}}' }}`).
  - The `formatValue` option converts the values of placeholders to text, e.g. to render objects as JSON.
  - `renderTemplate` accepts array data (`TemplateData`), like `compileTemplate`: `{{0}}-{{1}}`.
- Added `Feature.getOriginalStyle()`, which returns the style set on a feature, ignoring hidden & highlighted states. In contrast, `Feature.getStyle()` returns the highlight style of highlighted features and an empty style of hidden features.
- Added `ObliqueMap.currentOrPendingCollection` to read the requested collection during a switch.
- `FeatureLayer.defaultStyle` can now be set. It replaces the protected `_defaultStyle`.

#### Changes

- change tsconfig to use project references

#### Bugfixes

- Fixed template `{{#each}}` blocks throwing, if the data contains values which cannot be cloned, such as functions or class instances with function properties.
- Fixed template block tags with whitespace within the delimiters, e.g. `{{ else }}`, `{{ /if }}` or `{{#each  (v)  in  list}}`, which were rendered as properties or failed as unbalanced blocks. Properties named like block tags (`else`, `/if`, …) can no longer be rendered. Malformed block tags (e.g. `{{#if}}`, `{{#each foo}}`) and `{{else if foo}}` (use `{{elseif foo}}`) are kept as text and log a warning, instead of being rendered silently as an empty property. Both branches of a block with `{{else if foo}}` are still rendered.
- Fixed template `{{else}}` and `{{elseif}}` tags of `{{#if}}` blocks within `{{#each}}` blocks being assigned to an outer `{{#if}}` block, which failed the rendering of the template.
- Fixed template `{{#each}}` blocks not iterating over plain objects with an own `toString` property.
- Fixed template `{{#each}}` blocks dropping inherited properties of the data (e.g. getters of class instances) within the block.
- Fixed the error of unbalanced template `{{#if}}` blocks naming the wrong missing tag (opening instead of closing and vice versa).
- Fixed templates throwing for values which cannot be converted to a string (e.g. `Object.create(null)` or a throwing `toString`). They are rendered as an empty string.
- Fixed `Feature.clone()` of highlighted or hidden features, which set the highlight style or an empty style on the clone, instead of the features own style.
- Fixed `VectorLayer.setStyle` and `FeatureStoreLayer.setStyle` resetting the style of highlighted or hidden features, which already have their dedicated style.

##### Modules and collections

- Fixed override collections destroying an item a second time, if a listener already destroyed it, and `override` not adding the item, if destroying the overridden item throws, which left a module only partly loaded. Errors of `destroy` are logged.
- Fixed an item which cannot be deserialized or inserted aborting the module load. `parseItems` logs the error, keeps the unresolved config and continues. Items of the wrong class are destroyed.
- Fixed a module failing to load, if a list of items contains `null`. The entry is skipped and an error is logged.
- Fixed `VcsApp.addModule` rejecting with the error of the cleanup instead of the loading error, if removing the items of a module which failed to load fails as well. The error of the cleanup is logged.
- Fixed a module continuing to load after its `VcsApp` was destroyed, which also caused an unhandled rejection. `addModule` now rejects and the items of the module are removed.
- `VcsApp.destroy()` now rejects queued module additions and removals so callers no longer wait indefinitely.
- `destroyCollection` logs individual destructor failures and continues cleanup, including layers owned by `MapCollection`. `VcsApp` disposes of a shared layer collection once and also handles separate layer collections.
- Fixed the flight player and the flight visualization being destroyed, if their own flight instance is added to the app.
- Fixed removing a flight from the `FlightCollection`, which is not a member, stopping the player of the member with the same name.
- Fixed removing a layer, which is not a member of a `LayerCollection`, disconnecting the member with the same name from its listeners, exclusivity and global hider.
- Fixed `clear` of `LayerCollection` and `MapCollection` leaving layers connected to the global hider and cluster groups, and maps connected to the target, the layer collection and as the active map.

##### Maps and layers

- Module saves and layer shadows retain a registered style name even when an override looks like the default style.
- Fixed an oblique map replacing a newer collection, if checking whether an earlier one can show the viewpoint finishes late (`maintainViewpointOnCollectionChange`).
- Flight playback stops when the Cesium map deactivates, releasing its movement restrictions in time to position the next map.
- Fixed a layer, which a `stateChanged` listener deactivates while it is loading, still being initialized and ignoring the next `activate` call.
- Fixed a map staying in the loading state with its element shown, if initializing it on `VcsMap.activate` fails.
- Fixed `MapCollection.setActiveMap` activating a destroyed map, if the map is replaced while it is initialized. The replacement is activated instead.
- Fixed `MapCollection.activatePanoramaMap` leaving no map active, if the panorama map fails to initialize. The current map stays active and `initializeError` is raised. A panorama map removed in the meantime is no longer activated.
- Fixed `MapCollection` continuing activation after the selected map changed during activation or a viewpoint move. Removing the selected map deactivates it.
- Fixed `MapCollection` losing the movement restrictions of exclusive map controls, if `setActiveMap` is called again while a map is still activating. The restrictions move to the map being activated right away, and the previous map is released right away.
- Fixed `MapCollection` passing the pointer events of removed maps to its event handler.
- Fixed an oblique map which was not activated yet loading a destroyed oblique collection, if the collection is overridden or removed before the map is activated. It loads the default collection instead.
- Fixed an oblique map showing a destroyed collection, if the collection is destroyed while the map is loading it, e.g. by overriding it or removing its module. The shown collection stays, or, if it is destroyed as well, the map falls back to the default collection.
- Fixed an oblique map showing the default collection instead of the requested one, if the shown collection is destroyed while the requested one is loading.
- Fixed layers keeping a destroyed style, if the style is replaced, overridden or restored: the `VcsApp` sets the style which takes the name on the layers using the previous one. If no style takes the name, for example after a removal, the layers fall back to their default style and lose the highlight style, instead of drawing nothing and being saved with an inline copy of the style.
- Fixed items of override collections which are not indexed moving to the end, live and in the saved module, when they are replaced, overridden or restored. This affected the maps, viewpoints, styles, oblique collections, flights, clipping polygons and vector cluster groups of the `VcsApp`. They now keep their position.
- Fixed replacing a layer by one with another `zIndex` keeping its position, which also saved the previous z index. The layer moves to the position of its new z index.
- Fixed `ObliqueMap.destroy` and `CesiumMap.destroy` throwing, if the map was used and is already destroyed.
- Fixed replaced clipping polygons remaining on the maps.
- Fixed `VectorClusterGroup.destroy` not destroying its implementations and leaving its listeners and the features of its layers behind, which a replaced cluster group leaked. Removing a layer from a cluster group while the layer's source is still loading no longer adds its features once the source is ready.
- Fixed a replaced or overridden vector cluster group keeping the global hider.
- Fixed active layers leaving objects hidden after removal, replacement, clearing or a change of global hider.

### 6.4.0

- Adds a depth cursor and depth picking for panorama images with `PANORAMA_VERSION` 2 or higher, based on `PointCloudLayer`s with the new `renderDepthPass` option. Version 1 images keep using their depth images.
- Adds `PanoramaMap.hasDepthInformation` and the `depthInformationChanged` event, to tell whether depth is available for the current panorama image.
- Fixes the panorama view being tilted for tilted panorama images. The camera now stays level and rotates around the local vertical.
- The panorama camera now keeps its pitch when switching images, instead of taking the pitch of the new image.
- Fixes `WMSLayer` and `WMTSLayer` when the layer has no valid extent, for example when no extent is configured and the default projection does not define one. `WMSLayer` with `singleImage2d` and `WMTSLayer` failed to activate, and tiled `WMSLayer`s requested tiles outside the world. The extent of the tiling scheme is now used instead.
- Fixes `WMSLayer` and `WMSFeatureProvider` serializing an invalid extent as `[null, null, null, null]`.

### 6.3.13

- Change `CsvAttributeProvider` to set empty CSV values to `null` instead of an empty string

### 6.3.12

- Allows overwriting the content-type for WFS Requests. Also changed the default content-type to text/xml
- Added horizontal panorama image flipping based on PANORAMA_FLIP meta tag.
- Fixes an issue, where the panorama highlighting would not work for images without
  depth.
- Correctly places persistent interactions _after_ the feature provider interaction, even if an interaction has been inserted _before_.

### 6.3.11

- Fixes a bug where ClippingObject could add an undefined target for unsupported layer visualizations

### 6.3.10

- Fixes `CsvAttributeProvider` serializing headers extracted from CSV data.

### 6.3.9

- Fixes WMS FeatureInfo to stay in sync when WMSLayer sublayers change at runtime.

### 6.3.8

- Pinch zoom enabled in panorama.
- More natural zoom handling in panorama.

### 6.3.7

- Fixes an issue, where the heading applied in panorama would not be the expected value.

### 6.3.6

- Adds support for I3SLayer to ClippingObject
- Fixes a bug in `CesiumTilesetCesiumImpl` which caused highlighted features to loose the highlighting when new features where highlighted

### 6.3.5

- Fixes a `MapboxStyleLayer` multi-map rendering bug by using per-map styled OpenLayers layer groups
- Fixes repeated layer implementation initialization on rapid activation

### 6.3.4

- Fixes a bug in MapboxStyleLayer serialization by avoiding persistent runtime-only MapboxFeatureProvider configs
- Fixes 2D MapboxStyleLayer picking by isolating picker layer renderers, preventing layers from disappearing on click
- Fix bug when using pattern materials in 3D, which caused the fragment shader to crash

### 6.3.3

- Introduces the `AbstracVcsImageryProvider` class, of which all custom imagery providers are now a child of.
- Introduced a new imagery provider which renders features in an openlayers map with `declutter` for better visualization of point features in 3D.
- Panorama cesium implementation is now decluttered in 3D.
- Changes the way panorama features are selected, allowing to jump into the first panorama image feature of a cluster directly.
- Fixes undefined state of picked feature when highlighting on mouse over in Panorama Map

### 6.3.2

- Fixes an issue, where vector tiles would be rendered wrong in 3D on lower levels.
- Deprecates passing a `center` to `getCanvasFromFeatures`.
- Fixes an issue, where COGs with differing tile sizes would not be rendered in 3D.

### 6.3.1

- Export MapboxStyleOptions
- Fixes a bug in PanoramaDatasetLayer, where serialization would always return default `panoramaVectorProperties` option

### 6.3.0

#### Features

- Introduces `I3SLayer` support to the VC Map, enabling integration and visualization of 3D scene layers. Extended `getFeatureFromPickObject` to handle I3S Features.
- _Beta:_ introduces `MapboxStyleLayer` support to the VC Map, enabling visualization of Mapbox Styles in all maps.
- Adds the `layerTypes` concept to the `VcsMap`. This allows to restrict layer types to be supported on certain maps.
- Adds the `preloadAncestors` option for Cesium and Panorama maps.
- Made the `mapNames` concept reactive on `Layer`. Changing the mapNames of a layer will now add or remove the layer from maps automatically.
- Added a `EnsurePositionInteraction` to the event handler. This will stop propagation on any events after
  coordinate at pixel & feature interactions, which do not have a position set.
- All 3D layers now also support `PanoramaMap`.
- `PanoramaMap` renders in HDR by default.
- The maps collection has a convenience API to pause panorama image selection & highlighting: `app.maps.pausePanoramaSelection = true;` turns off panorama image selection & highlighting for all panorama maps.
- `getInitForUrl` is properly documented and exported for use in plugins.
- `getMetersPerDegreeAtCoordinate` is now exported
- `PanoramaDatasetLayer` has a new option `panoramaVectorProperties` to override the default vector properties for panorama images.
- `WMSFeatureProvider` has a new `textHTMLEvaluator`option (string RegExp) used to test text/html FeatureInfo responses; matches are treated as empty and no features are returned
- Adds `inRenderingOrder` option to Feature Providers, and FeatureProviderInteraction can be set to respect it (new `respectOrderingOrder` option), in which case only one feature is returned.
- Attribute & feature provider changes:
  - All layers may now have a feature provider assigned.
  - Introducing the attribute provider concept. An attribute provider can augment existing features.
    Attribute providers can be configured on a layer as a feature provider and are evaluated on click (analog to the feature provider).
  - Introducing a `CompositeFeatureProvider`, which can combine multiple feature providers and attribute providers.
  - For `CesiumTilesetLayer` and `VectorTileLayer` an attribute provider can be configured to augment features on tile load.

#### Fixes

- Fixes an issue in panorama, where the sRGB color space was not correctly handled for panorama images.
- Panorama maps properly hide cesium credits container.
- Panorama image names derived from URLs are properly decoded.
- Fixes an issue with `VectorProperties` where `getVcsMeta` would not return `modelOptions`, `primitiveOptions` & `modelAutoScale`.
- Fixes an issue where declarative styles would re-use the same color object.
- Fixes an issue, where undefined min/max levels would break vector tile implementations.
- Fixes viewpoint creation for ObliqueMap, allowing to preserve view orientation when switching from Oblique to 3D map.

#### Breaking Changes

- Removed the `balloonHeightOffset` property from all `FeatureLayer`s.
- The event handler will no longer emit events with a position of `[0, 0, 0]` if no position could be determined.
  Instead, propagation is stopped on these events. Drag events will always emit start & end, but end may
  use the last known position, if now position is available at end.

### 6.2.4

- Fixes an issue where `getAttributes` of cesium3DTileFeature did not return anything if the attributes where not defined in attributes bag and version was not set on 1.1
- Fixes a bug in CesiumTilesetCesiumImpl where a hidden feature could reappear on style update of the layer, or would have its style not updated as the other features of the layer

### 6.2.3

- Updates `getFeaturesByCoordinate` in `wmsFeatureProvider` to consider the extent and to respect the `tilingSchema` in the bbox calculation
- adds `htmlPositionFeatureTitle` to `wmsFeatureProvider` which is added as to the point feature created if (responseType === 'text/html').
- Fixes an issue with COG layers, where there would be stripes in 3D.
- Added option `sourceOptions` to COGLayer to forward options to the Openlayers source: https://openlayers.org/en/latest/apidoc/module-ol_source_GeoTIFF-GeoTIFFSource.html

### 6.2.2

- Fixes an issue where the first panorama image was not shown in the correct resolution
- Fixes an issue where the panorama viewer could crash if view was directly down.

### 6.2.1

- Add PanoramaMap support to `renderScreenshot` helper function

### 6.2.0

#### Highlights

- A completely new VcsMap type `PanoramaMap` to render panoramas, see [the documentation](documentation/panorama.md) for more details.
- Adds a `COGLayer` for TMS aligned cogs (with an aligned google maps compatible tiling scheme).
- Add `createFlightMovie` function, allowing to start the recording of a flight in order to create a movie.

#### Changes

- Updated eslint to eslint 9 & vcs eslint config 4.
- Uses `madge` to detect circular dependencies in the code base.
- Adds a new API to the map collection to activate a panorama map with a given image.
- Adds an API to create a `Viewpoint` from a panorama image.
- The `EventHandler` `exclusiveAdded` event now gets passed the interaction.
- Add new options to WMSFeatureInfo: `featureInfoFormat` to override the responseType to format mapping and `wfsGMLFormat` to override the default GML2 format of WFS

#### Fixes

- Fixes an issue where custom shading would not properly work for I3S datasets.

### 6.1.11

- Fixes a bug, where updating the style of a vector layer would not update the style of the primitives in the layer.

### 6.1.10

- Add support for GML3.2 to `WMSFeatureInfoResponseType`
- Add missing properties in the `toJSON` function of the VectorTileLayer: `highlight` and `debug`

### 6.1.9

- Fixes an issue with WMS FeatureInfo and MapServer

### 6.1.8

- Fixes a bug, where clearing the feature on a geometry editing session would not properly reset the picking.
- Adds a `isExcludedFromPickPosition` API to the `FeatureAtPixelInteraction` to check, if a feature is excluded from the pick position.

### 6.1.7

- Fixes a bug, where the feature provider interaction would provide features, even if there was already a feature on the event.

### 6.1.6

- Changes the tileProvider `getFeatureAtCoordinate` function to take the real geometry into account and not just the extent.
  - Polygons/Multipolygons will only be returned if the coordinate is within the geometry.
  - Points and Lines will be returned if the coordinate is within a buffer of 10 pixels.

### 6.1.5

- Fixes an issue in the vectorClusterGroup, where the toJSON function would not handle the vectorProperties corrrectly
- Changed the default `distance` of the vectorClusterGroup to 100

### 6.1.4

- Fixes issue on serialization of `VectorClusterStyleItem`, where default templateContext was returned
- Fixes local zIndex handling within `LayerCollection` on `moveTo` index

### 6.1.3

- Fixes an issue where activating the globe transparency would lead to false
  position values, should features be excluded from the pick.

### 6.1.2

- Fix issue on remove of `VectorClusterGroup`s, where forceRedraw interfered `VectorClusterGroupCesiumImpl` initialization

### 6.1.1

- Add prototype function `setDirty` to Cesiums `ClippintPolygonCollection`, which allows to enforce an update of all ClippingPolygons

### 6.1.0

#### Highlights

- Adds `VectorClusterGroup` concept to the `VcsApp`. For more details see [the documentation](documentation/vectorClusterGroup.md).
- Introduces `FlatGeobuf` support to the VC Map: A `FlatGeobufTileProvider` to load FlatGeobuf files in `VectorTile` layers and
  for smaller files a `FlatGeobufLayer` to load all features at once.
- Adds a rotation api that provides `startRotation` which returns a stop function. It rotates around a given or current viewpoint.
- Adds new `ClippingPolygonObject` and a `ClippingPolygonObjectCollection` to the `VcsApp`, which allows configured clipping regions. For more details see [the documentation](documentation/clipping.md).
- Add `Navigation` API to allow navigating through maps using keyboard or other controller.
- Adds a `renderScreenshot` function to the core that returns a canvas.
- Adds new string templating capabilities (moved here from @vcmap/ui). `renderTemplate` can handle string templates with `{{}}` placeholders and ol style expressions. see [the documentation](documentation/vcsTemplate.md).

#### Changes

- Adds a new `sourceVectorContextSync` to synchronize a vector source with a cesium `VectorContext`.
- `VectorContext` now implements the `hasFeature` interface, returning a boolean if the feature is currently managed by the context.
- Adds the `SourceObliqueSync` to sync a vector source with an oblique source.
- In mapCollection the `requestExclusiveMapControls` has been extended by an ID to identify the current map control holder. There is additionally an event `exclusiveMapControlsChanged` which is emitted when the exclusiveMapControls are changed.
- The `FeatureProviderInteraction` will now return a cluster feature, if more than one feature is provided at the position. Adds new symbol `isProvidedClusterFeature`, which is added to cluster features by FeatureProviders
- Adds a `resetExclusiveMapControls` in the mapCollection to reset the exclusiveMapControls.
- Adds new events `visualizationAdded` and `visualizationRemoved` to `VcsMap`, which allows tracking of layer implementations being added or removed.
- Update Dependencies
  - openlayers to 10.4.0
  - proj4 to 2.15.0
  - uuid 11.1.0
- Fixes a bug, where `allowPicking` would have no effect on `CesiumTilesetLayer`.
- Adds an API to the `FeatureAtPixelInteraction` to allow for features to be excluded from pickPosition.
- Adds the `outlineColor` option to `CesiumTilesetLayer` to allow for customizing the outline color of the tileset.

### 6.0.7

- Fix error on initializing an `Extent` without providing options
- Fix handling of projection prefixes

### 6.0.6

- OverrideCollection now catches destroy failures of items on `removeModule`.

### 6.0.5

- `CreateFeatureSession` & `EditGeometrySession` both expose a `snapTo` API with which you can control the current interractions snaps.
- Correctly use 3D distance for absolute features in cesium when determining the snap tolerance distance.
- Added the `cartesian3DDistanceSquared` helper.
- Fix VectorTileLayer serialization by adding `renderer`

### 6.0.3

- dont use structured clone on properties.

### 6.0.2

- revert part of 6.0.1 `VcsModule.name` property is not nullable anymore
- fix bug where `editFeaturesSession` returns reference to internal feature array

### 6.0.1

- Allow unsetting `VcsModule` properties by null

### 6.0.0

#### Breaking Changes

- Updated Openlayers to 10.2.1
- Updated Cesium to 1.121
- Removed the `defaultPointcloudStyle` from the API, just use `defaultDeclarativeStyle`
- Changed the FeatureLayer defaultStyle to a be an emtpy `DeclarativeStyleItem`
- `OverrideCollection` is now generic to the serialization type.
- `Category` is now generic to the serialization type.
- InteractionEvents position & pixelOrPosition may return 2D coordinates (if emitted from a 2D map). This may be breaking, if you rely on a Z coordinate.
- Feature converter refactoring. Most of these are _breaking_ if you rely on any feature converter APIs directly, make sure to follow up on the docs:
  - New VectorHeightInfo types. VectorHeightInfo now only exposes properties required
    for the specified height reference. Changed the way `create*Primitive` helpers work and renamed to `create*PrimitiveItem`. These are
    now more specific and return `ConvertedItem` instead of just the primitive.
  - Removed multiple no longer needed feature converter helpers: `getHeightAboveGround`, `getMinHeightOrGroundLevel` & `addPrimitivesToContext`
  - CesiumVectorContext changes.
    - The context is no longer passed to the feature converter.
    - The CesiumVectorContext has a new, clearer interface and now exposes async `addFeature` & `removeFeature`.
    - There is no more feature cache, since the new async API made this obsolete.
    - VectorContextHelpers `removeArrayFromCollection`, `removeFeatureFromMap` & `addPrimitiveToContext` have been removed.
  - VectorProperties changes:
    - VectorProperties has been extended to handle new cesium altitude modes. The new
      modes are: `relativeToTerrain`, `relativeTo3DTiles`, `clampToTerrain` & `clampTo3DTiles`.
    - `heightAboveGround` may now be `undefined` to handle new `relativeTo*` altitude modes.
    - Introduced a `renderAs(feature: Feature): 'geometry' | 'model' | 'primitive'` API for
      point features.
  - Changed the VectorGeometryFactory types drastically. You now also have access to
    the geometry factory APIs: `getArcGeometryFactory`, `getCircleGeometryFactory`, `getArcGeometryFactory`
    `getLineStringGeometryFactory` & `getPolygonGeometryFactory` respectively. All `*ToCesium` functions
    have been completely removed. If you relied on this API, just use convert directly.
  - Since points do not expose a geometry factory, a new `getPointPrimitives` API has been
    introduced, replacing what `pointToCesium` used to do.
  - Changed the way `convert` works. The new async API does not rely on sideeffects on VectorContext,
    but instead resolves to an array of `ConvertedItem`s.
  - Introduced `setupClampedPrimitive`, an API to clamp a primitive to the scene based on a
    height reference (used internally to create `relativeTo*` primitives).
  - Changed the way coordinates are transformed to be used with a specific height info.
    `getCartesian3AndWGS84FromCoordinates` has been removed, two new helpers have been introduced instead:
    `mercatorToWgs84TransformerForHeightInfo` & `mercatorToCartesianTransformerForHeightInfo` and
    specifically for points: `getWgs84CoordinatesForPoint`.
  - Fixed a bug, where relative geometries where rendered absolute.
- Changes to the editor:
  - removed helpers: `ensureFeatureAbsolute` & `clampFeature`.
  - vertices may have 2D coordinate layouts.
  - added a helper to handle mixed 2D & 3D vertices: `getCoordinatesAndLayoutFromVertices`.
  - it is now possible to rotate & scale points rendered as models or primitives using handlers.
  - snapping to orthogonal or parallels of the current geometry being edited is now possible.
  - snapping is now also possible to features within vector layers. by default, the editing layer is snapped to.
  - renamed previously unused symbol `vertexIndex` to `vertexIndexSymbol`. the symbol is now correctly set on vertices.
  - Editors will always pick the position of the scene, instead of shooting through objects.
  - Adds an `isVertex` helper for editor interactions.
  - New `SegmentLengthInteraction` added to the editor. Displays segment length of polygons, line strings, circles & bboxes.
- To better illustrate its use, `getFlatCoordinatesForGeometry` was renamed to `getFlatCoordinateReferences`.
- `VectorPropeties.getModelOptions` no longer returns an empty object, but undefined, if model options is not defined anywhere.
- Vector layer will maintain drawing order in 3D.
- Removed `excludedPickPositionEvents` from `FeatureAtPixelInteraction`.
- deprecates `placeGeometryOnTerrain` and `drapeGeometryOnTerrain`
- Renames `placeGeometryOnGround` to `drapeGeometryOnSurface`

#### Changes

- Added `contextOptions` to `CesiumMap` to allow configure the CesiumWidget WebGL Context, see:
- Added getter to `CesiumMap` for the `defaultShadowMap`
- Added `minRenderingLevel` and `maxRenderingLevel` to all `Rasterlayer` and `OpenstreetMapLayer`, this can be used to constrain the levels at which the data should be rendered
- Added `imageryLayerOptions` to `RasterLayer` and `OpenstreetMapLayer` to forward Cesium ImageryLayer Option to the cesium Instance
- Add new `changed` event to FlightPlayerClock
- Adds isDestroyed() to `VcsCameraPrimitive`
- layer now support referencing of `highlightStyle` from styles collection as it already has been supported for `style`
- Adds a new function to the `window`: `createModuleFromConfig` will create a `VcsModule` from a `VcsModuleConfig`, to be used in iframes.
- Adds new helpers to change geometry layouts from XY to XYZ.
- Adds a `createAbsoluteFeature` helper to resolve features of the current session to an absolute state.
- Added new option `msaa` to DisplayQuality
- Adds two new helpers: `spherical2Distance` & `ecef3DDistance` to calculate actual distance on sphere or in 3D space.¨
- Introduces a new `getAttributes` API on Cesium3DTileFeature, Cesium3DTilePointFeature, Entity & ol.Feature to get attributes.
  This works for 1.0 and 1.1 Cesium3DTile data sets. On ol.Feature it is an alias for getProperties _without_ the geometry.
- New `primitive` rendering of vector tile features.
- Add the `StaticFeatureTileProvider` tile provider, which serves runtime openlayers features as a tile provider.
- Adds `placeGeometryOnSurface`

#### Bugfixes

- Fixed featureAtPixelInteraction to correctly handle translucentDepthPicking
- Fixes an issue where override collections would hand out shadow objects directly when serializing. These are now properly cloned.
- Fixes class registry double `Ctor` type bug.
- Terrain layer implementation remove their visualization on destruction.

### 5.3.3

- adds new `fallbackToCurrentMap` option to `VcsMap`. if a map cannot show the current
  viewpoint, it will fail to the currently active map instead of a fallback map.
- adds a new `maintainViewpointOnCollectionChange` flag to `ObliqueMap`. when
  changing a collection, if the current viewpoint cannot be shown, the new collection
  will not be set and the `failedToSetCollection` event will be called with the
  failing collection.

### 5.3.2

- fixed a Bug where legacy Oblique Datasets could not be read
- fixed a Bug where `WFSLayer.toJSON` did not serialize the `version`

### 5.3.1

- added an IconCache for DeclarativeStyle icons to fix flickering icons in 2D
- added `declutter` option to VectorTileLayer, which is forwarded to the openlayers Implementation

### 5.3.0

- added an API to vcsApp to control the display quality for 3D map
- Adds `movementDisabledChanged` event to `vcsMap` that emits when `disableMovement` is called.

### 5.2.1

- Fixes a bug, when adding invalid modules to the app
- Fixes a bug, where not awaiting set oblique collection lead to unexpected state

### 5.2.0

- Adds parameter to `createEditGeometrySession` for disabling removal and insertion of vertices.
- Adds exclusiveMapControls API to `mapCollection`. Deprecates `movementDisabled` getter and setter and replaces it with more specific getters for keyEvents, pointerEvents and API calls.
- Use new exclusiveMapControls in flightPlayer to disable movement during flight playing
- Changes `createClippingFeature` to make sure feature is also centered when vertical. Adds additional parameter to rotate feature.
- Added a new `chainEnded` property to an `InteractionEvent` ThisEvent will be triggered after the current InteractionChain is finished.
- if an EditFeatureSession is active, a right click on the selected feature is now allowed.
- `EditFeaturesSession` now will set `createSync` on the currently edited Features for faster Visual Feedback.
- Fixed a bug where Clippingplanes would throw errors if the map was unloaded and loaded again.

### 5.1.6

- Fixes a bug where WMS featureinfo could only handle GeoJSON.
- Fixed a bug where vcsModule was loosing config entries on setConfigFromApp.

### 5.1.5

- Fixes an issue in oblique, where geometries could have the wrong symbol flag after an update.

### 5.1.4

- Fixes an issue, where all IDs would be returned from `VectorLayer.addFeatures`, even
  if the features with said ID where not added.
- Fixes an issue, where the WMSLayer.toJSON function did not add the option `singleImage2d`
- FeatureStore now has FeatureStoreFeatureVisibility which takes care of change tracking & highlighting.

### 5.1.3

- Introduces `ModelFill`, an extension of `Fill`. When set on a `Style`, the color
  will also be applied to models which are added via the `olcs_modelUrl` property.
- `getStyleOrDefaultStyle` no longer mutates default style when passing in a vector default style.
- Fixes a bug where the point geometry editor was updating the wrong geometry in the oblique map.

### 5.1.2

- Fixes a bug where anchors from flight GeoJSON files were not added correctly.
- Fixed a bug in `clippingObject`, that made it necessary to call `handleMapChanged()` before `setlayerCollection()`

### 5.1.1

- Fixes a bug in VcsApp where modules with the same id could be loaded more than once.
- changed the featureVisibility.highlight function to also allow Stylefunctions.
- changed the type of the parameter `highlightStyle` in `startSelectFeaturesSession` from Style to HightlightStyle.
- Fixed a bug in selectFeatureSession where on change to oblique a not existing selection was cleared.
- Changed the behaviour of `VcsEvent.raiseEvent`, will now check if the listener is still in the collection.

### 5.1.0

- added `setShadowMap()` and `shadowMapChanged` event on CesiumMap.
- added `hiddenObjects` to `VcsModuleConfig` and to `VcsApp` to globally hide objects from a config.
- introduces `Flight`, a way to define a camera path and then play an animation.
- update check library to v2.
- `Viewpoint` now has `getDefaultOptions` and is only valid, if the positions are
  within the WGS84 bounds.
- Fixes multiple bugs on flights:
  - FlightInstanceOptions now extend VcsObjectOptions
  - Fixes bug where FlightPlayer stopped with disabled input
  - Fixes bug where removing an anchor crashed flightInstance
  - Fixes a bug where first anchor was not visualized on creation
  - Adds new class `FlightCollection`, which has an API to set and access active flight Player
  - Adds an API to access active flight Player `getActiveFlightPlayer(app)`
- added headers option to the following. The configured headers will be send if requests are done.
  - Layers
  - ObliqueCollections for datasets and terrain
  - FeatureProvider
  - Map/CameraLimiter terrain requests
- requests from openlayers and @vcmap/core will now take Cesium.TrustedServers into account and will send:
  - `credentials` `include` if its an xhr request and
  - `crossorigin` `use-credentials` if its an img request
- requests to Icons will now set crossOrigin anonymous or use-credentials depending on the url.
- Deprecated `hasSameOrigin` helper function, use `isSameOrigin`
- Possibility to load WMS as single image.
- Fixes vectorProperties.ts `getValuesForfeatures()` if feature array is empty
- Introduces a `replace` API for `OverrideCollection` to replace items in place without having to remove and re-add the item.
- Fixed a bug where the featureConverter did not take the groundlevel into account for linestrings
- Fixed a bug where the featureConverter did not calculate the correct outlineGeometry for Polygons
- Changed CesiumTilesetLayer url behaviour. The url will only be postfixed with tileset.json if the original Url could not be loaded.
  - This makes it possible to load datasets from a rest endpoint like http://domain.com/api/
- Fixed a Bug where the featureConverter did not take the height into account for point Features rendered as Primitives on AltitudeMode RELATIVE_TO_GROUND
- Changed behaviour of failing layers, they will not be removed from the layers collection on module load
- Custom shader API on `CesiumTilesetLayer` to provide custom shaders for specific layers.
- Fixed a Bug where a feature was still rendered in obliquemap, when the feature was added and directly removed again.
- Fixes a bug, where zIndex was not inlcuded in toJSON of layers.
- Options passed to Layers are no longer mutated.
- Polygon and MultiPolygon geometries serialized using geojson helpers are no longer mutated.
- Adds altitude mode awareness to the editor sessions. You can now set the altitude mode of the geometries being created. The
  editor will also react to changes on the feature or the layer.

### 5.0.4

- fixes bug in vectorObliqueImpl, where same features were added twice to obliqueSource. Caused issues in editor.

### 5.0.3

- Fixes a type bug. Augmentation to openlayers & cesium are now properly exported.

### 5.0.2

- Fixed a Bug in VectorTiles, where a hidden Feature by the layer Style could still be clicked with the FeatureInfo tool.
- Fixed a Bug in the ImageStyleHelper where the Anchor was not correctly returned.

### 5.0.1

- updates @vcsuite/eslint-config
- updates prettier to v3.0
- fixes Bug in cesiumMap.toJson function
- fixes Bug where the OverrideCollection did not create a clone from an item on serialization

### 5.0.0

- Changed CI/CD from Node 16 to 18
- Updated Node-canvas to 2.11.2 (for Node 18/20 prebuild binaries)
- Changed Editor MouseoverInteraction to not change document.body cursor (only changes the map target container cursor)
- Fixed Bug in the featureConverter

### 5.0.0-39

- removed deprecated maximumMemoryUsage from CesiumTilesetLayer (use `tilesetOptions` and https://cesium.com/learn/cesiumjs/ref-doc/Cesium3DTileset.html#cacheBytes instead)
- added `lightIntensity` on CesiumMap to defaultOptions and added getter/setter
- fixed Bug in VectorProperties `getValuesFromFeatures`, `modelOptions` and `primitiveOptions` are now evaluated

### 5.0.0-38

- Cursor when using the `createFeatureSession` is now a pen.
- Point with the `primitiveOption` set can now be rendered `clampToGround`
- The altitude mode of the editing feature is respected in `editGeometrySesssion`.
- Changing a features altitude mode while editing its geometry will also update the sessions layer.
- Updated Openlayers to 7.5.2
- Updated Cesium to 1.109
- Added a new Options to Cesium Model and Cesium Tileset `useSRGBVertexColors`, `useSRGBColorFactors`.
  - These Options can be used to change the cesium default Color Handling of datasets.
  - (Per GLTF Spec Cesium expects color values in linear space)
- Changed the Cesium custom VCS Shader to now handle Gltf Color values in linear color space.
- Changed the Cesium custom VCS Shader to not do tonemapping anymore.
- Changed the default Cesium Scene Light intensity from 2.0 to 3.0 (can be changed with CesiumMap `lightIntensity`)
- Changed FeatureConverter to work `async` (Cesium changed the Model.fromGltf function to Model.fromGltfAsync)
- Fixed a highlighting bug in cesium.

### 5.0.0-37

- Added a `datasourceId` option to `Layer`
- Added `VcsAppOptions` including optional keys `_id`, `name`, `description` and `properties`
- Added `startingObliqueCollectionName` to `VcsModule`
- Fixed Bug in WFSLayer, can handle XML now.
- Added `version` option to WFSLayer
- Added new function `getValuesForFeatures` and `setValuesForFeatures` to vectorProperties
- Updated Openlayers to version 7.5.1

### 5.0.0-36

- Updated Cesium library to include custom VCS Shader rendering.
  - The original Shading can be reinstated by activating the flag `useOriginalCesiumShader` on the CesiumMap
- Updated API Documentation
  - Ordering By main type
  - added permanent API docs link at https://lib.virtualcitymap.de/core/5.0/docs/
- Added StyleHelpers
  - `getFillFromOptions` and `getFillOptions`
  - `getStrokeFromOptions` and `getStrokeOptions`
  - `getImageStyleFromOptions` and `getImageStyleOptions`
  - `getStyleFromOptions` and `getStyleOptions`
- Removed all APIs which were marked deprecated
  - removed Geojson Feature vcsStyle or FeatureCollection vcsStyle. Use vcsMeta instead.
  - removed symbol showProvidedFeature (this is not needed anymore)
  - removed VectorLayer.alreadyTransformedToMercator Symbol use `import { alreadyTransformedToMercator } from @vcmap/core`
  - removed VectorLayer.alreadyTransformedToImage Symbol use `import { alreadyTransformedToMercator } from @vcmap/core`
  - removed Layer.vcsLayerNameSymbol Symbol use `import { vcsLayerName } from @vcmap/core`
  - removed VectorLayer.obliqueGeometry Symbol use `import { obliqueGeometry } from @vcmap/core`
  - removed VectorLayer.doNotTransform Symbol use `import { doNotTransform } from @vcmap/core`
  - removed VectorLayer.originalFeatureSymbol Symbol use `import { originalFeatureSymbol } from @vcmap/core`
  - removed Evaluation of vectorProperties storeyHeight use vectorProperties `extrudedHeight` and `storeysAboveGround` and `storeyHeightsAboveGround`
  - removed Evaluation of olcs_storeyHeight and olcs_storeyNumbers from Features, use `olcs_extrudedHeight` and `olcs_storeysAboveGround` and `olcs_storeyHeightsAboveGround`

### 5.0.0-35

- Updated Openlayers dependency to 7.4
- Updated Cesium to 1.106
- Updated proj4 to 2.9.0
- Updated UUID to 9.0.0

### 5.0.0-34

- fixed Bug in vectorTileImageryProvider (missing `_ready`)
- removed usage of readyPromise in `CesiumMap.getHeightFromTerrain`
- moved to TS.

### 5.0.0-31

- uses prettier and new eslint config v3.
- features created by the editor are flagged as mercator.
- scaling an ol image style with an array does not break feature converter.
- Updated Openlayers to 7.3
- Updated Cesium to v1.105

### 5.0.0-rc.28

- Introduced `moveTo` API for IndexedCollections
- Breaking Change: renamed `Context` to `VcsModule`
  - renamed all linked methods or properties, e.g. `addModule` or `removeModule`
  - adding new properties to VcsModule class and renaming `id` to `_id`
  - Adding an API to VcsModule to update (`setConfigFromApp`) and serialize (`toJSON`) it
  - Adding an API to vcsApp `serializeModule`, which returns the serialized config of a VcsModule
- new highlight & hidden style handling on ol.Feature. Overwrites `getStyleFunction` prototype on ol.Feature.
- layer properties in vcsMeta
- changes the position of added exclusiveInteractions to the eventHandler. If no index is provided they are always pushed to the end of the array and therefore are executed last.
- introduces `selectFeaturesSession`. Therefore removes selection capablities from `editFeaturesSession` and `editGeometrySession`.
- splits mouse over handling so there is one for feature selection, one for feature editing and one for geometry editing editing.

### 5.0.0-rc.27

- Removed AppedBackedCategory, use Category
- added `getSerializedByKey` method to overrideCollection
- added offset option to ArcStyle to offset the arrow from the starting and endpoint
- Updated Openlayers to 7.2
- Removed unused Underscore.template dependency

### 5.0.0-rc.26

- Update to Cesium 101 (now uses only the @cesium/engine)
- updated documentation

### 5.0.0-rc.25

- Updated Splitscreen and splitDirection handling
- small TS fixes

### 5.0.0-rc.24

- Editor: Adds a `EditFeaturesSession` to transform features.
- Feature converter can now draw primitives at point locations using `olcs_primitiveOptions`.
- Adds `ArrowStyle` & `ArcStyle`. Special OL Styles to style LineStrings with.
- Updates `splitDirection` API on layer and mapCollection and removes ClippingPlanes for splitting

### 5.0.0-rc.23

- Adds a `postRender` event on `VcsMap` and `MapCollection` for convenience.

### 5.0.0-rc.22

- Updated Cesium to version 1.97
- Editor: Adds a `EditGeometrySession` to edit simple geometries.
- Renamed ViewPoint to Viewpoint

### 5.0.0-rc.21

- Updated Openlayers to version 7.0.0

### 5.0.0-rc.20

- changed OverrideCollection `replaced` event to { new:T, old:T }
- added an API to vcsApp to control the dynamic VcsModule `setDynamicContext`, `resetDynamicContext` and `dynamicContextIdChanged`
- added an API to vcsApp to access the added context `app.modules`
- removed DateTime Helpers
- added vcsApp.locale
- added vcsApp.localeChanged
- removed Global Module scoped locale/localeChanged Event
- refactored layer/layerCollection/tileprovider to passThrough the locale
- all persistent interactions have `PointerKeyType.ALL` as their default pointer key type.
- feature at pixel interaction no longer defaults to attaching unknown objects from cesium datasources as features.
- `WMTWSLayer` `style` configuration was renamed to `wmtsStyle` to no get confused with `FeatureLayer.style`.
- labels converter by the feature converter respect text `scale`.
- adds a `markVolatile` function to ensure objects are never serialized into a context.
- exports a `maxZIndex` constant to use for always rendering layers on top.
- `AbstractInteraction` interface is extended by a `modifierChanged` which will be called,
  if the keyboard modifiers are changed.
- Adds `Editor` capabilities.
  - Adds a `CreateFeatureSession` editor session to create new features.
