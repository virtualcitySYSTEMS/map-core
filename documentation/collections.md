# Collections

[Collection](../src/util/collection.ts) tracks objects by a unique key. [IndexedCollection](../src/util/indexedCollection.ts) adds positions and moves. [OverrideCollection](../src/util/overrideCollection.ts) adds module ownership to either one.

## Membership and order

```ts
import { IndexedCollection } from '@vcmap/core';

type Bookmark = { id: number; title: string };
const bookmarks = new IndexedCollection<Bookmark>('id');
const home = { id: 0, title: 'Home' };
const index = bookmarks.add(home); // 0 is a successful insertion
bookmarks.add({ ...home }); // null, the key is taken
bookmarks.getByKey(0); // home
bookmarks.remove({ ...home }); // false, a different object
bookmarks.remove(home); // true
```

The constructor and `from(iterable, key)` default to `'name'`. Choose a string or symbol property. Never change its value while the item is in the collection. Nullish or duplicate keys cause `add` to return `null`. Numeric and string keys are distinct. Pass the original value to `getByKey` and `getSerializedByKey`.

Every collection has a unique key. Use an array for primitives or repeated references. `has` and `remove` match the item itself, not another item with the same key.

- `getByKey` and indexed `get` return `undefined` on a miss. `indexOf` and `indexOfKey` return `-1`.
- Indexed `add` and `moveTo` clamp integer indices and reject fractions or non-finite indices. `moveTo`, `raise` and `lower` return the resulting index or `null` for a nonmember.
- Iteration is live. Iterate a snapshot (`[...collection]`) when removing items.
- Plain collections borrow their items. `remove` and `clear` detach them. `destroy` silently releases the container and listeners. The caller handles item disposal.

## Module ownership

`makeOverrideCollection` decorates an empty collection in place. In `OverrideCollection<T, C, S>`, `T` is the live item, `C` the concrete collection and `S` the saved config. For instance, `app.layers` retains all `LayerCollection` methods.

[App collections](./vcsApp.md#collections) participate in module saves automatically. Later modules have higher priority. Standalone collections supply `getDynamicModuleId` and manage loading and saving themselves. Without `compareModulePriority`, modules have equal priority.

| Intent                  | Operation                                                                                                                                                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Insert at a free key    | `add(item)` uses the item's module ID or assigns the dynamic module. The caller keeps a rejected item.                                                                                                                                                                                                                  |
| Override another module | `override(item)` returns the installed item or `null` on conflict. It saves the displaced owner as a **shadow** and destroys the old instance. The caller keeps a rejected item.                                                                                                                                        |
| Edit the dynamic module | `replaceConfig(current, config)` keeps the key. `renameItem(current, newKey)` requires a string source key and a nonempty string destination. Both require the exact live instance, throw on rejection and return a new instance on success. Reattach references and restore runtime state such as activation yourself. |
| Remove one item         | `remove(item)` destroys it, then tries to recreate the most recent shadow. To keep a copy, serialize the item first. A failed restore keeps the config and tries the next shadow.                                                                                                                                       |
| Unload or reset         | `removeModule(id)` destroys that module's live items and drops its stored entries. `clear()` destroys all live items and discards all shadows and kept configs without restoration.                                                                                                                                     |

For example, if module B overrides the `roads` layer from A, removing B recreates A’s layer. Look up `roads` again to get the new instance.

A replaced, renamed, overriding or restored item takes the position of the item it stands in for, in plain collections too. A layer moves if its z-index changes.

`hasKey` sees live items. `hasModuleKey` also sees that module's shadows and unresolved owners. Use `getKeyConflict(moduleId, key)` before an override and `getShadowedItems(moduleId)` to inspect shadows. A module cannot override itself.

### Loading and repair

Prepare asynchronous resources before calling `parseItems(configs, moduleId)`. Deserializers must synchronously return a detached item or `null`. Pass plain, cloneable configs with the same stable key property as the item. The caller owns an item created separately with `deserializeItem(config)`.

The first occurrence in a batch owns its key even on failure. Core saves unresolved configs and same-batch duplicates. Duplicates reserve no key and never load automatically. Parsing skips keys held from earlier calls or blocked by a later live owner. Core logs and skips nullish or uncloneable input.

Read `keptConfigs.getEntries(moduleId)`. Use the entry ID to `apply(moduleId, id, config?)` or `remove(moduleId, id)`. Apply returns `loaded`, `kept` or `conflict`. A conflict leaves the entry unchanged.

## Events and callback policy

**Never synchronously modify the same collection or its kept configs from a listener, hook, serializer, deserializer or placement callback.** Wait for the operation to return. You may read the collection and update other collections. Core relies on this policy. It does not queue or block these writes.

- Setup finishes before `added`, teardown before `removed`. On `clear`, all items are detached before the first removal event. Only an actual move emits `moved`. Listener errors are logged. Validate before mutation.
- Replacement emits `replaced` while the old item is usable, destroys it, then emits `added`. Removal emits `removed` while the item is usable, destroys it, then restores a shadow. `clear` emits `removed` for all items before destroying them.
- Rename emits `added` for the destination, emits `renamed` while both instances exist, then removes the source and restores any old-key shadow. A destination collision can also emit `replaced`. Listen to `shadowsChanged` and `keptConfigs.changed` for stored entries.
- Subclasses use `_setupItem` and `_teardownItem` for resources. Teardown must handle partial setup. If setup throws, Core tears the item down, takes the insertion back and rethrows. After a failed replacement, it sets up the old item again, so setup must be safe to repeat. Decorated collections use `_replace` for validation and `_insert` for placement, bypassing public `add` overrides.
