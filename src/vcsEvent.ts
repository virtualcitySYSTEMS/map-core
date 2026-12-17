import { getLogger } from '@vcsuite/logger';

type Listener<T> = (event: T) => Promise<void> | void;

class VcsEvent<T> {
  private _listeners = new Set<Listener<T>>();

  /**
   * The number of listeners
   */
  get numberOfListeners(): number {
    return this._listeners.size;
  }

  /**
   * Adds an event listener. An event listener can only be added once.
   * A listener added multiple times will only be called once.
   * @param  listener
   * @returns  - remove callback. call this function to remove the listener
   */
  addEventListener(listener: Listener<T>): () => void {
    this._listeners.add(listener);
    return () => {
      this.removeEventListener(listener);
    };
  }

  /**
   * Removes the provided listener
   * @param  listener
   * @returns  - whether a listener was removed
   */
  removeEventListener(listener: Listener<T>): boolean {
    if (this._listeners.has(listener)) {
      this._listeners.delete(listener);
      return true;
    }

    return false;
  }

  /**
   * Raise the event, calling all listeners, if a listener is removed in between calling listeners, the listener is not
   * called.
   * @param event
   */
  raiseEvent(event: T): void {
    this._forEachListener((cb) => {
      // eslint-disable-next-line no-void
      void cb(event);
    });
  }

  /**
   * Like raiseEvent, but an error thrown by a listener, or the rejection of an async listener, is logged and does not
   * stop the other listeners. Use it to raise an event in the middle of an operation that must complete.
   * @param event
   */
  raiseEventSafe(event: T): void {
    const logError = (error: unknown): void => {
      getLogger('VcsEvent').error('Error in event listener', error);
    };
    this._forEachListener((cb) => {
      try {
        const result = cb(event);
        if (result instanceof Promise) {
          result.catch(logError);
        }
      } catch (error) {
        logError(error);
      }
    });
  }

  /**
   * Calls fn for each listener, skipping listeners removed while iterating.
   */
  private _forEachListener(fn: (cb: Listener<T>) => void): void {
    [...this._listeners].forEach((cb) => {
      if (this._listeners.has(cb)) {
        fn(cb);
      }
    });
  }

  async awaitRaisedEvent(event: T): Promise<void> {
    await Promise.all(
      [...this._listeners]
        .map((cb) => {
          if (this._listeners.has(cb)) {
            return cb(event);
          }
          return undefined;
        })
        .filter((p): p is Promise<void> => !!p),
    );
  }

  /**
   * clears all listeners
   */
  destroy(): void {
    this._listeners.clear();
  }
}

export default VcsEvent;
