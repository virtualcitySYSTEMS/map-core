import VcsEvent from '../vcsEvent.js';
import Collection from './collection.js';

/**
 * Throws for an index, which is not an integer: a fraction, NaN or an infinite number.
 */
function checkIndex(index: number, name: string): void {
  if (!Number.isInteger(index)) {
    throw new RangeError(`${name} must be an integer, got ${String(index)}`);
  }
}

/**
 * A generic array based collection. Implements the Symbol.iterator (e.g. [...collection])
 */
class IndexedCollection<T> extends Collection<T> {
  static from<F>(
    iterable: Iterable<F>,
    uniqueKey?: keyof F,
  ): IndexedCollection<F> {
    const collection = new IndexedCollection<F>(uniqueKey);

    if (iterable) {
      for (const i of iterable) {
        collection.add(i);
      }
    }
    return collection;
  }

  /**
   * Event raised if an item is relocated within the collection. Is passed the moved item.
   */
  readonly moved: VcsEvent<T>;

  /**
   * @param  [uniqueKey='name'] - a key to maintain uniquely within the collection.
   */
  constructor(uniqueKey?: keyof T) {
    super(uniqueKey);

    this.moved = new VcsEvent();
  }

  /**
   * Returns an item at index, or undefined if there is no item at index.
   * @param  index
   */
  get(index: number): T | undefined {
    return this._array[index];
  }

  /**
   * Adds an item to the collection. Can optionally be passed an index at which to insert the item.
   * @param  item - the item to be inserted
   * @param  index - an optional integer index at which to insert the item. clamped to the start and the end of the collection. Throws for a fraction or a non-finite number.
   * @returns  the index at which the item was inserted, or null if the item is a duplicate or misses the unique key
   */
  add(item: T, index?: number | null): number | null {
    return this._add(item, index);
  }

  protected _replace(
    old: T | undefined,
    item: T,
    index?: number | null,
  ): number | null {
    if (index != null) checkIndex(index, 'The index');
    return super._replace(old, item, index);
  }

  protected _move(item: T, itemIndex: number, targetIndex: number): number {
    // raise and lower may pass an infinite index, to move an item to the end or the start
    if (Number.isNaN(targetIndex)) {
      throw new RangeError('The target index must not be NaN');
    }
    let target = targetIndex;
    target = target >= 0 ? target : 0;
    target = target < this._array.length ? target : this._array.length - 1;
    if (itemIndex !== target) {
      this._array.splice(itemIndex, 1);
      this._array.splice(target, 0, item);
      this.moved.raiseEventSafe(item);
    }
    return target;
  }

  /**
   * Moves an item to a provided index
   * @param  targetIndex - an integer index, clamped to the start and the end of the collection. Throws for a fraction or a non-finite number.
   * @returns  the new index of the item, or null if the item is not part of the collection
   */
  moveTo(item: T, targetIndex: number): number | null {
    checkIndex(targetIndex, 'The target index');
    const index = this._indexOfItem(item);
    if (index > -1) {
      return this._move(item, index, targetIndex);
    }
    return null;
  }

  /**
   * Lowers an item within the array
   * @param  [steps=1] - an integer number to lower by. Throws for NaN.
   * @returns  the new index of the item
   */
  lower(item: T, steps = 1): number | null {
    const index = this._indexOfItem(item);
    if (index > -1) {
      return this._move(item, index, index - Math.ceil(steps));
    }
    return null;
  }

  /**
   * Raises an item within the array
   * @param  [steps=1] - an integer number to raise by. Throws for NaN.
   * @returns  the new index of the item
   */
  raise(item: T, steps = 1): number | null {
    const index = this._indexOfItem(item);
    if (index > -1) {
      return this._move(item, index, index + Math.ceil(steps));
    }
    return null;
  }

  /**
   * Returns the index of an item or -1 if it is not part of this collection.
   */
  indexOf(item: T): number {
    return this._indexOfItem(item);
  }

  /**
   * Returns the index of a key. Returns -1, if there is no such item.
   */
  indexOfKey(value: unknown): number {
    return this._array.findIndex((e) => this._hasKeyValue(e, value));
  }

  findIndex(predicate: (value: T, index: number, obj: T[]) => boolean): number {
    return this._array.findIndex(predicate);
  }

  destroy(): void {
    super.destroy();
    this.moved.destroy();
  }
}

export default IndexedCollection;
