import { getLogger } from '@vcsuite/logger';
import Collection from '../../../src/util/collection.js';
import { getVcsEventSpy } from '../helpers/cesiumHelpers.js';

/**
 * A collection recording the calls of its setup and teardown hooks.
 */
class HookedCollection extends Collection {
  constructor() {
    super();
    this.calls = [];
    this.failSetup = false;
    this.failTeardown = false;
  }

  _setupItem(item) {
    this.calls.push(['setup', item, this.has(item)]);
    item.setUp = true;
    if (this.failSetup) {
      throw new Error('setup');
    }
  }

  _teardownItem(item) {
    this.calls.push(['teardown', item, this.has(item)]);
    item.setUp = false;
    if (this.failTeardown) {
      throw new Error('teardown');
    }
  }
}

describe('Collection', () => {
  let sandbox;

  before(() => {
    sandbox = sinon.createSandbox();
  });

  afterEach(() => {
    sandbox.restore();
  });

  describe('construction', () => {
    let collection;

    afterEach(() => {
      collection.destroy();
    });

    it('should create an empty collection', () => {
      collection = new Collection();
      expect(collection.size).to.equal(0);
    });

    describe('using from', () => {
      it('should creat a collection from an Array of items', () => {
        collection = Collection.from([{ name: 1 }, { name: 2 }]);
        expect(collection.size).to.equal(2);
      });

      it('should create a collection from a set', () => {
        const set = new Set();
        set.add({ name: 1 });
        set.add({ name: 2 });
        collection = Collection.from(set);
        expect(collection.size).to.equal(2);
      });

      it('should respect the unique key, removing any duplicates, if passed an input iterable', () => {
        collection = Collection.from([
          { name: 1 },
          { name: 2 },
          3,
          { name: 2 },
        ]);
        expect(collection.size).to.equal(2);
      });

      it('should allow the setting of a string unique key', () => {
        collection = Collection.from(
          [
            { name: 1, id: 1 },
            { name: 2, id: 2 },
            { name: 2, id: 3 },
          ],
          'id',
        );
        expect(collection.size).to.equal(3);
        expect(collection.uniqueKey).to.equal('id');
      });

      it('should allow a symbol as a unique key', () => {
        const id = Symbol('id');
        collection = Collection.from(
          [
            { name: 1, [id]: 1 },
            { name: 2, [id]: 2 },
            { name: 2, [id]: 3 },
          ],
          id,
        );
        expect(collection.size).to.equal(3);
        expect(collection.uniqueKey).to.equal(id);
      });
    });

    describe('unique key selectors', () => {
      it('should use name, if the unique key is omitted', () => {
        collection = new Collection();
        expect(collection.uniqueKey).to.equal('name');
      });

      it('should treat an empty string as a property name', () => {
        collection = new Collection('');
        expect(collection.uniqueKey).to.equal('');
        const item = { '': 'a' };
        expect(collection.add(item)).to.equal(0);
        expect(collection.add({ '': 'a' })).to.be.null;
        expect(collection.getByKey('a')).to.equal(item);
        expect(collection.hasKey('a')).to.be.true;
      });

      it('should throw for an unsupported selector', () => {
        collection = new Collection();
        [null, 0, 1, true, false, {}, () => {}].forEach((selector) => {
          expect(() => new Collection(selector), String(selector)).to.throw(
            TypeError,
          );
          expect(
            () => Collection.from([], selector),
            String(selector),
          ).to.throw(TypeError);
        });
      });
    });
  });

  describe('iteration', () => {
    it('should implement Symbol.iterator', () => {
      const array = [{ name: 1 }, { name: 2 }];
      const collection = Collection.from(array);
      expect([...collection]).to.have.members(array);
      collection.destroy();
    });

    it('should end a live iteration, if the remaining item is removed', () => {
      const a = { name: 'a' };
      const b = { name: 'b' };
      const collection = Collection.from([a, b]);
      const snapshot = [...collection];
      const iterator = collection[Symbol.iterator]();
      expect(iterator.next()).to.deep.equal({ value: a, done: false });
      collection.remove(a);
      expect(iterator.next()).to.deep.equal({ value: undefined, done: true });
      expect(snapshot).to.have.ordered.members([a, b]);
      collection.destroy();
    });

    it('should visit an item added while iterating', () => {
      const a = { name: 'a' };
      const b = { name: 'b' };
      const collection = Collection.from([a]);
      const visited = [];
      for (const item of collection) {
        visited.push(item);
        if (item === a) {
          collection.add(b);
        }
      }
      expect(visited).to.have.ordered.members([a, b]);
      collection.destroy();
    });

    it('should end a live iteration, if the collection is cleared', () => {
      const collection = Collection.from([{ name: 'a' }, { name: 'b' }]);
      const iterator = collection[Symbol.iterator]();
      iterator.next();
      collection.clear();
      expect(iterator.next().done).to.be.true;
      collection.destroy();
    });
  });

  describe('getting', () => {
    let collection;
    let array;

    before(() => {
      array = [{ name: 1 }, { name: 2 }];
      collection = Collection.from(array);
    });

    after(() => {
      collection.destroy();
    });

    it('should determine membership', () => {
      expect(collection.has(array[1])).to.be.true;
      expect(collection.has({ name: 1 })).to.be.false;
    });

    describe('by key', () => {
      it('should retrieve an item by its unique key', () => {
        const item = collection.getByKey(2);
        expect(item).to.equal(array[1]);
      });

      it('should return undefined, if the key does not exist in the collection', () => {
        const item = collection.getByKey(3);
        expect(item).to.be.undefined;
      });
    });

    describe('hasKey', () => {
      it('should return whether the key exists', () => {
        expect(collection.hasKey(1)).to.be.true;
        expect(collection.hasKey(3)).to.be.false;
      });
    });

    describe('key values', () => {
      it('should find the key value zero', () => {
        const zero = { id: 0 };
        const keyed = Collection.from([zero], 'id');
        expect(keyed.getByKey(0)).to.equal(zero);
        expect(keyed.hasKey(0)).to.be.true;
        expect(keyed.add({ id: 0 })).to.be.null;
        keyed.destroy();
      });

      it('should distinguish a number from a string key value', () => {
        const one = { id: 1 };
        const keyed = Collection.from([one], 'id');
        expect(keyed.hasKey('1')).to.be.false;
        const oneString = { id: '1' };
        expect(keyed.add(oneString)).to.equal(1);
        expect(keyed.getByKey(1)).to.equal(one);
        expect(keyed.getByKey('1')).to.equal(oneString);
        keyed.destroy();
      });
    });
  });

  describe('adding', () => {
    let item1;

    before(() => {
      item1 = { name: 1 };
    });

    describe('unique', () => {
      let collection;

      beforeEach(() => {
        collection = new Collection();
      });

      afterEach(() => {
        collection.destroy();
      });

      it('should add an item', () => {
        collection.add(item1);
        expect(collection.size).to.equal(1);
      });

      it('should raise the added event with the item', () => {
        const spy = getVcsEventSpy(collection.added, sandbox);
        collection.add(item1);
        expect(spy).to.have.been.calledOnceWithExactly(item1);
      });

      it('should not add an item with the same key', () => {
        collection.add(item1);
        collection.add({ name: 1 });
        expect(collection.size).to.equal(1);
      });

      it('should not add an item without the unique key', () => {
        collection.add({ noName: 1 });
        collection.add(1);
        collection.add(null);
        collection.add(true);
        expect(collection.size).to.equal(0);
      });

      it('should not raise the added event, if the item was not added', () => {
        const spy = getVcsEventSpy(collection.added, sandbox);
        collection.add({ noName: 1 });
        expect(spy).to.not.have.been.called;
      });

      it('should return the index zero for the first item', () => {
        expect(collection.add(item1)).to.equal(0);
      });

      it('should let an added listener inspect the inserted item', () => {
        let current;
        collection.added.addEventListener((item) => {
          current = collection.getByKey(item.name);
        });
        expect(collection.add(item1)).to.equal(0);
        expect(current).to.equal(item1);
      });

      it('should call later listeners and not throw, if the first added listener throws', () => {
        const logError = sandbox.stub(getLogger('VcsEvent'), 'error');
        const later = sandbox.spy();
        collection.added.addEventListener(() => {
          throw new Error('first');
        });
        collection.added.addEventListener(later);
        expect(collection.add(item1)).to.equal(0);
        expect(later).to.have.been.calledOnceWithExactly(item1);
        expect(logError).to.have.been.calledOnce;
        expect(collection.has(item1)).to.be.true;
      });
    });
  });

  describe('removing', () => {
    let collection;
    let array;

    beforeEach(() => {
      array = [{ name: 1 }, { name: 2 }];
      collection = Collection.from(array);
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should remove an item', () => {
      expect(collection.remove(array[0])).to.be.true;
      expect(collection.size).to.equal(1);
    });

    it('should return false, if the item is not part of the collection', () => {
      expect(collection.remove({ name: 5 })).to.be.false;
    });

    it('should not remove another item with the same key', () => {
      const spy = getVcsEventSpy(collection.removed, sandbox);
      expect(collection.remove({ name: 1 })).to.be.false;
      expect(collection.has(array[0])).to.be.true;
      expect(spy).to.not.have.been.called;
    });

    it('should call later listeners and not throw, if the first removed listener throws', () => {
      const logError = sandbox.stub(getLogger('VcsEvent'), 'error');
      const later = sandbox.spy();
      collection.removed.addEventListener(() => {
        throw new Error('first');
      });
      collection.removed.addEventListener(later);
      expect(collection.remove(array[0])).to.be.true;
      expect(later).to.have.been.calledOnceWithExactly(array[0]);
      expect(logError).to.have.been.calledOnce;
    });

    it('should raise the removed event with the removed item', () => {
      const spy = getVcsEventSpy(collection.removed, sandbox);
      collection.remove(array[0]);
      expect(spy).to.have.been.calledOnceWithExactly(array[0]);
    });

    it('should not raise the removed event, if nothing was removed', () => {
      const spy = getVcsEventSpy(collection.removed, sandbox);
      collection.remove({ name: 1 });
      expect(spy).to.not.have.been.called;
    });

    it('should allow the clearing of the collection, calling removed for each item', () => {
      const spy = sandbox.spy();
      const listener = collection.removed.addEventListener((item) => {
        expect(array).to.include(item);
        spy();
      });
      collection.clear();
      listener();
      expect(spy).to.have.been.calledTwice;
      expect(collection.size).to.equal(0);
    });

    it('should raise removed in the original order on clear', () => {
      const spy = sandbox.spy();
      collection.removed.addEventListener(spy);
      collection.clear();
      expect(spy.firstCall).to.have.been.calledWithExactly(array[0]);
      expect(spy.secondCall).to.have.been.calledWithExactly(array[1]);
    });

    it('should detach all items before the first removed notification', () => {
      const sizes = [];
      collection.removed.addEventListener(() => {
        sizes.push(collection.size);
      });
      collection.clear();
      expect(sizes).to.eql(array.map(() => 0));
    });

    it('should be usable after clear', () => {
      collection.clear();
      expect(collection.add(array[0])).to.equal(0);
      expect(collection.size).to.equal(1);
    });
  });

  describe('destroying', () => {
    it('should raise no events', () => {
      const collection = Collection.from([{ name: 1 }]);
      const spy = getVcsEventSpy(collection.removed, sandbox);
      collection.destroy();
      expect(spy).to.not.have.been.called;
      expect(collection.size).to.equal(0);
    });
  });

  describe('setup and teardown of a subclass', () => {
    let collection;
    let item;

    beforeEach(() => {
      collection = new HookedCollection();
      item = { name: 'a' };
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should set up an inserted item before raising added', () => {
      let setUpInListener;
      collection.added.addEventListener((i) => {
        setUpInListener = i.setUp;
      });
      collection.add(item);
      expect(collection.calls).to.deep.equal([['setup', item, true]]);
      expect(setUpInListener).to.be.true;
    });

    it('should not set up a duplicate', () => {
      collection.add(item);
      collection.calls = [];
      expect(collection.add({ name: 'a' })).to.be.null;
      expect(collection.calls).to.be.empty;
    });

    it('should remove and tear down an item, if its setup throws, and raise no event', () => {
      const spy = getVcsEventSpy(collection.added, sandbox);
      collection.failSetup = true;
      expect(() => collection.add(item)).to.throw('setup');
      expect(collection.has(item)).to.be.false;
      expect(collection.calls).to.deep.equal([
        ['setup', item, true],
        ['teardown', item, false],
      ]);
      expect(spy).to.not.have.been.called;
    });

    it('should tear down a removed item after detaching it and before raising removed', () => {
      collection.add(item);
      let setUpInListener;
      collection.removed.addEventListener((i) => {
        setUpInListener = i.setUp;
      });
      collection.calls = [];
      collection.remove(item);
      expect(collection.calls).to.deep.equal([['teardown', item, false]]);
      expect(setUpInListener).to.be.false;
    });

    it('should not tear down an item, which is not a member, even if its key matches', () => {
      collection.add(item);
      collection.calls = [];
      expect(collection.remove({ name: 'a' })).to.be.false;
      expect(collection.calls).to.be.empty;
      expect(item.setUp).to.be.true;
    });

    it('should log an error of the teardown and complete the removal', () => {
      const logError = sandbox.stub(getLogger('Collection'), 'error');
      const spy = getVcsEventSpy(collection.removed, sandbox);
      collection.add(item);
      collection.failTeardown = true;
      expect(collection.remove(item)).to.be.true;
      expect(collection.has(item)).to.be.false;
      expect(spy).to.have.been.calledOnce;
      expect(logError).to.have.been.calledOnce;
    });

    it('should tear down every item on clear, before raising removed', () => {
      const other = { name: 'b' };
      collection.add(item);
      collection.add(other);
      const order = [];
      collection.removed.addEventListener((i) => {
        order.push(['removed', i]);
      });
      collection.calls = [];
      collection.clear();
      expect(collection.calls).to.deep.equal([
        ['teardown', item, false],
        ['teardown', other, false],
      ]);
      expect(order).to.deep.equal([
        ['removed', item],
        ['removed', other],
      ]);
    });

    it('should reject adding the same item again and keep it set up', () => {
      collection.add(item);
      collection.calls = [];
      expect(collection.add(item)).to.be.null;
      expect(collection.size).to.equal(1);
      expect(collection.calls).to.be.empty;
      expect(item.setUp).to.be.true;
    });

    describe('rollback of a failed replacement', () => {
      let replacement;

      beforeEach(() => {
        collection.add(item);
        replacement = { name: 'a' };
        collection.calls = [];
      });

      it('should put the old item back at its position and set it up again', () => {
        const other = { name: 'b' };
        collection.add(other);
        collection.calls = [];
        collection._setupItem = function failReplacementOnly(i) {
          HookedCollection.prototype._setupItem.call(this, i);
          if (i === replacement) {
            throw new Error('setup');
          }
        };
        expect(() => collection._replace(item, replacement, 0)).to.throw(
          'setup',
        );
        expect([...collection]).to.have.ordered.members([item, other]);
        expect(collection.calls).to.deep.equal([
          ['teardown', item, false],
          ['setup', replacement, true],
          ['teardown', replacement, false],
          ['setup', item, true],
        ]);
      });

      it('should throw the error of the replacement and log the error of the second setup', () => {
        const logError = sandbox.stub(getLogger('Collection'), 'error');
        collection.failSetup = true;
        expect(() => collection._replace(item, replacement, 0)).to.throw(
          'setup',
        );
        expect(collection.has(item)).to.be.true;
        expect(collection.has(replacement)).to.be.false;
        expect(logError).to.have.been.calledOnce;
        expect(logError.firstCall.args[0]).to.include('set up the item again');
      });

      it('should throw the original error, even if the second setup throws a different one', () => {
        sandbox.stub(getLogger('Collection'), 'error');
        collection._setupItem = (i) => {
          throw new Error(i === replacement ? 'replacement' : 'restore');
        };
        expect(() => collection._replace(item, replacement, 0)).to.throw(
          'replacement',
        );
      });
    });

    it('should not tear down items on destroy', () => {
      collection.add(item);
      collection.calls = [];
      collection.destroy();
      expect(collection.calls).to.be.empty;
    });
  });
});
