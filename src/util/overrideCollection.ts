import { check } from '@vcsuite/check';
import { getLogger as getLoggerByName, type Logger } from '@vcsuite/logger';
import Collection, { sameValueZero } from './collection.js';
import VcsEvent from '../vcsEvent.js';
import { moduleIdSymbol } from '../moduleIdSymbol.js';
import KeptConfigStore, {
  type KeptConfigs,
  type KeptConfigReason,
  copyConfig,
  type ApplyConfigResult,
} from './keptConfigs.js';
import ShadowStore from './shadowStore.js';

function keyLabel(key: unknown): string {
  return String(key);
}

function getLogger(): Logger {
  return getLoggerByName('OverrideCollection');
}

/**
 * Whether a value is a promise or another thenable. A deserializer must not return one: see makeOverrideCollection.
 */
function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    value != null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

export interface ReplacedEvent<T> {
  readonly new: T;
  readonly old: T;
}

export interface RenamedEvent<T> {
  readonly new: T;
  /** the renamed source item, still in the collection and not destroyed yet */
  readonly old: T;
  readonly newKey: string;
  readonly oldKey: string;
}

export type OverrideCollectionItem = {
  toJSON?: () => object & { [moduleIdSymbol]?: string };
  destroy?: () => void;
  [moduleIdSymbol]?: string;
} & object;

export type ShadowedItem<K> = Readonly<{
  key: K;
  moduleId: string;
  overriddenBy: readonly string[];
}>;

export type KeyConflict =
  | { reason: 'duplicate'; moduleId: string }
  | { reason: 'higherPriority'; moduleId: string };

