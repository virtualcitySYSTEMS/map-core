import { copyConfig } from './keptConfigs.js';
import type { ShadowedItem } from './overrideCollection.js';

/** The config of an item of a module, which another module overrides. */
export type Shadow<S> = Readonly<{ moduleId: string; config: S }>;

/**
 * Internal storage for the shadows of one override collection: per key a stack from the first overridden module at
 * the bottom to the last one at the top. The store owns the configs: it hands out copies, except to `take`, which
 * removes the shadow and hands it over. A key without shadows is not stored. A module has at most one shadow per key.
 */
export default class ShadowStore<S extends object> {
  private readonly _stacks = new Map<unknown, Shadow<S>[]>();

  /** Whether the key has a shadow of any module. */
  has(key: unknown): boolean {
    return this._stacks.has(key);
  }

  /** Whether the module has a shadow at the key. */
  holds(moduleId: string, key: unknown): boolean {
    return !!this._stacks.get(key)?.some((s) => s.moduleId === moduleId);
  }

  /**
   * Puts the config of an item, which is overridden, on top of the stack of its key. Takes ownership of the config:
   * pass a copy. Throws if the module already has a shadow at the key: the override collection rejects such a write
   * before, so this is a bug.
   */
  push(key: unknown, moduleId: string, config: S): void {
    if (this.holds(moduleId, key)) {
      throw new Error(
        `Module ${moduleId} already has a shadow at the key ${String(key)}`,
      );
    }
    const stack = this._stacks.get(key);
    if (stack) {
      stack.push({ moduleId, config });
    } else {
      this._stacks.set(key, [{ moduleId, config }]);
    }
  }

  /** Removes the shadow on top of the stack of the key and hands it over: the caller owns its config. */
  take(key: unknown): Shadow<S> | undefined {
    const stack = this._stacks.get(key);
    const shadow = stack?.pop();
    if (stack && !stack.length) {
      this._stacks.delete(key);
    }
    return shadow;
  }

  /** Copies of the shadow configs of a module by key, in the order the keys were first shadowed. */
  configsOf(moduleId: string): Map<unknown, S> {
    const configs = new Map<unknown, S>();
    this._stacks.forEach((stack, key) => {
      const shadow = stack.find((s) => s.moduleId === moduleId);
      if (shadow) {
        configs.set(key, copyConfig(shadow.config));
      }
    });
    return configs;
  }

  /**
   * The keys at which the module has a shadow, each with the modules overriding it: the live owner, as liveOwner
   * returns it, first, then the shadows above it from the top down.
   */
  getShadowedItems(
    moduleId: string,
    liveOwner: (key: unknown) => string | undefined,
  ): ShadowedItem<unknown>[] {
    const rows: ShadowedItem<unknown>[] = [];
    this._stacks.forEach((stack, key) => {
      const index = stack.findIndex((s) => s.moduleId === moduleId);
      if (index < 0) {
        return;
      }
      const overriddenBy = stack
        .slice(index + 1)
        .reverse()
        .map((s) => s.moduleId);
      const live = liveOwner(key);
      if (live !== undefined) {
        overriddenBy.unshift(live);
      }
      rows.push({ key, moduleId, overriddenBy });
    });
    return rows;
  }

  /** Drops every shadow of the module. Returns whether there was one. */
  removeModule(moduleId: string): boolean {
    let removed = false;
    this._stacks.forEach((stack, key) => {
      const index = stack.findIndex((s) => s.moduleId === moduleId);
      if (index < 0) {
        return;
      }
      stack.splice(index, 1);
      if (!stack.length) {
        this._stacks.delete(key);
      }
      removed = true;
    });
    return removed;
  }

  /** Drops every shadow. Returns whether there was one. */
  clear(): boolean {
    const hadShadows = this._stacks.size > 0;
    this._stacks.clear();
    return hadShadows;
  }
}
