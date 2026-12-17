# VcsModule

A [module](../src/vcsModule.ts) groups configuration for a [VcsApp](./vcsApp.md). It can define maps, layers, styles, viewpoints and other content. A single app can combine several modules.

## Loading and saving

```ts
import { VcsModule, moduleIdSymbol } from '@vcmap/core';

const project = new VcsModule({
  _id: 'project',
  layers: [{ type: 'VectorLayer', name: 'roads' }],
});
await app.addModule(project);
const config = app.serializeModule(project._id);
```

The app queues module additions and removals. Wait for `addModule` before using `getModuleById` or selecting a module for editing.
If you override `_parseModule`, load asynchronous resources first. Parse all collections without awaiting between them and propagate the promise from `super._parseModule` so Core can roll back a failed load.

`moduleAdded` fires after startup and `moduleRemoved` after removal. Each event carries the module.

A later module can override an earlier item with the same key in the same [collection](./collections.md).
For example, if a project overrides the base map's roads layer, `app.layers.getByKey('roads')` returns the project's layer.
Each module still saves its own definition. Shared keys follow the effective collection order.

Use `app.serializeModule(id)` for the current state, including shadows, unresolved configs and duplicates.
Core only loads and saves the content it knows. Other keys of a config, such as the `plugins` and `categories` of `@vcmap/ui`, are up to the app that handles them.
Serialization can throw. Only persist a successful result. `module.config` returns a copy of the input configuration.
Use `module.setConfigFromApp(app)` to update that snapshot explicitly.

## Dynamic module

The dynamic module receives new items without an explicit owner. The default workspace loads first and has the lowest priority.
Selecting a different editing target leaves existing items and priority unchanged.

```ts
app.setDynamicModule(project);
const roads = app.layers.getByKey('roads');
if (roads && roads[moduleIdSymbol] === app.dynamicModuleId) {
  app.layers.renameItem(roads, 'streets');
}
const edited = app.serializeModule(project._id);
app.resetDynamicModule();
await app.removeModule(project._id);
```

Reset or switch the editing target before unloading it.
Removing the dynamic module alone leaves new items assigned to the departed ID.

Removal discards that module's contributions and destroys its live items. Core recreates the previous owner from its saved config.
If restoration fails, Core keeps the config for repair and tries the next shadow. Look up the restored instance again by key.

## Volatile objects

Mark temporary items before adding them to keep them out of module saves. Choose a unique key.

```ts
import { markVolatile, VectorLayer } from '@vcmap/core';

const scratch = new VectorLayer({});
markVolatile(scratch);
app.layers.add(scratch);
```