export type OverrideCollectionInterface<T, S> = {
  /** Raised after setup, before destroying the old item and notifying added listeners. */
  readonly replaced: VcsEvent<ReplacedEvent<T>>;
  /** Raised while both identities are present. */
  readonly renamed: VcsEvent<RenamedEvent<T>>;
  readonly shadowsChanged: VcsEvent<void>;
  getShadowedItems(moduleId: string): readonly ShadowedItem<unknown>[];
  /** An undefined result permits an intentional override. Plain add still requires a vacant key. */
  getKeyConflict(
    moduleId: string,
    key: unknown,
    exceptKeptId?: string,
  ): KeyConflict | undefined;
  /**
   * Replaces an item owned by the active dynamic module with one deserialized from a copy of config.
   * The source must still be in the collection and owned by the active dynamic module once deserialization completes.
   * The config must keep the unique key: `renameItem` changes it. The source item is destroyed once it is removed:
   * after `replaced` is raised and before `added` is raised. Nothing else is carried over: what references the
   * source or its runtime state (for example whether a layer is active) is up to the caller. Pass plain data: see
   * `deserializeItem` for what the copy covers.
   *
   * The replacement takes the position of the source, unless `determineShadowIndex` places it
   * elsewhere: a layer of the `VcsApp` moves, if the config changes its z index.
   *
   * Throws if the source, config, or replacement is invalid: then nothing changed, and the source is not destroyed.
   * Once the source is removed, the replacement is put in place and returned: an error of `destroy` or of an event
   * listener is logged instead of thrown.
   */
  replaceConfig: (currentItem: T, config: S) => T;
  /**
   * Changes the unique key of an item owned by the active dynamic module: replaces it with an item deserialized from
   * its serialized config, in which the unique key is set to `newKey`. The replacement is added right after the
   * source, or via `override` at the position of an inherited item at the new key, which it shadows. The source is
   * removed afterwards, restoring any shadow at the old key. The current key must be a string. The new key must be
   * a nonempty string that the active dynamic module does not already hold (see `hasModuleKey`).
   *
   * Events: `added` (the replacement), `renamed`, `removed` (the source), then `added` of a restored shadow. A listener
   * that follows the item moves its reference on `renamed`, so the `removed` of the source no longer matches it. The
   * source item is destroyed after `removed` is raised and before a shadow is restored at the old key. As with
   * `replaceConfig`, references and runtime state are up to the caller.
   *
   * Throws if the source, the key, or the replacement is invalid: then nothing changed, and the source is not
   * destroyed. Once the replacement is in the collection, the rename completes and the replacement is returned: an
   * error of `destroy` or of an event listener is logged instead of thrown.
   */
  renameItem: (currentItem: T, newKey: string) => T;
  /**
   * Deserializes an item from a copy of config, as `parseItems` and `replaceConfig` do, without adding it to the
   * collection, for example for a new item that is added later. The caller owns the item: add it, for example with
   * `override`, or destroy it. Throws if the config cannot be deserialized.
   *
   * The copy lets the caller keep what it passed: changing the config afterwards does not change the item. A config is
   * plain data, as a module config is: anything `structuredClone` can copy. The copy is a structured clone, keeping the
   * top-level symbol keys of the config. A config holding a function, an OpenLayers object such as an ol `Feature` (pass
   * GeoJSON instead) or a reactive proxy of Vue (unwrap it with `toRaw`) cannot be cloned and throws a
   * `DataCloneError`. A class instance without functions arrives as a plain object, without its class.
   */
  deserializeItem: (config: S) => T;
  /**
   * Installs a caller-owned item, shadowing a live owner of lower or equal priority.
   * Returns null on conflict or rejected insertion. The caller retains a rejected item.
   * Use replaceConfig for an existing item of the active module.
   */
  override: (item: T) => T | null;
  /**
   * Deserializes copies of the configs and adds the items for the module via `override`. Configs are plain data: see
   * `deserializeItem` for the copy; a config, which cannot be cloned, is neither loaded nor kept, and an error is logged.
   * The same applies to null and undefined entries.
   * Known keys held by a higher-priority live owner are skipped with a warning.
   * If conversion reveals a conflicting key, preserve the original config for repair.
   *
   * The first occurrence owns its key even if unresolved. Later occurrences in the same batch
   * are duplicates. Both kinds of failure are preserved in keptConfigs. A key held from an
   * earlier call is skipped with a warning. Use keptConfigs.apply to edit an existing entry.
   */
  parseItems: (
    items: (S & { type?: string })[] | undefined,
    moduleId: string,
  ) => void;
  /** Serialize the live item using the same key comparison as getByKey. */
  getSerializedByKey: (key: unknown) => S | undefined;
  removeModule: (moduleId: string) => void;
  /**
   * Serialize kept configs at their original indices where possible after edits.
   * Owners always precede their duplicates.
   *
   * Throws if an item cannot be serialized. Pass onSkipped to leave out such an item instead. The result is then
   * independent of the items, so it can be kept after they are destroyed.
   */
  serializeModule: (
    moduleId: string,
    onSkipped?: (item: T, error: unknown) => void,
  ) => S[];
  /**
   * Whether a module holds the key: with a loaded item, with a shadow (an item of the module, which another module
   * overrides), or with a config, which is not loaded. `serializeModule` writes each of them, so no other config of the
   * module may take the key. A `duplicate` does not hold its key: the config before it does, and once that one is
   * removed, the duplicate can be loaded explicitly with keptConfigs.apply.
   */
  hasModuleKey: (moduleId: string, key: unknown) => boolean;
  readonly keptConfigs: KeptConfigs<S>;
  readonly uniqueKey: keyof T;
};

type DefaultSerializedItem<T extends OverrideCollectionItem> =
  T['toJSON'] extends () => object ? ReturnType<T['toJSON']> : T;

export type OverrideCollection<
  T extends OverrideCollectionItem,
  C extends Collection<T> = Collection<T>,
  S extends object = DefaultSerializedItem<T>,
> = C & OverrideCollectionInterface<T, S>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ItemConstructor<T> = new (...args: any[]) => T;

/**
 * The position of an item, which takes the key of another item: when it shadows the live item, when it replaces the live
 * item from a config, or when a shadow is restored after the live item left. Gets the incoming item, the item it takes
 * the key from and that item's index. The displaced item is still in the collection, except if a shadow is restored.
 * Returns null or undefined for the default position of the collection.
 */
type DetermineShadowIndex<T> = (
  incoming: T,
  displaced: T,
  index?: number,
) => number | null | undefined;

/**
 * Callbacks may read this collection and modify other collections. They must not
 * synchronously modify this collection, including its kept configs.
 */
