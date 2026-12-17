import { getLogger } from '@vcsuite/logger';
import VcsEvent from '../vcsEvent.js';

/**
 * Key equality (SameValueZero), as in Array.prototype.includes: like ===, but NaN equals NaN.
 */
export function sameValueZero(a: unknown, b: unknown): boolean {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}

/**
 * Resolves the unique key option of a collection: omitted is name, a string (even an empty one) or a symbol is the
 * property to keep unique. Anything else throws.
 */
function resolveUniqueKey(uniqueKey: unknown): string | symbol {
  if (uniqueKey === undefined) {
    return 'name';
  }
  if (typeof uniqueKey === 'string' || typeof uniqueKey === 'symbol') {
    return uniqueKey;
  }
  throw new TypeError(
    `Unsupported unique key of type ${uniqueKey === null ? 'null' : typeof uniqueKey}: pass a string or symbol property`,
  );
}

/**
 * A generic array based collection of objects with a unique key. Implements the Symbol.iterator (e.g. [...collection])
 *
 * The collection borrows its items: removing them, clearing or destroying the collection does not destroy them.
 * An item is set up (see _setupItem) before added is raised, and torn down (see _teardownItem) before removed is
 * raised. Listener errors are logged and do not reach the caller.
 *
 * Listeners and lifecycle hooks may read this collection and modify other collections.
 * They must not synchronously modify this collection. Validate items before insertion
 * and wait for the current operation to return before making further changes.
 */
class Collection<T> {
  /**
   * Creates a Collection from an iterable, such as an Array.
   * @template  T
   * @param  iterable
   * @param  [uniqueKey='name'] - a key to maintain uniquely within the collection.
   */
  static from<F>(iterable: Iterable<F>, uniqueKey?: keyof F): Collection<F> {
    const collection = new Collection<F>(uniqueKey);
    if (iterable) {
      for (const i of iterable) {
        collection.add(i);
      }
    }
    return collection;
  }

  protected _array: Array<T>;

  private readonly _uniqueKey: keyof T;

  /**
   * Event raised if an item is added. Is passed the added item.
   */
  readonly added: VcsEvent<T>;

  /**
   * Event raised if an item is removed. Is passed the removed item.
   */
  readonly removed: VcsEvent<T>;

  /**
   * @param  [uniqueKey='name'] - a key to maintain uniquely within the collection: a string or symbol property. Throws for anything else.
   */
  constructor(uniqueKey?: keyof T) {
    this._array = [];
    this._uniqueKey = resolveUniqueKey(uniqueKey) as keyof T;

    this.added = new VcsEvent();

    this.removed = new VcsEvent();
  }

  /**
   * Iterates the current items. The iteration is live: it ends early if items are removed and visits items added at
   * its end while iterating. To change the collection while iterating, iterate a snapshot: [...collection].
   */
  *[Symbol.iterator](): Generator<T> {
    for (let i = 0; i < this._array.length; i++) {
      yield this._array[i];
    }
  }

  /**
   * The key by which to check uniqueness against.
   */
  get uniqueKey(): keyof T {
    return this._uniqueKey;
  }

  get size(): number {
    return this._array.length;
  }

  /** whether an item has the key value */
  protected _hasKeyValue(item: T, value: unknown): boolean {
    return sameValueZero(item[this._uniqueKey], value);
  }

  /**
   * Returns an item identified by the unique constraint key. Returns undefined, if there is no such item.
   * @param  value - the value to test against. does a shallow comparison, if the passed a non-atomic value
   */
  getByKey(value: unknown): T | undefined {
    return this._array.find((e) => this._hasKeyValue(e, value));
  }

  protected _checkUniqueness(item: T): boolean {
    if (item == null || typeof item !== 'object') {
      return false;
    }
    const value = item[this._uniqueKey];
    if (value == null) {
      return false;
    }
    return !this.hasKey(value);
  }

  /**
   * The index of an item. -1 if it is not part of the collection.
   */
  protected _indexOfItem(item: T): number {
    return this._array.indexOf(item);
  }

  /**
   * Connects a newly inserted item before added is raised. If setup throws, the collection detaches
   * the item and calls _teardownItem to release any resources already acquired.
   * This hook and callbacks it invokes must not mutate this collection.
   * If the setup of a replacement throws, the replaced item is put back and set up again: a second call for the same
   * item must restore its connections, for example without reapplying startup state. An error of that second call is
   * logged, the item stays in place and the error of the replacement is thrown.
   */
  // eslint-disable-next-line class-methods-use-this, @typescript-eslint/no-unused-vars
  protected _setupItem(_item: T): void {}

