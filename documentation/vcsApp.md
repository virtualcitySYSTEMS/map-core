# VcsApp

A [VcsApp](../src/vcsApp.ts) manages maps and content for one application. A page can host several independent apps.
Load, edit and save content by [module](./vcsModule.md).

## Collections

The following properties are [override collections](./collections.md#module-ownership). Each exposes the live items across all loaded modules.

| App property            | Content                                            |
| ----------------------- | -------------------------------------------------- |
| `maps`                  | [Maps](./maps.md) and the current map selection    |
| `layers`                | [Layers](./layers.md) in rendering order           |
| `vectorClusterGroups`   | [Groups of vector layers](./vectorClusterGroup.md) |
| `obliqueCollections`    | Oblique imagery                                    |
| `styles`                | Named [styles](./style.md)                         |
| `viewpoints`, `flights` | Camera positions and flights                       |
| `clippingPolygons`      | [Clipping polygons](./clipping.md)                 |
| `hiddenObject`          | Objects hidden by ID, saved as `hiddenObjects`     |

`app.modules` returns an array snapshot in load order. Use `addModule` and `removeModule` to change it.

Call `app.destroy()` when the application closes. It releases the app's resources and rejects queued module operations.
Save changes before destroying the app.