export type OverrideCollectionOptions<T, S> = {
  getDynamicModuleId: () => string;
  /** Negative if the incoming module precedes the live owner. Defaults to equal priority. */
  compareModulePriority?: (incoming: string, live: string) => number;
  serializeItem?: (item: T) => S;
  /** Synchronous. A rejected or asynchronous result counts as a conversion failure. */
  deserializeItem?: (config: S) => T | null;
  ctor?: ItemConstructor<T>;
  determineShadowIndex?: DetermineShadowIndex<T>;
};

const shadowsByCollection = new WeakMap<object, ShadowStore<object>>();

/** Internal query for listeners that need to distinguish removal from pending shadow restoration. */
export function hasShadow(collection: object, key: unknown): boolean {
  return shadowsByCollection.get(collection)?.has(key) ?? false;
}

export function isOverrideCollection(
  value: unknown,
): value is OverrideCollection<OverrideCollectionItem> {
  return (
    typeof value === 'object' &&
    value !== null &&
    shadowsByCollection.has(value)
  );
}

/**
 * Decorate an empty collection in place. Put subclass validation in _replace and
 * placement in _insert. The decorator replaces public add, remove and clear methods.
 * The collection owns its items: remove and clear destroy them after raising removed,
 * remove before it restores a shadow.
 * Same-collection writes from synchronous listeners or callbacks are unsupported.
 * Wait until the operation returns. A rename or restoration can emit several events
 * before it finishes. Reads and writes to other collections are allowed.
 */
function makeOverrideCollection<
  T extends OverrideCollectionItem,
  C extends Collection<T> = Collection<T>,
  S extends object = DefaultSerializedItem<T>,