  /**
   * Tears an item down, which was just detached from the collection, before removed is raised. Called for each item,
   * which leaves the collection: by remove, clear, and by an internal removal, which raises no event, for example the
   * replacement of an override collection. Not called by destroy. Subclasses override it to release what _setupItem
   * connected, including after partial setup. Errors are logged. This hook and callbacks it invokes
   * must not mutate this collection.
   */
  // eslint-disable-next-line class-methods-use-this, @typescript-eslint/no-unused-vars
  protected _teardownItem(_item: T): void {}

  private _teardownSafe(item: T): void {
    try {
      this._teardownItem(item);
    } catch (error) {
      getLogger('Collection').error('Failed to tear down an item', error);
    }
  }

  /** Insert silently, computing the position against the remaining items. */
  protected _insert(item: T, index?: number | null): number {
    const { length } = this._array;
    const insertAt =
      index == null ? length : Math.min(Math.max(index, 0), length);
    this._array.splice(insertAt, 0, item);
    try {
      this._setupItem(item);
    } catch (error) {
      this._array.splice(insertAt, 1);
      this._teardownSafe(item);
      throw error;
    }
    return insertAt;
  }

  /**
   * Insert or replace an item with the same key without raising events.
   * Subclasses should validate here before calling super, so a veto leaves the old item attached.
   */
  protected _replace(
    old: T | undefined,
    item: T,
    index?: number | null,
  ): number | null {
    if (old === undefined) {
      return this._checkUniqueness(item) ? this._insert(item, index) : null;
    }
    if (!this._hasKeyValue(old, item[this._uniqueKey])) return null;
    const previous = this._remove(old);
    if (previous < 0) return null;
    try {
      return this._insert(item, index);
    } catch (error) {
      this._array.splice(previous, 0, old);
      try {
        this._setupItem(old);
      } catch (restoreError) {
        // Keep the original error: it is the one the caller can act on. The old item stays in place.
        getLogger('Collection').error(
          'Failed to set up the item again after its replacement failed',
          restoreError,
        );
      }
      throw error;
    }
  }

  protected _add(item: T, index?: number | null): number | null {
    const position = this._replace(undefined, item, index);
    if (position != null) this.added.raiseEventSafe(item);
    return position;
  }

  /**
   * Adds an item to the collection.
   * @param  item - the item to be inserted
   * @returns  the index at which the item was inserted, or null if the item is a duplicate or misses the unique key
   */
  add(item: T): number | null {
    return this._add(item);
  }

  /**
   * internal remove function, to remove an item from the collection, does not raise an event. Tears the item down.
   * @param  item
   * @returns  returns the index of the removed item or -1 if the item has not been found.
   * @protected
   */
  protected _remove(item: T): number {
    const index = this._indexOfItem(item);
    if (index > -1) {
      this._array.splice(index, 1);
      this._teardownSafe(item);
    }
    return index;
  }

  /**
   * Removes an item from the collection. Matches the item itself, not another item with the same key.
   * @param  item
   * @returns  whether the item was part of the collection
   */
  remove(item: T): boolean {
    const index = this._remove(item);
    if (index < 0) {
      return false;
    }
    this.removed.raiseEventSafe(item);
    return true;
  }

  /**
   * Equivalent to Array.prototype.includes
   * @param  item
   */
  has(item: T): boolean {
    return this._array.includes(item);
  }

  /**
   * Returns true, if the key exists.
   * @param  value
   */
  hasKey(value: unknown): boolean {
    return this._array.some((e) => this._hasKeyValue(e, value));
  }

  /**
   * Detaches all items and finishes teardown before raising removed for each item in order.
   */
  clear(): void {
    const items = this._array.splice(0);
    items.forEach((item) => {
      this._teardownSafe(item);
    });
    for (const item of items) this.removed.raiseEventSafe(item);
  }

  /**
   * Destroys the collection, clearing the array and all its events. Raises no events and does not tear down items.
   */
  destroy(): void {
    this._array = [];
    this.added.destroy();
    this.removed.destroy();
  }
}

export default Collection;
