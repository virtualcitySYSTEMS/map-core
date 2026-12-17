import { sameValueZero } from './collection.js';
import type VcsEvent from '../vcsEvent.js';

/** The first occurrence owns a key, even if it could not be loaded. */
export type KeptConfigReason = 'unresolved' | 'duplicate';

/** An independent copy. IDs identify entries within a module and collection, including keyless entries. */
export type KeptConfig<C> = Readonly<{
  id: string;
  config: C;
  reason: KeptConfigReason;
}>;

export type ApplyConfigResult = 'loaded' | 'kept' | 'conflict';

export interface KeptConfigs<C> {
  /** Raised with the affected module ID after each change, including individual entries kept during parsing. */
  readonly changed: VcsEvent<string>;
  /** Returns independent copies of the module's kept entries, or an empty array if there are none. */
  getEntries(moduleId: string): KeptConfig<C>[];
  /** Discard just this entry. Removing an owner never automatically loads a duplicate. */
  remove(moduleId: string, id: string): void;
  /**
   * Retry the snapshot or apply an edit. A successful load removes the entry. An unresolved edit
   * stays at the same ID and position. A key conflict leaves the entry unchanged. Completes
   * synchronously. Throws for an unknown entry or input that cannot be cloned.
   */
  apply(moduleId: string, id: string, config?: C): ApplyConfigResult;
}

type StoredConfig<C> = KeptConfig<C> & {
  readonly key: unknown;
  readonly index: number;
};

/** Preserve top-level symbol properties such as the plugin factory. */
export function copyConfig<C extends object>(config: C): C {
  const copy = structuredClone(config);
  for (const symbol of Object.getOwnPropertySymbols(config)) {
    (copy as Record<symbol, unknown>)[symbol] = (
      config as Record<symbol, unknown>
    )[symbol];
  }
  return copy;
}

let nextId = 0;

/** Internal storage for one override collection. The caller publishes changes after commit. */
export default class KeptConfigStore<C extends object> {
  private readonly _entries = new Map<string, StoredConfig<C>[]>();

  constructor(private readonly _getKey: (config: C) => unknown) {}

  getEntries(moduleId: string): KeptConfig<C>[] {
    return (this._entries.get(moduleId) ?? []).map(
      ({ id, config, reason }) => ({
        id,
        config: copyConfig(config),
        reason,
      }),
    );
  }

  /** Only pass copies of the stored config to deserializers. */
  find(moduleId: string, id: string): StoredConfig<C> | undefined {
    return this._entries.get(moduleId)?.find((entry) => entry.id === id);
  }

  hasKey(moduleId: string, key: unknown, exceptId?: string): boolean {
    return (
      key != null &&
      !!this._entries
        .get(moduleId)
        ?.some(
          (entry) =>
            sameValueZero(entry.key, key) &&
            entry.reason !== 'duplicate' &&
            entry.id !== exceptId,
        )
    );
  }

  /** Takes ownership of snapshots prepared before deserialization. */
  append(
    moduleId: string,
    entry: Pick<StoredConfig<C>, 'config' | 'index' | 'reason'>,
  ): void {
    const entries = this._entries.get(moduleId) ?? [];
    entries.push({
      ...entry,
      id: String((nextId += 1)),
      key: this._getKey(entry.config),
    });
    this._entries.set(moduleId, entries);
  }

  update(moduleId: string, id: string, config: C): void {
    const entries = this._entries.get(moduleId);
    const index = entries?.findIndex((entry) => entry.id === id) ?? -1;
    if (entries && index >= 0) {
      entries[index] = {
        ...entries[index],
        config,
        key: this._getKey(config),
        reason: 'unresolved',
      };
    }
  }

  /** The caller publishes the change after any accompanying installation has finished. */
  remove(moduleId: string, id: string): boolean {
    const entries = this._entries.get(moduleId);
    const index = entries?.findIndex((entry) => entry.id === id) ?? -1;
    if (entries && index >= 0) {
      entries.splice(index, 1);
      if (!entries.length) {
        this._entries.delete(moduleId);
      }
      return true;
    }
    return false;
  }

  removeModule(moduleId: string): boolean {
    return this._entries.delete(moduleId);
  }

  /**
   * Returns a new array with the configs and copies of the module's kept configs. The passed array is not changed.
   * Restores original positions where possible. After moves or repairs, a duplicate can land
   * before its owner. Delays those duplicates until the owner has been written.
   */
  mergeInto(moduleId: string, configs: readonly C[]): C[] {
    const serialized = [...configs];
    const entries = this._entries.get(moduleId);
    if (!entries) {
      return serialized;
    }
    const duplicates = new Set<C>();
    for (const { config, index, reason } of [...entries].sort(
      (a, b) => a.index - b.index,
    )) {
      const copy = copyConfig(config);
      serialized.splice(Math.min(index, serialized.length), 0, copy);
      if (reason === 'duplicate') {
        duplicates.add(copy);
      }
    }
    if (!duplicates.size) {
      return serialized;
    }
    const owners = new Map<unknown, C>();
    for (const config of serialized) {
      if (!duplicates.has(config)) {
        owners.set(this._getKey(config), config);
      }
    }
    const pending = new Map<C, C[]>();
    const ordered: C[] = [];
    for (const config of serialized) {
      const key = this._getKey(config);
      const owner = owners.get(key);
      if (duplicates.has(config) && owner) {
        const deferred = pending.get(owner) ?? [];
        deferred.push(config);
        pending.set(owner, deferred);
      } else {
        ordered.push(config, ...(pending.get(config) ?? []));
        owners.delete(key);
      }
    }
    return ordered;
  }

  /** Return affected modules so listeners can be notified after live teardown. */
  clear(): string[] {
    const moduleIds = [...this._entries.keys()];
    this._entries.clear();
    return moduleIds;
  }

  destroy(): void {
    this._entries.clear();
  }
}