>(
  collection: C,
  options: OverrideCollectionOptions<T, S>,
): OverrideCollection<T, C, S> {
  check(collection, Collection);
  if (shadowsByCollection.has(collection))
    throw new Error(
      'Cannot transform collection, collection already is an OverrideCollection',
    );
  const { uniqueKey } = collection;
  if (collection.size)
    throw new Error('Cannot transform collection, collection is not empty');
  const {
    getDynamicModuleId,
    compareModulePriority,
    ctor,
    determineShadowIndex,
  } = options;
  const overrideCollection = collection as OverrideCollection<T, C, S>;
  const deserializeItemOption =
    options.deserializeItem ?? ((config: S): T => config as unknown as T);
  const serialize =
    options.serializeItem ??
    ((item: T): S => {
      if (item.toJSON) return item.toJSON() as S;
      const copy = copyConfig(item);
      delete copy[moduleIdSymbol];
      return copy as unknown as S;
    });
  const getConfigKey = (config: S): unknown =>
    (config as Record<PropertyKey, unknown>)[uniqueKey];
  const getItemKey = (item: T): unknown => item[uniqueKey];
  const owner = (item: T): string => item[moduleIdSymbol]!;
  const replaced = new VcsEvent<ReplacedEvent<T>>();
  const renamed = new VcsEvent<RenamedEvent<T>>();
  const shadowsChanged = new VcsEvent<void>();
  const changed = new VcsEvent<string>();
  const shadows = new ShadowStore<S>();
  const store = new KeptConfigStore<S>(getConfigKey);

  function reserved(
    moduleId: string,
    key: unknown,
    exceptId?: string,
  ): boolean {
    return (
      shadows.holds(moduleId, key) || store.hasKey(moduleId, key, exceptId)
    );
  }
  function hasModuleKey(moduleId: string, key: unknown): boolean {
    return (
      collection.getByKey(key)?.[moduleIdSymbol] === moduleId ||
      reserved(moduleId, key)
    );
  }

  function getKeyConflict(
    moduleId: string,
    key: unknown,
    exceptId?: string,
  ): KeyConflict | undefined {
    const live = collection.getByKey(key);
    if (
      live?.[moduleIdSymbol] === moduleId ||
      reserved(moduleId, key, exceptId)
    )
      return { reason: 'duplicate', moduleId };
    if (live && (compareModulePriority?.(moduleId, owner(live)) ?? 0) < 0) {
      return { reason: 'higherPriority', moduleId: owner(live) };
    }
    return undefined;
  }
  function getShadowedItems(moduleId: string): ShadowedItem<unknown>[] {
    return shadows.getShadowedItems(moduleId, (key) => {
      const live = collection.getByKey(key);
      return live && owner(live);
    });
  }

  /**
   * Destroys an item that left the collection for good, or that never got into it. Skips an item that is already
   * destroyed, for example by a listener, and logs an error of destroy: the item is gone either way, and the operation
   * that removed it must complete.
   */
  const destroyItem = (item: T): void => {
    if ((item as { isDestroyed?: boolean }).isDestroyed) {
      return;
    }
    try {
      item.destroy?.();
    } catch (error) {
      getLogger().error(
        `Failed to destroy item ${String(getItemKey(item))}`,
        error,
      );
    }
  };

  // Reject async results immediately, handling late rejection and releasing detached items.
  const deserialize = (config: S): T | null => {
    const result: unknown = deserializeItemOption(config);
    if (!isPromiseLike(result)) {
      return result as T | null;
    }
    const label = String(getConfigKey(config));
    getLogger().error(
      `The deserializer returned a promise for item ${label}: deserialization must be synchronous, the item is not deserialized`,
    );
    Promise.resolve(result).then(
      (lateItem) => {
        if (
          lateItem != null &&
          typeof lateItem === 'object' &&
          !overrideCollection.has(lateItem as T)
        ) {
          destroyItem(lateItem as T);
        }
      },
      (error: unknown) => {
        getLogger().error(
          `The promise of the deserializer rejected for item ${label}`,
          error,
        );
      },
    );
    return null;
  };

  function validated(config: S): T | null {
    const item = deserialize(copyConfig(config));
    if (!item || collection.has(item)) return null;
    if (ctor && !(item instanceof ctor)) {
      destroyItem(item);
      return null;
    }
    return item;
  }

  function deserializeItem(
    config: S,
    message = 'Could not deserialize item',
  ): T {
    const item = validated(config);
    if (!item) throw new Error(message);
    return item;
  }

  /* eslint-disable no-underscore-dangle -- Use the protected hooks to control replacement event order and position. */
  // @ts-expect-error Publish added only after the replacement commits.
  const replace = overrideCollection._replace.bind(collection);
  // @ts-expect-error Plain collections keep positions too, but only indexed ones have a public indexOf.
  const positionOf = overrideCollection._indexOfItem.bind(collection);
  /* eslint-enable no-underscore-dangle */
  const originalRemove = collection.remove.bind(collection);
  const originalClear = collection.clear.bind(collection);
  const originalDestroy = collection.destroy.bind(collection);
  const getShadowIndex: DetermineShadowIndex<T> =
    determineShadowIndex ??
    ((_incoming, _displaced, index): number | undefined => index);

  function insert(
    item: T,
    moduleId: string,
    index?: number | null,
    old?: T,
  ): number | null {
    const previous = item[moduleIdSymbol];
    if (previous !== moduleId) item[moduleIdSymbol] = moduleId;
    let position: number | null = null;
    try {
      position = replace(old, item, index);
      return position;
    } finally {
      if (position == null && previous !== moduleId) {
        if (previous == null) delete item[moduleIdSymbol];
        else item[moduleIdSymbol] = previous;
      }
    }
  }

  function notifyReplaced(old: T, item: T): void {
    replaced.raiseEventSafe({ old, new: item });
    destroyItem(old);
  }

  type InstallResult = 'loaded' | 'conflict' | 'rejected';

  function add(item: T, index?: number | null): number | null {
    if (!item || typeof item !== 'object') return null;
    const key = getItemKey(item);
    const moduleId = item[moduleIdSymbol] ?? getDynamicModuleId();
    if (key == null || reserved(moduleId, key)) return null;
    const position = insert(item, moduleId, index);
    if (position != null) {
      collection.added.raiseEventSafe(item);
      if (shadows.has(key)) shadowsChanged.raiseEventSafe();
    }
    return position;
  }

  function warnConflict(
    moduleId: string,
    key: unknown,
    conflict: KeyConflict,
  ): void {
    getLogger().warning(
      conflict.reason === 'duplicate'
        ? `Module ${moduleId} already holds the key ${keyLabel(key)}`
        : `Cannot load key ${keyLabel(key)} of module ${moduleId}: higher priority module ${conflict.moduleId} owns it`,
    );
  }

  function assertSource(source: T, key: unknown, moduleId: string): void {
    if (collection.getByKey(key) !== source)
      throw new Error(
        'Cannot replace item: source item is no longer in the collection',
      );
    if (owner(source) !== moduleId || moduleId !== getDynamicModuleId())
      throw new Error(
        'Cannot replace item: source item is not owned by the active dynamic module',
      );
  }

  function install(
    item: T,
    moduleId: string,
    exceptId?: string,
    renameSource?: T,
  ): InstallResult {
    const key = getItemKey(item);
    if (key == null) return 'rejected';
    const conflict = getKeyConflict(moduleId, key, exceptId);
    if (conflict) {
      if (!exceptId) warnConflict(moduleId, key, conflict);
      return 'conflict';
    }
    const old = collection.getByKey(key);
    const shadow = old
      ? { moduleId: owner(old), config: copyConfig(serialize(old)) }
      : undefined;
    let index: number | null | undefined;
    if (old) index = getShadowIndex(item, old, positionOf(old));
    else if (renameSource) index = positionOf(renameSource) + 1;
    if (insert(item, moduleId, index, old) == null) return 'rejected';
    if (shadow) shadows.push(key, shadow.moduleId, shadow.config);
    if (exceptId) store.remove(moduleId, exceptId);
    if (old) notifyReplaced(old, item);
    collection.added.raiseEventSafe(item);
    if (!renameSource && shadows.has(key)) shadowsChanged.raiseEventSafe();
    return 'loaded';
  }

  function override(item: T): T | null {
    const moduleId = item[moduleIdSymbol] ?? getDynamicModuleId();
    return install(item, moduleId) === 'loaded' ? item : null;
  }

  /**
   * Restores the top shadow at the key. A shadow, which cannot be restored, is kept as an unresolved config of its
   * module, and the next one down is tried.
   */
  function restoreShadow(item: T, key: unknown, index?: number): void {
    const failed: string[] = [];
    for (let shadow = shadows.take(key); shadow; shadow = shadows.take(key)) {
      const { moduleId, config } = shadow;
      let candidate: T | null = null;
      let restored = false;
      try {
        candidate = validated(config);
        if (candidate && sameValueZero(getItemKey(candidate), key)) {
          const position = getShadowIndex(candidate, item, index);
          restored = insert(candidate, moduleId, position) != null;
        }
      } catch (error) {
        getLogger().error(
          `failed to restore the shadow of item ${keyLabel(key)}`,
          error,
        );
      }
      if (restored && candidate) {
        collection.added.raiseEventSafe(candidate);
        break;
      }
      if (candidate) destroyItem(candidate);
      failed.push(moduleId);
      store.append(moduleId, { config, index: Infinity, reason: 'unresolved' });
    }
    for (const id of failed) changed.raiseEventSafe(id);
  }

  /** Destroys the item after removed is raised and before a shadow takes its key. */
  function removeLive(item: T, targetShadowed = false): boolean {
    const key = getItemKey(item);
    const shadowed = shadows.has(key);
    const index = shadowed ? positionOf(item) : undefined;
    if (!originalRemove(item)) return false;
    destroyItem(item);
    if (shadowed) restoreShadow(item, key, index);
    if (shadowed || targetShadowed) shadowsChanged.raiseEventSafe();
    return true;
  }

  function remove(item: T): boolean {
    return removeLive(item);
  }

  /**
   * Deserializes the item, which takes the place of a source, and puts it in place with place. Destroys it, if it has
   * no key or if place throws before it is in the collection.
   */
  function withReplacement(
    config: S,
    place: (item: T, key: unknown) => void,
  ): T {
    const item = deserializeItem(
      config,
      'Could not deserialize replacement item',
    );
    try {
      const key = getItemKey(item);
      if (key == null)
        throw new Error(
          `Cannot replace item: replacement has no value for unique key "${String(uniqueKey)}"`,
        );
      place(item, key);
      return item;
    } catch (error) {
      if (!collection.has(item)) destroyItem(item);
      throw error;
    }
  }

  function replaceConfig(source: T, config: S): T {
    const moduleId = owner(source);
    const oldKey = getItemKey(source);
    assertSource(source, oldKey, moduleId);
    const configKey = getConfigKey(config);
    if (configKey != null && !sameValueZero(configKey, oldKey))
      throw new Error(
        'Cannot replace item: the config changes the key, use renameItem instead',
      );
    return withReplacement(config, (item, key) => {
      if (!sameValueZero(key, oldKey))
        throw new Error(
          `Cannot replace item "${String(oldKey)}": the config changes the key to "${keyLabel(key)}", use renameItem instead`,
        );
      const index = getShadowIndex(item, source, positionOf(source));
      if (insert(item, moduleId, index, source) == null)
        throw new Error('Could not replace item');
      notifyReplaced(source, item);
      collection.added.raiseEventSafe(item);
    });
  }

  function renameItem(source: T, newKey: string): T {
    const moduleId = owner(source);
    const oldKey = getItemKey(source);
    assertSource(source, oldKey, moduleId);
    if (typeof oldKey !== 'string')
      throw new TypeError('Only items with string keys can be renamed');
    if (typeof newKey !== 'string' || !newKey)
      throw new Error('Cannot rename item: the new key is empty');
    if (oldKey === newKey)
      throw new Error('Cannot rename item: it already has the key');
    const conflict = getKeyConflict(moduleId, newKey);
    if (conflict)
      throw new Error(
        conflict.reason === 'duplicate'
          ? `Cannot rename item from key "${oldKey}" to "${newKey}": the target key is already held by the active dynamic module`
          : `Cannot rename item: higher priority module ${conflict.moduleId} owns the target key`,
      );
    const config = copyConfig(serialize(source));
    (config as Record<PropertyKey, unknown>)[overrideCollection.uniqueKey] =
      newKey;
    return withReplacement(config, (item, key) => {
      if (key !== newKey)
        throw new Error(
          `Cannot rename item: the replacement has the key "${keyLabel(key)}"`,
        );
      if (install(item, moduleId, undefined, source) !== 'loaded')
        throw new Error('Could not rename item');
      renamed.raiseEventSafe({ old: source, new: item, oldKey, newKey });
      removeLive(source, shadows.has(newKey));
    });
  }

  function parseConfig(
    config: S & { type?: string },
    moduleId: string,
  ): T | null {
    let item: T | null = null;
    try {
      item = validated(config);
      if (item) {
        item[moduleIdSymbol] = moduleId;
        return item;
      }
      getLogger().warning(
        `Could not load item ${String(getConfigKey(config))} of type ${String(config.type)}`,
      );
    } catch (error) {
      if (item) destroyItem(item);
      getLogger().warning(
        `Deserializing item ${String(getConfigKey(config))} failed: ${String(error)}`,
      );
    }
    return null;
  }

  /**
   * Installs a deserialized item and destroys it, unless it is loaded. An error before the item is live, for example
   * from _setupItem, rejects the item instead of aborting the caller: its config stays kept and can be applied later.
   */
  function installParsed(
    item: T,
    moduleId: string,
    exceptId?: string,
  ): InstallResult {
    let result: InstallResult;
    try {
      result = install(item, moduleId, exceptId);
    } catch (error) {
      // the item is live: an invariant broke after insertion
      if (collection.has(item)) throw error;
      getLogger().error(
        `Cannot install item ${keyLabel(getItemKey(item))} of module ${moduleId}`,
        error,
      );
      result = 'rejected';
    }
    if (result !== 'loaded') destroyItem(item);
    return result;
  }

  function parseItems(
    configs: (S & { type?: string })[] | undefined,
    moduleId: string,
  ): void {
    if (!Array.isArray(configs)) return;
    const keep = (config: S, index: number, reason: KeptConfigReason): void => {
      store.append(moduleId, { config, index, reason });
      changed.raiseEventSafe(moduleId);
    };
    // The keys this batch owns. getKeyConflict cannot tell them from keys the module held before this call: a later
    // occurrence of an owned key is kept as a duplicate, a key held before is skipped.
    const claimed = new Set<unknown>();
    configs.forEach((input: (S & { type?: string }) | null, index) => {
      if (input == null) {
        getLogger().error(
          `Skipping the empty config at index ${index} of module ${moduleId}`,
        );
        return;
      }
      let config: S;
      try {
        config = copyConfig(input);
      } catch (error) {
        getLogger().error(
          `Cannot clone config ${String(getConfigKey(input))} of module ${moduleId}`,
          error,
        );
        return;
      }
      const key = getConfigKey(config);
      if (key != null) {
        if (claimed.has(key)) {
          getLogger().warning(
            `Duplicate key ${keyLabel(key)} in module ${moduleId}`,
          );
          keep(config, index, 'duplicate');
          return;
        }
        const conflict = getKeyConflict(moduleId, key);
        if (conflict) {
          warnConflict(moduleId, key, conflict);
          return;
        }
        // the first occurrence owns the key, even if it cannot be loaded
        claimed.add(key);
      }
      const item = parseConfig(config, moduleId);
      if (item && installParsed(item, moduleId) === 'loaded') {
        // a key, which the deserializer generated or changed, is owned by this batch as well
        claimed.add(getItemKey(item));
        return;
      }
      keep(config, index, 'unresolved');
    });
  }

  function apply(moduleId: string, id: string, config?: S): ApplyConfigResult {
    const entry = store.find(moduleId, id);
    if (!entry)
      throw new Error(`Unknown kept config ${id} in module ${moduleId}`);
    const snapshot = copyConfig(config ?? entry.config);
    const key = getConfigKey(snapshot);
    if (key != null && getKeyConflict(moduleId, key, id)) return 'conflict';
    const item = parseConfig(snapshot, moduleId);
    const result = item ? installParsed(item, moduleId, id) : 'rejected';
    if (result === 'conflict') return result;
    if (result === 'rejected') store.update(moduleId, id, snapshot);
    changed.raiseEventSafe(moduleId);
    return result === 'loaded' ? 'loaded' : 'kept';
  }

  const keptConfigs: KeptConfigs<S> = {
    changed,
    getEntries: (moduleId) => store.getEntries(moduleId),
    remove: (moduleId, id) => {
      if (store.remove(moduleId, id)) changed.raiseEventSafe(moduleId);
    },
    apply,
  };

  function serializeModule(
    moduleId: string,
    onSkipped?: (item: T, error: unknown) => void,
  ): S[] {
    const remaining = shadows.configsOf(moduleId);
    const result: S[] = [];
    for (const item of collection) {
      const key = getItemKey(item);
      if (owner(item) === moduleId) {
        try {
          const config = serialize(item);
          result.push(onSkipped ? copyConfig(config) : config);
        } catch (error) {
          if (!onSkipped) throw error;
          onSkipped(item, error);
        }
      } else if (remaining.has(key)) {
        result.push(remaining.get(key)!);
        remaining.delete(key);
      }
    }
    // Every shadow has a live item at its key: this only keeps a config, should that ever not hold.
    result.push(...remaining.values());
    return store.mergeInto(moduleId, result);
  }

  function removeModule(moduleId: string): void {
    if (store.removeModule(moduleId)) changed.raiseEventSafe(moduleId);
    if (shadows.removeModule(moduleId)) shadowsChanged.raiseEventSafe();
    for (const item of [...collection]) {
      if (owner(item) === moduleId) removeLive(item);
    }
  }

  function clear(): void {
    const hadShadows = shadows.clear();
    const clearedModules = store.clear();
    const items = [...collection];
    originalClear();
    items.forEach(destroyItem);
    if (hadShadows) shadowsChanged.raiseEventSafe();
    for (const id of clearedModules) changed.raiseEventSafe(id);
  }

  function destroy(): void {
    originalDestroy();
    shadows.clear();
    store.destroy();
    for (const event of [changed, replaced, renamed, shadowsChanged])
      event.destroy();
  }

  const methods: Omit<OverrideCollectionInterface<T, S>, 'uniqueKey'> = {
    replaced,
    renamed,
    shadowsChanged,
    keptConfigs,
    getShadowedItems,
    getKeyConflict,
    hasModuleKey,
    override,
    serializeModule,
    deserializeItem: (config) => deserializeItem(config),
    getSerializedByKey(key) {
      const item = collection.getByKey(key);
      return item && serialize(item);
    },
    replaceConfig,
    renameItem,
    parseItems,
    removeModule,
  };
  Object.assign(collection, methods, { add, remove, clear, destroy });
  shadowsByCollection.set(collection, shadows);
  return overrideCollection;
}

export default makeOverrideCollection;
