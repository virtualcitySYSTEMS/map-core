/* eslint-disable max-classes-per-file */
import { expect, use } from 'chai';
import chaiAsPromised from 'chai-as-promised';
import sinon, { type SinonSpy, type SinonStub } from 'sinon';
import { getLogger } from '@vcsuite/logger';
import makeOverrideCollection, {
  isOverrideCollection,
  type OverrideCollection,
  type OverrideCollectionItem,
  type ReplacedEvent,
  type RenamedEvent,
} from '../../../src/util/overrideCollection.js';
import Collection from '../../../src/util/collection.js';
import IndexedCollection from '../../../src/util/indexedCollection.js';
import LayerCollection from '../../../src/util/layerCollection.js';
import VcsObject from '../../../src/vcsObject.js';
import type { VcsObjectOptions } from '../../../src/vcsObject.js';
import Layer from '../../../src/layer/layer.js';
import { destroyCollection } from '../../../src/vcsModuleHelpers.js';
import type { TypedConstructorOptions } from '../../../src/classRegistry.js';
import {
  getObjectFromClassRegistry,
  layerClassRegistry,
  moduleIdSymbol,
  type KeptConfig,
} from '../../../index.js';

use(chaiAsPromised);
const uniqueSymbol: unique symbol = Symbol('unique');
const configUniqueKey: unique symbol = Symbol('configUniqueKey');

type TestItem = OverrideCollectionItem & {
  name: string;
  properties?: Record<string, unknown>;
  isDestroyed?: boolean;
  [uniqueSymbol]?: string;
};

type TestCollection = OverrideCollection<
  TestItem,
  Collection<TestItem>,
  VcsObjectOptions
>;

type TestIndexedCollection = OverrideCollection<
  TestItem,
  IndexedCollection<TestItem>,
  VcsObjectOptions
>;

type LayerTestCollection = OverrideCollection<
  Layer,
  Collection<Layer>,
  TypedConstructorOptions
>;

type ConfigItem = {
  id: string;
  [configUniqueKey]?: string;
  [moduleIdSymbol]?: string;
  destroy?: () => void;
};

type ItemConfig = {
  id: string;
  /** for specs of retried configs */
  attempt?: number;
  loadable?: boolean;
};

class ConfigItemConstructor implements ConfigItem {
  id = '';

  [configUniqueKey] = '';
}

function createConfigItem(id: string, destroy?: () => void): ConfigItem {
  return { id, [configUniqueKey]: id, destroy };
}

type ConfigCollection = OverrideCollection<
  ConfigItem,
  IndexedCollection<ConfigItem>,
  ItemConfig
>;

function createConfigCollection(
  deserialize: (config: ItemConfig) => ConfigItem | null = (config) =>
    createConfigItem(config.id),
  ctor?: typeof ConfigItemConstructor,
): ConfigCollection {
  return makeOverrideCollection<
    ConfigItem,
    IndexedCollection<ConfigItem>,
    ItemConfig
  >(new IndexedCollection<ConfigItem>(configUniqueKey), {
    getDynamicModuleId: () => 'dynamicModuleId',
    deserializeItem: deserialize,
    ctor,
  });
}

/**
 * A deserializer, which violates the synchronous contract as an async deserializer of JavaScript would: by returning a
 * promise. The collection must treat it as a failed deserialization.
 */
function returningPromise(
  deserialize: (config: ItemConfig) => Promise<ConfigItem | null>,
): (config: ItemConfig) => ConfigItem | null {
  return deserialize as unknown as (config: ItemConfig) => ConfigItem | null;
}

/**
 * Lets promise callbacks run, for example those handling the late result of a deserializer returning a promise.
 */
function flushPromises(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Keyed by `id`, which the config stores under the same name, as renameItem requires.
 */
function createRenameCollection(
  deserialize: (config: ItemConfig) => ConfigItem | null = (config) =>
    createConfigItem(config.id),
): ConfigCollection {
  return makeOverrideCollection<
    ConfigItem,
    IndexedCollection<ConfigItem>,
    ItemConfig
  >(new IndexedCollection<ConfigItem>('id'), {
    getDynamicModuleId: () => 'dynamicModuleId',
    serializeItem: (item) => ({ id: item.id }),
    deserializeItem: deserialize,
  });
}

function makeTestCollection<C extends Collection<TestItem>>(
  collection: C,
  getDynamicModuleId: () => string,
  serializeItem?: (
    item: TestItem,
  ) => VcsObjectOptions & { [moduleIdSymbol]?: string },
  deserializeItem?: (item: VcsObjectOptions) => TestItem | null,
): OverrideCollection<TestItem, C, VcsObjectOptions> {
  return makeOverrideCollection<TestItem, C, VcsObjectOptions>(collection, {
    getDynamicModuleId,
    serializeItem,
    deserializeItem,
  });
}

/**
 * replaceConfig, renameItem and createItem must throw, not return a rejecting promise.
 */
function getError(replace: () => unknown): Error {
  try {
    replace();
  } catch (error) {
    if (error instanceof Error) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected replaceConfig to throw');
}

function itemLabel(item: ConfigItem): string {
  return `${item.id}:${String(item[moduleIdSymbol])}`;
}

const neighbourOrderAfterRename = [
  'before:dynamicModuleId',
  'old:inheritedModule',
  'new:dynamicModuleId',
  'after:dynamicModuleId',
];

/**
 * Renames old -> new in [before, old (shadowing an inherited old), after] and returns the resulting order.
 */
function renameBetweenNeighbours(collection: ConfigCollection): string[] {
  collection.add(createConfigItem('before'));
  const inherited = createConfigItem('old');
  inherited[moduleIdSymbol] = 'inheritedModule';
  collection.add(inherited);
  collection.add(createConfigItem('after'));
  const existing = createConfigItem('old');
  existing[moduleIdSymbol] = 'dynamicModuleId';
  collection.override(existing);

  collection.renameItem(existing, 'new');
  return [...collection].map(itemLabel);
}

/**
 * Records removed, added, replaced and renamed events in the order they are raised.
 */
function recordEvents(collection: ConfigCollection): string[] {
  const events: string[] = [];
  collection.removed.addEventListener((item) => {
    events.push(`removed ${itemLabel(item)}`);
  });
  collection.added.addEventListener((item) => {
    events.push(`added ${itemLabel(item)}`);
  });
  collection.replaced.addEventListener(({ new: item }) => {
    events.push(`replaced ${itemLabel(item)}`);
  });
  collection.renamed.addEventListener(({ oldKey, newKey }) => {
    events.push(`renamed ${oldKey} ${newKey}`);
  });
  return events;
}

function getReplacementEvent(
  event: ReplacedEvent<TestItem> | null,
): ReplacedEvent<TestItem> {
  if (!event) {
    throw new Error('Expected a replacement event');
  }
  return event;
}

/**
 * The configs of a module, which are not loaded, without their ids and reasons.
 */
function getNotLoadedConfigs<S>(
  collection: {
    keptConfigs: { getEntries(moduleId: string): KeptConfig<S>[] };
  },
  moduleId: string,
): S[] {
  return collection.keptConfigs
    .getEntries(moduleId)
    .map(({ config }) => config);
}

function serializeTestItem(
  item: TestItem,
): object & { [moduleIdSymbol]?: string } {
  if (!item.toJSON) {
    throw new Error('Expected a serializable item');
  }
  return item.toJSON();
}

describe('override collections', () => {
  const getModuleId = (): string => 'dynamicModuleId';

  describe('making an override collection', () => {
    it('should make an override collection out of a collection', () => {
      const collection = makeOverrideCollection<
        TestItem,
        Collection<TestItem>,
        TestItem
      >(new Collection<TestItem>(), { getDynamicModuleId: getModuleId });
      expect(collection).to.have.property('override');
      expect(collection).to.have.property('replaced');
      expect(isOverrideCollection(collection)).to.be.true;
      expect(collection).not.to.have.property('shadowMap');
      expect(collection).to.have.property('parseItems');
      expect(collection).to.have.property('removeModule');
    });

    it('should throw an error, when trying to make a colleciton an override collection twice', () => {
      const collection = makeOverrideCollection<
        TestItem,
        Collection<TestItem>,
        TestItem
      >(new Collection<TestItem>(), { getDynamicModuleId: getModuleId });
      expect(() =>
        makeOverrideCollection<TestItem, Collection<TestItem>, TestItem>(
          collection,
          { getDynamicModuleId: getModuleId },
        ),
      ).to.throw(Error);
    });
  });

  describe('the position of an item in a plain collection', () => {
    let collection: OverrideCollection<
      ConfigItem,
      Collection<ConfigItem>,
      ConfigItem
    >;

    const liveIds = (): string[] => [...collection].map(({ id }) => id);
    const savedIds = (moduleId = getModuleId()): string[] =>
      collection.serializeModule(moduleId).map(({ id }) => id);

    beforeEach(() => {
      collection = makeOverrideCollection<
        ConfigItem,
        Collection<ConfigItem>,
        ConfigItem
      >(new Collection<ConfigItem>('id'), { getDynamicModuleId: getModuleId });
      collection.parseItems(
        [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
        getModuleId(),
      );
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should keep the position of the source when replacing it from a config', () => {
      collection.replaceConfig(collection.getByKey('b')!, { id: 'b' });
      expect(liveIds()).to.have.ordered.members(['a', 'b', 'c']);
      expect(savedIds()).to.have.ordered.members(['a', 'b', 'c']);
    });

    it('should keep the position of the source when renaming it', () => {
      collection.renameItem(collection.getByKey('b')!, 'b2');
      expect(liveIds()).to.have.ordered.members(['a', 'b2', 'c']);
      expect(savedIds()).to.have.ordered.members(['a', 'b2', 'c']);
    });

    it('should put an override at the position of the item it shadows', () => {
      collection.parseItems([{ id: 'd' }, { id: 'b' }], 'other');
      expect(liveIds()).to.have.ordered.members(['a', 'b', 'c', 'd']);
      expect(savedIds()).to.have.ordered.members(['a', 'b', 'c']);
      expect(savedIds('other')).to.have.ordered.members(['b', 'd']);
    });

    it('should restore a shadow at the position of the removed override', () => {
      collection.parseItems([{ id: 'b' }], 'other');
      collection.removeModule('other');
      expect(liveIds()).to.have.ordered.members(['a', 'b', 'c']);
      expect(savedIds()).to.have.ordered.members(['a', 'b', 'c']);
    });
  });

  describe('replacing an item from config', () => {
    let collection: ConfigCollection;

    afterEach(() => {
      collection?.destroy();
    });

    describe('between neighbours', () => {
      let existing: ConfigItem;
      let replacement: ConfigItem;
      let addedItem: ConfigItem | undefined;

      beforeEach(() => {
        collection = createConfigCollection();
        const beforeItem = createConfigItem('before');
        existing = createConfigItem('old');
        const afterItem = createConfigItem('after');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(beforeItem);
        collection.add(existing);
        collection.add(afterItem);
        collection.added.addEventListener((item) => {
          addedItem = item;
        });

        replacement = collection.replaceConfig(existing, {
          id: 'old',
        });
      });

      it('replaces the item under its key', () => {
        expect(collection.getByKey('old')).to.equal(replacement);
      });

      it('preserves the source item ownership', () => {
        expect(replacement[moduleIdSymbol]).to.equal('dynamicModuleId');
      });

      it('keeps the replacement at the source index', () => {
        expect(collection.get(1)).to.equal(replacement);
      });

      it('removes the source item', () => {
        expect(collection.has(existing)).to.be.false;
      });

      it('emits added for the replacement', () => {
        expect(addedItem).to.equal(replacement);
      });
    });

    describe('with a synchronously deserialized replacement', () => {
      let existing: ConfigItem;
      let result: unknown;

      beforeEach(() => {
        collection = createConfigCollection();
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        result = collection.replaceConfig(existing, { id: 'old' });
      });

      it('returns the replacement, not a promise', () => {
        expect(result).to.not.be.an.instanceOf(Promise);
        expect(result).to.equal(collection.getByKey('old'));
      });

      it('removes the source item before returning', () => {
        expect(collection.has(existing)).to.be.false;
      });
    });

    describe('destroying the source item', () => {
      let existing: ConfigItem;
      let sourceDestroyed: number;

      beforeEach(() => {
        sourceDestroyed = 0;
        existing = createConfigItem('old', (): void => {
          sourceDestroyed += 1;
        });
        existing[moduleIdSymbol] = 'dynamicModuleId';
      });

      it('destroys the source after replaced is raised and before the replacement is added', () => {
        collection = createConfigCollection();
        collection.add(existing);
        let destroyedOnReplaced: number | undefined;
        let destroyedOnAdded: number | undefined;
        collection.replaced.addEventListener(() => {
          destroyedOnReplaced = sourceDestroyed;
        });
        collection.added.addEventListener(() => {
          destroyedOnAdded = sourceDestroyed;
        });
        collection.replaceConfig(existing, { id: 'old' });
        expect(destroyedOnReplaced).to.equal(0);
        expect(destroyedOnAdded).to.equal(1);
        expect(sourceDestroyed).to.equal(1);
      });

      it('does not destroy the source, if the replacement cannot be deserialized', () => {
        collection = createConfigCollection(() => null);
        collection.add(existing);
        getError(() => collection.replaceConfig(existing, { id: 'old' }));
        expect(collection.has(existing)).to.be.true;
        expect(sourceDestroyed).to.equal(0);
      });

      it('does not destroy the live source when a promise resolves to it', async () => {
        collection = createConfigCollection(
          returningPromise(() => Promise.resolve(existing)),
        );
        collection.add(existing);
        expect(() =>
          collection.replaceConfig(existing, { id: 'old' }),
        ).to.throw('Could not deserialize');
        await flushPromises();
        expect(collection.getByKey('old')).to.equal(existing);
        expect(sourceDestroyed).to.equal(0);
      });

      it('does not destroy the source a second time, if a replaced listener destroyed it', () => {
        const vcsCollection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        const source = new VcsObject({ name: 'foo' });
        source[moduleIdSymbol] = 'dynamicModuleId';
        vcsCollection.add(source);
        const destroy = sinon.spy(source, 'destroy');
        vcsCollection.replaced.addEventListener(({ old }) => {
          old.destroy?.();
        });
        vcsCollection.replaceConfig(source, { name: 'foo' });
        expect(destroy).to.have.been.calledOnce;
        destroyCollection(vcsCollection);
      });
    });

    describe('events of a replacement under the unchanged key', () => {
      let events: string[];

      beforeEach(() => {
        collection = createConfigCollection();
        const existing = createConfigItem('same');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        events = recordEvents(collection);
        collection.replaceConfig(existing, { id: 'same' });
      });

      it('raises replaced and added, but not removed', () => {
        expect(events).to.have.ordered.members([
          'replaced same:dynamicModuleId',
          'added same:dynamicModuleId',
        ]);
      });
    });

    describe('when the config changes the unique key', () => {
      let existing: ConfigItem;
      let error: Error;
      let replacementDestroyed = false;

      beforeEach(() => {
        collection = createConfigCollection((config): ConfigItem =>
          createConfigItem(config.id, (): void => {
            replacementDestroyed = true;
          }),
        );
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        error = getError(() =>
          collection.replaceConfig(existing, { id: 'new' }),
        );
      });

      it('rejects and points to renameItem', () => {
        expect(error.message).to.include('renameItem');
      });

      it('keeps the source item', () => {
        expect(collection.getByKey('old')).to.equal(existing);
        expect(collection.hasKey('new')).to.be.false;
      });

      it('destroys the replacement', () => {
        expect(replacementDestroyed).to.be.true;
      });
    });

    describe('when replacing an item that shadows an inherited item under the unchanged key', () => {
      beforeEach(() => {
        const syncCollection = createConfigCollection();
        collection = syncCollection;
        const inherited = createConfigItem('same');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        const existing = createConfigItem('same');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.override(existing);

        const replacement = syncCollection.replaceConfig(existing, {
          id: 'same',
        });
        collection.remove(replacement);
      });

      it('keeps the shadow, so removing the replacement restores the inherited item', () => {
        expect(collection.getByKey('same')?.[moduleIdSymbol]).to.equal(
          'inheritedModule',
        );
        expect(collection.getShadowedItems('inheritedModule')).to.be.empty;
      });
    });

    describe('when the deserializer returns a promise', () => {
      let existing: ConfigItem;
      let error: Error;
      let addedSpy: SinonSpy;
      let replacedSpy: SinonSpy;
      let lateItemDestroyed: boolean;

      beforeEach(async () => {
        lateItemDestroyed = false;
        collection = createConfigCollection(
          returningPromise((config) =>
            Promise.resolve(
              createConfigItem(config.id, () => {
                lateItemDestroyed = true;
              }),
            ),
          ),
        );
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        addedSpy = sinon.spy();
        replacedSpy = sinon.spy();
        collection.added.addEventListener(addedSpy);
        collection.replaced.addEventListener(replacedSpy);
        error = getError(() =>
          collection.replaceConfig(existing, { id: 'old' }),
        );
        await flushPromises();
      });

      it('throws right away without changing the source item', () => {
        expect(error.message).to.include('Could not deserialize');
        expect(collection.getByKey('old')).to.equal(existing);
        expect([...collection]).to.have.members([existing]);
        expect(addedSpy).to.not.have.been.called;
        expect(replacedSpy).to.not.have.been.called;
      });

      it('destroys the item the promise resolves to later, without adding it', () => {
        expect(lateItemDestroyed).to.be.true;
        expect([...collection]).to.have.members([existing]);
      });
    });

    describe('when the deserializer returns null', () => {
      let existing: ConfigItem;
      let error: Error;

      beforeEach(() => {
        collection = createConfigCollection(() => null);
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        error = getError(() =>
          collection.replaceConfig(existing, { id: 'old' }),
        );
      });

      it('rejects without changing the source item', () => {
        expect(error.message).to.include('Could not deserialize');
        expect(collection.has(existing)).to.be.true;
      });
    });

    describe('when deserialization returns an instance of the wrong constructor', () => {
      let existing: ConfigItem;
      let error: Error;
      let replacementDestroyed = false;

      beforeEach(() => {
        collection = createConfigCollection(
          (config) =>
            createConfigItem(config.id, (): void => {
              replacementDestroyed = true;
            }),
          ConfigItemConstructor,
        );
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        error = getError(() =>
          collection.replaceConfig(existing, { id: 'old' }),
        );
      });

      it('rejects and destroys the invalid deserialized item', () => {
        expect(error.message).to.include('Could not deserialize');
        expect(replacementDestroyed).to.be.true;
        expect(collection.has(existing)).to.be.true;
      });
    });

    describe('when the source item is not owned by the active dynamic module', () => {
      let existing: ConfigItem;
      let error: Error;
      let replacementDestroyed = false;

      beforeEach(() => {
        collection = createConfigCollection((config): ConfigItem =>
          createConfigItem(config.id, (): void => {
            replacementDestroyed = true;
          }),
        );
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'inheritedModule';
        collection.add(existing);
        error = getError(() =>
          collection.replaceConfig(existing, { id: 'old' }),
        );
      });

      it('rejects before constructing a replacement', () => {
        expect(error.message).to.include(
          'not owned by the active dynamic module',
        );
        expect(replacementDestroyed).to.be.false;
        expect(collection.has(existing)).to.be.true;
      });
    });

    describe('when the replacement has no unique-key value', () => {
      let existing: ConfigItem;
      let error: Error;
      let replacementDestroyed = false;

      beforeEach(() => {
        collection = createConfigCollection(() => ({
          id: 'old',
          destroy: (): void => {
            replacementDestroyed = true;
          },
        }));
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        error = getError(() =>
          collection.replaceConfig(existing, { id: 'old' }),
        );
      });

      it('rejects and destroys the replacement', () => {
        expect(error.message).to.include('no value for unique key');
        expect(replacementDestroyed).to.be.true;
        expect(collection.has(existing)).to.be.true;
      });
    });

    describe('when a replaced listener throws', () => {
      let existing: ConfigItem;
      let replacement: ConfigItem;
      let laterListener: SinonSpy;
      let logError: SinonStub;

      beforeEach(() => {
        logError = sinon.stub(getLogger('VcsEvent'), 'error');
        collection = createConfigCollection();
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        collection.replaced.addEventListener(() => {
          throw new Error('listener');
        });
        laterListener = sinon.spy();
        collection.replaced.addEventListener(laterListener);
        replacement = collection.replaceConfig(existing, { id: 'old' });
      });

      afterEach(() => {
        logError.restore();
      });

      it('adds the replacement under the key', () => {
        expect(collection.getByKey('old')).to.equal(replacement);
      });

      it('calls the later listeners', () => {
        expect(laterListener).to.have.been.calledOnce;
      });

      it('logs the error', () => {
        expect(logError).to.have.been.calledOnce;
      });
    });
  });

  describe('renaming an item', () => {
    let collection: ConfigCollection;

    afterEach(() => {
      collection?.destroy();
    });

    describe('with a synchronous deserializer', () => {
      let existing: ConfigItem;
      let result: unknown;
      let renamedEvent: RenamedEvent<ConfigItem> | undefined;

      beforeEach(() => {
        collection = createRenameCollection();
        collection.add(createConfigItem('before'));
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        collection.add(createConfigItem('after'));
        collection.renamed.addEventListener((event) => {
          renamedEvent = event;
        });
        result = collection.renameItem(existing, 'new');
      });

      it('returns the replacement under the new key, not a promise', () => {
        expect(result).to.not.be.an.instanceOf(Promise);
        expect(result).to.equal(collection.getByKey('new'));
      });

      it('preserves the source item ownership', () => {
        expect(collection.getByKey('new')?.[moduleIdSymbol]).to.equal(
          'dynamicModuleId',
        );
      });

      it('keeps the replacement at the source index', () => {
        expect(collection.get(1)).to.equal(result);
      });

      it('removes the source item', () => {
        expect(collection.has(existing)).to.be.false;
        expect(collection.hasKey('old')).to.be.false;
      });

      it('raises renamed with both items and keys', () => {
        expect(renamedEvent?.old).to.equal(existing);
        expect(renamedEvent?.new).to.equal(result);
        expect(renamedEvent?.oldKey).to.equal('old');
        expect(renamedEvent?.newKey).to.equal('new');
      });
    });

    describe('destroying the source item', () => {
      let existing: ConfigItem;
      let sourceDestroyed: number;

      beforeEach(() => {
        sourceDestroyed = 0;
        existing = createConfigItem('old', (): void => {
          sourceDestroyed += 1;
        });
        existing[moduleIdSymbol] = 'dynamicModuleId';
      });

      it('destroys the source after renamed and removed are raised', () => {
        collection = createRenameCollection();
        collection.add(existing);
        let destroyedOnRemoved: number | undefined;
        let destroyedOnRenamed: number | undefined;
        collection.removed.addEventListener(() => {
          destroyedOnRemoved = sourceDestroyed;
        });
        collection.renamed.addEventListener(() => {
          destroyedOnRenamed = sourceDestroyed;
        });
        collection.renameItem(existing, 'new');
        expect(destroyedOnRenamed).to.equal(0);
        expect(destroyedOnRemoved).to.equal(0);
        expect(sourceDestroyed).to.equal(1);
      });

      it('does not destroy the source, if the target key belongs to the active dynamic module', () => {
        collection = createRenameCollection();
        collection.add(existing);
        const collision = createConfigItem('taken');
        collision[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(collision);
        getError(() => collection.renameItem(existing, 'taken'));
        expect(collection.has(existing)).to.be.true;
        expect(sourceDestroyed).to.equal(0);
      });
    });

    describe('without a shadow', () => {
      let existing: ConfigItem;
      let replacement: ConfigItem;
      let removedItem: ConfigItem | undefined;
      let addedItem: ConfigItem | undefined;

      beforeEach(() => {
        collection = createRenameCollection();
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        collection.removed.addEventListener((item) => {
          removedItem = item;
        });
        collection.added.addEventListener((item) => {
          addedItem = item;
        });
        replacement = collection.renameItem(existing, 'new');
      });

      it('returns the replacement under the new key', () => {
        expect(collection.getByKey('new')).to.equal(replacement);
        expect(collection.has(existing)).to.be.false;
      });

      it('emits removed for the source item and added for the replacement', () => {
        expect(removedItem).to.equal(existing);
        expect(addedItem).to.equal(replacement);
      });
    });

    describe('events of a rename away from a key with a shadow', () => {
      let events: string[];

      beforeEach(() => {
        collection = createRenameCollection();
        const inherited = createConfigItem('old');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        const existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.override(existing);
        events = recordEvents(collection);
        collection.renameItem(existing, 'new');
      });

      it('raises added, renamed and removed, then restores the shadow', () => {
        expect(events).to.have.ordered.members([
          'added new:dynamicModuleId',
          'renamed old new',
          'removed old:dynamicModuleId',
          'added old:inheritedModule',
        ]);
      });
    });

    describe('when renaming onto an inherited key and removing the dynamic module afterwards', () => {
      let inheritedSerialized: string[];
      let dynamicSerialized: string[];

      beforeEach(() => {
        collection = createRenameCollection();
        const inherited = createConfigItem('target');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        const existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);

        collection.renameItem(existing, 'target');
        inheritedSerialized = collection
          .serializeModule('inheritedModule')
          .map((c) => c.id);
        dynamicSerialized = collection
          .serializeModule('dynamicModuleId')
          .map((c) => c.id);
        collection.removeModule('dynamicModuleId');
      });

      it('serializes the inherited item from its shadow', () => {
        expect(inheritedSerialized).to.have.members(['target']);
      });

      it('serializes the renamed item for the dynamic module', () => {
        expect(dynamicSerialized).to.have.members(['target']);
      });

      it('restores the inherited item', () => {
        expect(collection.getByKey('target')?.[moduleIdSymbol]).to.equal(
          'inheritedModule',
        );
      });

      it('leaves no shadow behind', () => {
        expect(collection.getShadowedItems('inheritedModule')).to.be.empty;
      });
    });

    describe('when renaming between neighbours', () => {
      let order: string[];

      beforeEach(() => {
        collection = createRenameCollection();
        order = renameBetweenNeighbours(collection);
      });

      it('places the replacement after the restored shadow', () => {
        expect(order).to.have.ordered.members(neighbourOrderAfterRename);
      });
    });

    describe('when the replacement is inserted before the source', () => {
      let layers: OverrideCollection<
        Layer,
        LayerCollection,
        TypedConstructorOptions
      >;

      beforeEach(() => {
        // serializes the zIndex of the layer, not its local z index: the replacement is inserted by zIndex 0
        layers = makeOverrideCollection<
          Layer,
          LayerCollection,
          TypedConstructorOptions
        >(new LayerCollection(), {
          getDynamicModuleId: () => 'dynamicModuleId',
          deserializeItem: getObjectFromClassRegistry.bind(
            null,
            layerClassRegistry,
          ),
          ctor: Layer,
        });
        const addLayer = (name: string, zIndex: number): Layer => {
          const layer = new Layer({ name, zIndex });
          layer[moduleIdSymbol] = 'dynamicModuleId';
          layers.add(layer);
          return layer;
        };
        addLayer('a', 0);
        addLayer('b', 10);
        addLayer('d', 20);
        const c = addLayer('c', 0);
        // raises the local z index of c to 10
        layers.moveTo(c, 2);
      });

      afterEach(() => {
        destroyCollection(layers);
      });

      it('places the replacement at the position of the source', () => {
        layers.renameItem(layers.getByKey('c')!, 'renamed');
        expect([...layers].map((l) => l.name)).to.have.ordered.members([
          'a',
          'b',
          'renamed',
          'd',
        ]);
      });
    });

    describe('when renaming away from a key with a shadow', () => {
      let existing: ConfigItem;
      let replacement: ConfigItem;
      let reincarnation: ConfigItem | undefined;

      beforeEach(() => {
        collection = createRenameCollection();
        const inherited = createConfigItem('old');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.override(existing);

        replacement = collection.renameItem(existing, 'new');
        reincarnation = collection.getByKey('old');
      });

      it('reincarnates the shadowed item at the old key', () => {
        expect(reincarnation).to.not.be.undefined;
        expect(reincarnation).to.not.equal(existing);
        expect(reincarnation?.[moduleIdSymbol]).to.equal('inheritedModule');
      });

      it('removes the old-key shadow entry', () => {
        expect(collection.getShadowedItems('inheritedModule')).to.be.empty;
      });

      it('restores the shadow at the source index', () => {
        expect(collection.get(0)).to.equal(reincarnation);
      });

      it('places the replacement after the restored shadow', () => {
        expect(collection.get(1)).to.equal(replacement);
      });
    });

    describe('when renaming onto an inherited item', () => {
      let existing: ConfigItem;
      let replacement: ConfigItem;
      let reincarnation: ConfigItem | undefined;
      let inherited: ConfigItem;
      let replacementEvent: { old: ConfigItem; new: ConfigItem } | undefined;
      let removedItem: ConfigItem | undefined;
      let addedItem: ConfigItem | undefined;

      beforeEach(() => {
        collection = createRenameCollection();
        const sourceShadow = createConfigItem('old');
        sourceShadow[moduleIdSymbol] = 'sourceModule';
        collection.add(sourceShadow);
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.override(existing);
        inherited = createConfigItem('taken');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        collection.replaced.addEventListener((event) => {
          replacementEvent = event;
        });
        collection.removed.addEventListener((item) => {
          removedItem = item;
        });
        collection.added.addEventListener((item) => {
          if (item[moduleIdSymbol] === 'dynamicModuleId') {
            addedItem = item;
          }
        });

        replacement = collection.renameItem(existing, 'taken');
        reincarnation = collection.getByKey('old');
      });

      it('uses override to replace the inherited target', () => {
        expect(collection.getByKey('taken')).to.equal(replacement);
        expect(collection.has(inherited)).to.be.false;
        expect(replacement[moduleIdSymbol]).to.equal('dynamicModuleId');
      });

      it('saves the inherited target as a shadow', () => {
        expect(
          collection.getShadowedItems('inheritedModule').map((s) => s.key),
        ).to.eql(['taken']);
      });

      it('reincarnates the source item shadow at its old key', () => {
        expect(reincarnation).to.not.be.undefined;
        expect(reincarnation?.[moduleIdSymbol]).to.equal('sourceModule');
        expect(collection.getShadowedItems('sourceModule')).to.be.empty;
      });

      it('emits removal and addition for the renamed source', () => {
        expect(removedItem).to.equal(existing);
        expect(addedItem).to.equal(replacement);
      });

      it('reports the inherited target in the replaced event', () => {
        expect(replacementEvent?.old).to.equal(inherited);
        expect(replacementEvent?.new).to.equal(replacement);
      });
    });

    describe('when renaming onto an inherited item before the source', () => {
      it('places the replacement at the position of the inherited target, not of the source', () => {
        collection = createRenameCollection();
        const inherited = createConfigItem('taken');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        collection.add(createConfigItem('between'));
        const existing = createConfigItem('old');
        collection.add(existing);

        collection.renameItem(existing, 'taken');
        expect([...collection].map(itemLabel)).to.have.ordered.members([
          'taken:dynamicModuleId',
          'between:dynamicModuleId',
        ]);
      });
    });

    describe('when the key is unchanged', () => {
      let existing: ConfigItem;
      let error: Error;

      beforeEach(() => {
        collection = createRenameCollection();
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        error = getError(() => collection.renameItem(existing, 'old'));
      });

      it('rejects without changing the source item', () => {
        expect(error.message).to.include('already has the key');
        expect(collection.getByKey('old')).to.equal(existing);
      });
    });

    describe('when the deserializer does not use the new key', () => {
      let existing: ConfigItem;
      let error: Error;
      let replacementDestroyed = false;

      beforeEach(() => {
        collection = createRenameCollection((): ConfigItem =>
          createConfigItem('other', (): void => {
            replacementDestroyed = true;
          }),
        );
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        error = getError(() => collection.renameItem(existing, 'new'));
      });

      it('rejects and destroys the replacement', () => {
        expect(error.message).to.include('"other"');
        expect(replacementDestroyed).to.be.true;
        expect(collection.getByKey('old')).to.equal(existing);
        expect(collection.hasKey('other')).to.be.false;
      });
    });

    describe('when the source item is not owned by the active dynamic module', () => {
      let existing: ConfigItem;
      let error: Error;
      let replacementDestroyed = false;

      beforeEach(() => {
        collection = createRenameCollection((config): ConfigItem =>
          createConfigItem(config.id, (): void => {
            replacementDestroyed = true;
          }),
        );
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'inheritedModule';
        collection.add(existing);
        error = getError(() => collection.renameItem(existing, 'new'));
      });

      it('rejects before constructing a replacement', () => {
        expect(error.message).to.include(
          'not owned by the active dynamic module',
        );
        expect(replacementDestroyed).to.be.false;
        expect(collection.getByKey('old')).to.equal(existing);
      });
    });

    describe('when the deserializer returns a promise', () => {
      let existing: ConfigItem;
      let error: Error;
      let events: string[];

      beforeEach(() => {
        collection = createRenameCollection(
          returningPromise((config) =>
            Promise.resolve(createConfigItem(config.id)),
          ),
        );
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        events = recordEvents(collection);
        error = getError(() => collection.renameItem(existing, 'new'));
      });

      it('throws right away without changing the collection', () => {
        expect(error.message).to.include('Could not deserialize');
        expect([...collection]).to.have.members([existing]);
        expect(collection.hasKey('new')).to.be.false;
        expect(events).to.be.empty;
      });
    });

    describe('when the target key belongs to the active dynamic module', () => {
      let existing: ConfigItem;
      let collision: ConfigItem;
      let error: Error;
      let replacementDestroyed = false;

      beforeEach(() => {
        collection = createRenameCollection((config): ConfigItem =>
          createConfigItem(config.id, (): void => {
            replacementDestroyed = true;
          }),
        );
        existing = createConfigItem('old');
        collision = createConfigItem('taken');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collision[moduleIdSymbol] = 'dynamicModuleId';
        collection.add(existing);
        collection.add(collision);
        error = getError(() => collection.renameItem(existing, 'taken'));
      });

      it('rejects the collision without changing either collection item', () => {
        expect(error.message).to.include('old');
        expect(error.message).to.include('taken');
        expect(error.message).to.include('active dynamic module');
        expect(collection.has(existing)).to.be.true;
        expect(collection.has(collision)).to.be.true;
        expect(replacementDestroyed).to.be.false;
      });
    });

    describe('when a removed listener throws during a rename', () => {
      let existing: ConfigItem;
      let thrown: unknown;
      let returned: ConfigItem | undefined;
      let logError: SinonStub;

      beforeEach(() => {
        // listeners are called safely: the event logs the error of a listener
        logError = sinon.stub(getLogger('VcsEvent'), 'error');
        collection = createRenameCollection();
        const inherited = createConfigItem('old');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        collection.override(existing);
        collection.removed.addEventListener(() => {
          throw new Error('listener');
        });
        thrown = undefined;
        returned = undefined;
        try {
          returned = collection.renameItem(existing, 'new');
        } catch (error) {
          thrown = error;
        }
      });

      afterEach(() => {
        logError.restore();
      });

      it('does not throw, but logs the error: the rename happened', () => {
        expect(thrown).to.be.undefined;
        expect(logError).to.have.been.calledOnce;
      });

      it('returns the replacement, which is at the new key', () => {
        expect(returned).to.exist;
        expect(collection.getByKey('new')).to.equal(returned);
        expect(returned).to.have.property(moduleIdSymbol, 'dynamicModuleId');
      });

      it('restores the shadow at the old key', () => {
        expect(collection.getByKey('old')).to.have.property(
          moduleIdSymbol,
          'inheritedModule',
        );
      });
    });

    describe('when keys can be numbers or strings', () => {
      type Point = { id: number | string; label: string };
      const point = { id: 42, label: 'numeric' };
      const other = { id: '42', label: 'text' };
      let points: OverrideCollection<Point>;

      beforeEach(() => {
        points = makeOverrideCollection<Point>(new Collection<Point>('id'), {
          getDynamicModuleId: () => 'workspace',
        });
        points.parseItems([point, other], 'workspace');
      });

      afterEach(() => {
        points.destroy();
      });

      it('looks up each serialized item by its original key', () => {
        expect(points.getSerializedByKey(42)).to.deep.equal(point);
        expect(points.getSerializedByKey('42')).to.deep.equal(other);
      });

      it('rejects a numeric source key without changing items or raising events', () => {
        const source = points.getByKey(42)!;
        const changed = sinon.spy();
        points.added.addEventListener(changed);
        points.removed.addEventListener(changed);
        points.renamed.addEventListener(changed);

        expect(() => points.renameItem(source, 'home')).to.throw(
          TypeError,
          'string',
        );
        expect(changed).not.to.have.been.called;
        expect(points.getByKey(42)).to.equal(source);
        expect(points.serializeModule('workspace')).to.deep.equal([
          point,
          other,
        ]);
      });
    });

    describe('when the new key is empty', () => {
      // VcsObject creates a UUID for an empty name: the empty key is rejected before the key of the replacement is
      // compared
      let layers: OverrideCollection<
        Layer,
        LayerCollection,
        TypedConstructorOptions
      >;
      let source: Layer;

      beforeEach(() => {
        layers = makeOverrideCollection<
          Layer,
          LayerCollection,
          TypedConstructorOptions
        >(new LayerCollection(), {
          getDynamicModuleId: () => 'dynamicModuleId',
          deserializeItem: getObjectFromClassRegistry.bind(
            null,
            layerClassRegistry,
          ),
          ctor: Layer,
        });
        source = new Layer({ name: 'old' });
        source[moduleIdSymbol] = 'dynamicModuleId';
        layers.add(source);
      });

      afterEach(() => {
        destroyCollection(layers);
      });

      function expectRejected(key: string | null | undefined): void {
        const error = getError(() => layers.renameItem(source, key as string));
        expect(error.message).to.include('the new key is empty');
        expect([...layers]).to.have.ordered.members([source]);
        expect(source.isDestroyed).to.be.false;
      }

      it('rejects an empty string and keeps the source', () => {
        expectRejected('');
      });

      it('rejects null and keeps the source', () => {
        expectRejected(null);
      });

      it('rejects undefined and keeps the source', () => {
        expectRejected(undefined);
      });
    });
  });

  describe('creating an item from config', () => {
    let collection: ConfigCollection | undefined;

    afterEach(() => {
      collection?.destroy();
      collection = undefined;
    });

    describe('with a synchronous deserializer', () => {
      let added: ConfigItem[];
      let item: ConfigItem;

      beforeEach(() => {
        const syncCollection = createConfigCollection();
        collection = syncCollection;
        added = [];
        syncCollection.added.addEventListener((addedItem) => {
          added.push(addedItem);
        });
        item = syncCollection.deserializeItem({ id: 'new' });
      });

      it('returns the deserialized item', () => {
        expect(item[configUniqueKey]).to.equal('new');
      });

      it('does not add the item to the collection', () => {
        expect(collection!.has(item)).to.be.false;
        expect(collection!.hasKey('new')).to.be.false;
        expect(added).to.be.empty;
      });

      it('does not assign a module', () => {
        expect(item[moduleIdSymbol]).to.be.undefined;
      });
    });

    it('throws if the config cannot be deserialized', () => {
      const syncCollection = createConfigCollection(() => null);
      collection = syncCollection;
      const error = getError(() =>
        syncCollection.deserializeItem({ id: 'new' }),
      );
      expect(error.message).to.equal('Could not deserialize item');
    });

    it('throws and destroys the item if it is not an instance of the constructor', () => {
      let destroyed = false;
      const syncCollection = createConfigCollection(
        (config) =>
          createConfigItem(config.id, () => {
            destroyed = true;
          }),
        ConfigItemConstructor,
      );
      collection = syncCollection;
      getError(() => syncCollection.deserializeItem({ id: 'new' }));
      expect(destroyed).to.be.true;
    });

    describe('with a deserializer returning a promise', () => {
      let errorStub: SinonStub;

      beforeEach(() => {
        errorStub = sinon.stub(getLogger('OverrideCollection'), 'error');
      });

      afterEach(() => {
        errorStub.restore();
      });

      it('throws right away and logs the contract violation', () => {
        const promiseCollection = createConfigCollection(
          returningPromise((config) =>
            Promise.resolve(createConfigItem(config.id)),
          ),
        );
        collection = promiseCollection;
        const error = getError(() =>
          promiseCollection.deserializeItem({ id: 'new' }),
        );
        expect(error.message).to.equal('Could not deserialize item');
        expect(errorStub).to.have.been.calledWithMatch(
          'deserialization must be synchronous',
        );
      });

      it('destroys the item the promise resolves to later', async () => {
        let destroyed = false;
        const promiseCollection = createConfigCollection(
          returningPromise((config) =>
            Promise.resolve(
              createConfigItem(config.id, () => {
                destroyed = true;
              }),
            ),
          ),
        );
        collection = promiseCollection;
        getError(() => promiseCollection.deserializeItem({ id: 'new' }));
        expect(destroyed).to.be.false;
        await flushPromises();
        expect(destroyed).to.be.true;
        expect([...promiseCollection]).to.be.empty;
      });

      it('handles a rejection of the promise, logging it', async () => {
        const promiseCollection = createConfigCollection(
          returningPromise(() => Promise.reject(new Error('late failure'))),
        );
        collection = promiseCollection;
        getError(() => promiseCollection.deserializeItem({ id: 'new' }));
        await flushPromises();
        expect(errorStub).to.have.been.calledWithMatch(
          'The promise of the deserializer rejected',
        );
      });

      it('treats any thenable as a promise', async () => {
        let thenCalled = false;
        const thenable = {
          then(): void {
            thenCalled = true;
          },
        };
        const promiseCollection = createConfigCollection(
          () => thenable as unknown as ConfigItem,
        );
        collection = promiseCollection;
        const error = getError(() =>
          promiseCollection.deserializeItem({ id: 'new' }),
        );
        expect(error.message).to.equal('Could not deserialize item');
        await flushPromises();
        // its result is handled as well
        expect(thenCalled).to.be.true;
      });
    });
  });

  describe('overriding an object of a collection', () => {
    describe('if no object with said name exists', () => {
      let item: TestItem;
      let returnedItem: TestItem | null;
      let collection: TestCollection;
      let replaced = false;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
        );
        collection.replaced.addEventListener(() => {
          replaced = true;
        });

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'foo';
        returnedItem = collection.override(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should return the item', () => {
        expect(returnedItem).to.equal(item);
      });

      it('should add the object to the collection', () => {
        expect(collection.has(item)).to.be.true;
      });

      it('should not call replaced', () => {
        expect(replaced).to.be.false;
      });
    });

    describe('if the object does not have a moduleId', () => {
      let item: TestItem;
      let returnedItem: TestItem | null;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
        );
        item = new VcsObject({ name: 'foo' });
        returnedItem = collection.override(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should return the item', () => {
        expect(returnedItem).to.equal(item);
      });

      it('should add the object to the collection', () => {
        expect(collection.has(item)).to.be.true;
      });

      it('should add the moduleId to the item', () => {
        expect(item).to.have.property(moduleIdSymbol, getModuleId());
      });
    });

    describe('if an object with said name exists', () => {
      let item: TestItem;
      let existingItem: TestItem;
      let collection: TestCollection;
      let replacementEvent: ReplacedEvent<TestItem> | null = null;
      let returnedItem: TestItem | null;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        collection.replaced.addEventListener((event) => {
          replacementEvent = event;
        });

        existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        returnedItem = collection.override(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should add the object to the collection', () => {
        expect(collection.has(item)).to.be.true;
      });

      it('should return the item', () => {
        expect(returnedItem).to.equal(item);
      });

      it('should add a shadow of the object', () => {
        expect(collection.getShadowedItems('foo').map((s) => s.key)).to.eql([
          'foo',
        ]);
      });

      it('should call the replaced event with the new and old object', () => {
        expect(getReplacementEvent(replacementEvent).new).to.equal(item);
        expect(getReplacementEvent(replacementEvent).old).to.equal(
          existingItem,
        );
      });

      it('should destroy the overridden object, which is kept as a shadow', () => {
        expect(existingItem.isDestroyed).to.be.true;
      });
    });

    describe('if several object with said name have been added to the collection', () => {
      let item: TestItem;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        const existingItem1 = new VcsObject({ name: 'foo' });
        existingItem1[moduleIdSymbol] = 'foo';
        collection.add(existingItem1);

        const existingItem2 = new VcsObject({ name: 'foo' });
        existingItem2[moduleIdSymbol] = 'bar';
        collection.override(existingItem2);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'baz';
        collection.override(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should add the object to the collection', () => {
        expect(collection.has(item)).to.be.true;
      });

      it('should add a shadow of the object', () => {
        expect(collection.getShadowedItems('foo').map((s) => s.key)).to.eql([
          'foo',
        ]);
        expect(collection.getShadowedItems('bar').map((s) => s.key)).to.eql([
          'foo',
        ]);
      });
    });

    describe('if the collection is an indexed collection', () => {
      let item: TestItem;
      let collection: TestIndexedCollection;
      let existingItem: TestItem;
      let replacedEvent: ReplacedEvent<TestItem> | null = null;
      let returnedItem: TestItem | null;
      let currentIndex: number;

      before(() => {
        collection = makeTestCollection(
          new IndexedCollection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        collection.replaced.addEventListener((event) => {
          replacedEvent = event;
        });

        const placeHolderBefore = new VcsObject({ name: 'placeHolderBefore' });
        placeHolderBefore[moduleIdSymbol] = 'foo';
        collection.add(placeHolderBefore);

        existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        const placeHolderAfter = new VcsObject({ name: 'placeHolderAfter' });
        placeHolderAfter[moduleIdSymbol] = 'foo';
        collection.add(placeHolderAfter);

        currentIndex = collection.indexOf(existingItem);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        returnedItem = collection.override(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should add the object to the collection', () => {
        expect(collection.has(item)).to.be.true;
      });

      it('should maintain the objects index', () => {
        expect(collection.indexOf(item)).to.equal(currentIndex);
      });

      it('should return the item', () => {
        expect(returnedItem).to.equal(item);
      });

      it('should add a shadow of the object', () => {
        expect(collection.getShadowedItems('foo').map((s) => s.key)).to.eql([
          'foo',
        ]);
      });

      it('should call the replaced event with the replacement object', () => {
        expect(getReplacementEvent(replacedEvent).new).to.equal(item);
        expect(getReplacementEvent(replacedEvent).old).to.equal(existingItem);
      });
    });

    describe('if an object of said uniqueKey exists, and the collections unique key is not the default', () => {
      let item: TestItem;
      let returnedItem: TestItem | null;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(uniqueSymbol),
          getModuleId,
        );

        const existingItem: TestItem = Object.assign(
          new VcsObject({ name: 'foo' }),
          { [uniqueSymbol]: 'foo' },
        );
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        item = new VcsObject({ name: 'foo' });
        item[uniqueSymbol] = 'foo';
        item[moduleIdSymbol] = 'bar';
        returnedItem = collection.override(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should add the object to the collection', () => {
        expect(collection.has(item)).to.be.true;
      });

      it('should return the object', () => {
        expect(returnedItem).to.equal(item);
      });

      it('should add a shadow of the object', () => {
        expect(collection.getShadowedItems('foo').map((s) => s.key)).to.eql([
          'foo',
        ]);
      });
    });

    describe('if a replaced listener throws', () => {
      let item: TestItem;
      let collection: TestCollection;
      let laterListener: SinonSpy;
      let logError: SinonStub;

      before(() => {
        logError = sinon.stub(getLogger('VcsEvent'), 'error');
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        collection.replaced.addEventListener(() => {
          throw new Error('listener');
        });
        laterListener = sinon.spy();
        collection.replaced.addEventListener(laterListener);

        const existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);
      });

      after(() => {
        logError.restore();
        destroyCollection(collection);
      });

      it('should add the object to the collection', () => {
        expect(collection.getByKey('foo')).to.equal(item);
      });

      it('should add a shadow of the object', () => {
        expect(collection.getShadowedItems('foo')).to.have.lengthOf(1);
      });

      it('should call the later listeners', () => {
        expect(laterListener).to.have.been.calledOnce;
      });

      it('should log the error', () => {
        expect(logError).to.have.been.calledOnce;
      });
    });

    describe('if serializing the existing object throws', () => {
      let existingItem: TestItem;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          () => {
            throw new Error('serialize');
          },
          (option) => new VcsObject(option),
        );
        existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        const item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        expect(() => collection.override(item)).to.throw('serialize');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should keep the existing object', () => {
        expect(collection.getByKey('foo')).to.equal(existingItem);
      });
    });
  });

  describe('removing an object from an override collection', () => {
    describe('if no shadow of said object exists', () => {
      let item: TestItem;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
        );
        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'foo';
        collection.override(item);
        collection.remove(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should remove the object to the collection', () => {
        expect(collection.has(item)).to.be.false;
      });
    });

    describe('if one shadow of said object exists', () => {
      let item: TestItem;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );

        const existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);
        collection.remove(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should remove the object to the collection', () => {
        expect(collection.has(item)).to.be.false;
      });

      it('should recreate the shadow', () => {
        expect(collection.getByKey('foo')).to.be.an.instanceOf(VcsObject);
      });

      it('should remove the shadow entry', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
      });
    });

    describe('if one shadow of said object exists and the deserializer returns a promise', () => {
      let item: TestItem;
      let lateItems: TestItem[];
      let collection: TestCollection;
      let errorStub: SinonStub;

      before(async () => {
        errorStub = sinon.stub(getLogger('OverrideCollection'), 'error');
        lateItems = [];
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          ((option: VcsObjectOptions): Promise<TestItem> => {
            const late = new VcsObject(option);
            lateItems.push(late);
            return Promise.resolve(late);
          }) as unknown as (option: VcsObjectOptions) => TestItem | null,
        );

        const existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);
        collection.remove(item);
        await flushPromises();
      });

      after(() => {
        errorStub.restore();
        destroyCollection(collection);
      });

      it('should remove the object from the collection', () => {
        expect(collection.has(item)).to.be.false;
      });

      it('should not add a promise or the late item', () => {
        expect([...collection]).to.be.empty;
        expect(collection.hasKey('foo')).to.be.false;
      });

      it('should destroy the late item', () => {
        expect(lateItems).to.have.lengthOf(1);
        expect(lateItems[0].isDestroyed).to.be.true;
      });

      it('should keep the shadow config for its module', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
        const kept = collection.keptConfigs.getEntries('foo');
        expect(kept).to.have.lengthOf(1);
        expect(kept[0].config.name).to.equal('foo');
        expect(kept[0].reason).to.equal('unresolved');
        expect(collection.serializeModule('foo')).to.have.lengthOf(1);
      });
    });

    describe('if one shadow of said object exists and listeners are registered', () => {
      let events: string[];
      let collection: TestCollection;

      before(() => {
        events = [];
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );

        const existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        const item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);
        collection.removed.addEventListener((removed) => {
          events.push(`removed ${String(removed[moduleIdSymbol])}`);
        });
        collection.added.addEventListener((added) => {
          events.push(`added ${String(added[moduleIdSymbol])}`);
        });
        collection.remove(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should raise removed for every listener before the shadow is added', () => {
        expect(events).to.have.ordered.members(['removed bar', 'added foo']);
      });
    });

    describe('if an item with a shadowed key is removed, but is not in the collection', () => {
      let item: TestItem;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );

        const existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);

        const notContained = new VcsObject({ name: 'foo' });
        collection.remove(notContained);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should keep the overriding item', () => {
        expect(collection.getByKey('foo')).to.equal(item);
      });

      it('should keep the shadow', () => {
        expect(collection.getShadowedItems('foo')).to.have.lengthOf(1);
      });
    });

    describe('if the collection with shadows is cleared', () => {
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );

        const existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        const item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);
        collection.clear();
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should not restore any shadow', () => {
        expect([...collection]).to.be.empty;
      });

      it('should clear the shadows', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
      });
    });

    describe('if multiple shadows of said object exists ', () => {
      let item: TestItem;
      let collection: TestCollection;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        const existingItem1 = new VcsObject({ name: 'foo' });
        existingItem1[moduleIdSymbol] = 'foo';
        collection.add(existingItem1);

        const existingItem2 = new VcsObject({ name: 'foo' });
        existingItem2[moduleIdSymbol] = 'bar';
        collection.override(existingItem2);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'baz';
        collection.override(item);
        collection.remove(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should remove the object to the collection', () => {
        expect(collection.has(item)).to.be.false;
      });

      it('should recreate the shadow', () => {
        const reincarnation = collection.getByKey('foo');
        expect(reincarnation).to.be.an.instanceOf(VcsObject);
        expect(reincarnation).to.have.property(moduleIdSymbol, 'bar');
      });

      it('should keep previous shadows of the object', () => {
        expect(collection.getShadowedItems('foo').map((s) => s.key)).to.eql([
          'foo',
        ]);
      });
    });

    describe('if one shadow of said object exists and the collection is an indexed collection', () => {
      let item: TestItem;
      let collection: TestIndexedCollection;
      let currentIndex: number;

      before(() => {
        collection = makeTestCollection(
          new IndexedCollection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );

        const placeHolderBefore = new VcsObject({ name: 'placeHolderBefore' });
        placeHolderBefore[moduleIdSymbol] = 'foo';
        collection.add(placeHolderBefore);

        const existingItem = new VcsObject({ name: 'foo' });
        existingItem[moduleIdSymbol] = 'foo';
        collection.add(existingItem);

        const placeHolderAfter = new VcsObject({ name: 'placeHolderAfter' });
        placeHolderAfter[moduleIdSymbol] = 'foo';
        collection.add(placeHolderAfter);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);

        currentIndex = collection.indexOf(item);

        collection.remove(item);
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should remove the object to the collection', () => {
        expect(collection.has(item)).to.be.false;
      });

      it('should recreate the shadow', () => {
        expect(collection.getByKey('foo')).to.be.an.instanceOf(VcsObject);
      });

      it('should recreate the shadow at the same index', () => {
        const reincarnation = collection.getByKey('foo');
        if (!reincarnation) {
          throw new Error('Expected the shadow to be restored');
        }
        expect(collection.indexOf(reincarnation)).to.equal(currentIndex);
      });

      it('should remove the shadow entry', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
      });
    });
  });

  describe('removing a module from an override collection', () => {
    describe('shadow handling', () => {
      let collection: TestCollection;

      beforeEach(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
      });

      afterEach(() => {
        destroyCollection(collection);
      });

      it('should remove a shadow, if its part of the module', () => {
        const item1 = new VcsObject({ name: 'foo' });
        item1[moduleIdSymbol] = 'foo';
        collection.add(item1);

        const item2 = new VcsObject({ name: 'foo' });
        item2[moduleIdSymbol] = 'bar';
        collection.override(item2);

        const item3 = new VcsObject({ name: 'foo' });
        item3[moduleIdSymbol] = 'baz';
        collection.override(item3);

        collection.removeModule('foo');

        expect(collection.getShadowedItems('bar').map((s) => s.key)).to.eql([
          'foo',
        ]);
      });

      it('should remove all shadows of a module', () => {
        ['foo', 'other'].forEach((name) => {
          const item1 = new VcsObject({ name });
          item1[moduleIdSymbol] = 'foo';
          collection.add(item1);

          const item2 = new VcsObject({ name });
          item2[moduleIdSymbol] = 'bar';
          collection.override(item2);

          const item3 = new VcsObject({ name });
          item3[moduleIdSymbol] = 'baz';
          collection.override(item3);
        });

        collection.removeModule('foo');

        expect(
          collection.getShadowedItems('bar').map((s) => s.key),
        ).to.have.members(['foo', 'other']);
      });

      it('should remove the map entry, if there are no more shadows after removing the module', () => {
        const item1 = new VcsObject({ name: 'foo' });
        item1[moduleIdSymbol] = 'foo';
        collection.add(item1);

        const item2 = new VcsObject({ name: 'foo' });
        item2[moduleIdSymbol] = 'bar';
        collection.override(item2);

        collection.removeModule('foo');

        expect(collection.getShadowedItems('foo')).to.be.empty;
      });
    });

    describe('if there is an object with said module', () => {
      let collection: TestCollection;
      let item: TestItem;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'foo';
        collection.add(item);
        collection.removeModule('foo');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should remove the object from the collection', () => {
        expect(collection.has(item)).to.be.false;
      });

      it('should destroy the item', () => {
        expect(item.isDestroyed).to.be.true;
      });
    });

    describe('if there is an object with said module and there is one shadow of the object', () => {
      let collection: TestCollection;
      let item: TestItem;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );

        const item1 = new VcsObject({ name: 'foo' });
        item1[moduleIdSymbol] = 'foo';
        collection.add(item1);

        item = new VcsObject({ name: 'foo' });
        item[moduleIdSymbol] = 'bar';
        collection.override(item);

        collection.removeModule('bar');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should remove the object from the collection', () => {
        expect(collection.has(item)).to.be.false;
      });

      it('should destroy the item', () => {
        expect(item.isDestroyed).to.be.true;
      });

      it('should remove the object name from the shadow stack', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
      });

      it('should reincarnate the shadow', () => {
        const reincarnation = collection.getByKey('foo');
        expect(reincarnation).to.be.an.instanceOf(VcsObject);
        expect(reincarnation).to.have.property(moduleIdSymbol, 'foo');
      });
    });

    describe('if there is an object with said module and there is more then one shadow of the object', () => {
      let collection: TestCollection;
      let item: TestItem;

      before(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => new VcsObject(option),
        );
        const item1 = new Layer({ name: 'foo' });
        item1[moduleIdSymbol] = 'foo';
        collection.add(item1);

        const item2 = new Layer({ name: 'foo' });
        item2[moduleIdSymbol] = 'bar';
        collection.override(item2);

        item = new Layer({ name: 'foo' });
        item[moduleIdSymbol] = 'baz';
        collection.override(item);

        collection.removeModule('baz');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should remove the object from the collection', () => {
        expect(collection.has(item)).to.be.false;
      });

      it('should destroy the item', () => {
        expect(item.isDestroyed).to.be.true;
      });

      it('should remove the last shadow from the shadow stack', () => {
        expect(collection.getShadowedItems('foo').map((s) => s.key)).to.eql([
          'foo',
        ]);
      });

      it('should reincarnate the last pushed shadow', () => {
        const reincarnation = collection.getByKey('foo');
        expect(reincarnation).to.be.an.instanceOf(VcsObject);
        expect(reincarnation).to.have.property(moduleIdSymbol, 'bar');
      });
    });

    describe('if the shadow of an item of the module throws when it is deserialized', () => {
      let collection: TestCollection;
      let failingItem: TestItem;
      let otherItem: TestItem;
      let logError: SinonStub;
      let thrown: unknown;

      before(() => {
        logError = sinon.stub(getLogger('OverrideCollection'), 'error');
        collection = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => {
            if (option.name === 'foo') {
              throw new Error('deserialize');
            }
            return new VcsObject(option);
          },
        );
        const shadowed = new VcsObject({ name: 'foo' });
        shadowed[moduleIdSymbol] = 'foo';
        collection.add(shadowed);

        failingItem = new VcsObject({ name: 'foo' });
        failingItem[moduleIdSymbol] = 'bar';
        collection.override(failingItem);

        otherItem = new VcsObject({ name: 'other' });
        otherItem[moduleIdSymbol] = 'bar';
        collection.override(otherItem);

        try {
          collection.removeModule('bar');
        } catch (error) {
          thrown = error;
        }
      });

      after(() => {
        logError.restore();
        destroyCollection(collection);
      });

      it('should not throw', () => {
        expect(thrown).to.be.undefined;
      });

      it('should remove and destroy all items of the module', () => {
        expect(collection.has(failingItem)).to.be.false;
        expect(failingItem.isDestroyed).to.be.true;
        expect(collection.has(otherItem)).to.be.false;
        expect(otherItem.isDestroyed).to.be.true;
      });

      it('should consume the shadow', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
        expect(collection.getByKey('foo')).to.be.undefined;
      });

      it('should log the error', () => {
        expect(logError).to.have.been.called;
      });
    });
  });

  describe('adding an array of config options to a collection', () => {
    describe('if the array can be considered valid', () => {
      let collection: OverrideCollection<
        VcsObject,
        Collection<VcsObject>,
        VcsObjectOptions
      >;
      let items: VcsObject[];

      before(() => {
        collection = makeOverrideCollection<
          VcsObject,
          Collection<VcsObject>,
          VcsObjectOptions
        >(new Collection<VcsObject>(), {
          getDynamicModuleId: getModuleId,
          deserializeItem: (option) => new VcsObject(option),
          ctor: VcsObject,
        });
        const config = [
          {
            type: 'Layer',
            name: 'foo',
          },
          {
            type: 'Layer',
            name: 'bar',
          },
        ];
        collection.parseItems(config, 'foo');
        items = [...collection].filter((i) => i[moduleIdSymbol] === 'foo');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should add valid instances to the collection', () => {
        expect(items).to.have.length(2);
        expect(items.every((l) => l instanceof VcsObject)).to.be.true;
      });

      it('should ensure the items are ordered', () => {
        expect(items[0]).to.have.property('name', 'foo');
        expect(items[1]).to.have.property('name', 'bar');
      });
    });

    describe('if the array contains faulty information', () => {
      let collection: LayerTestCollection;
      let items: Layer[];

      before(() => {
        collection = makeOverrideCollection<
          Layer,
          Collection<Layer>,
          TypedConstructorOptions
        >(new Collection<Layer>(), {
          getDynamicModuleId: getModuleId,
          deserializeItem: getObjectFromClassRegistry.bind(
            null,
            layerClassRegistry,
          ),
          ctor: Layer,
        });
        const config = [
          {
            type: 'Layer',
            name: 'foo',
          },
          {
            type: 'not a type',
            name: 'baz',
          },
          {
            type: 'Layer',
            name: 'bar',
          },
        ];
        collection.parseItems(config, 'foo');
        items = [...collection].filter((i) => i[moduleIdSymbol] === 'foo');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should add valid instances to the collection', () => {
        expect(items).to.have.length(2);
        expect(items.every((l) => l instanceof Layer)).to.be.true;
      });

      it('should ensure the items are ordered', () => {
        expect(items[0]).to.have.property('name', 'foo');
        expect(items[1]).to.have.property('name', 'bar');
      });
    });

    describe('if the array contains information not matching the type', () => {
      let collection: LayerTestCollection;
      let items: Layer[];

      before(() => {
        collection = makeOverrideCollection<
          Layer,
          Collection<Layer>,
          TypedConstructorOptions
        >(new Collection<Layer>(), {
          getDynamicModuleId: getModuleId,
          deserializeItem: getObjectFromClassRegistry.bind(
            null,
            layerClassRegistry,
          ),
          ctor: Layer,
        });
        const config = [
          {
            type: 'Layer',
            name: 'foo',
          },
          {
            type: 'CesiumMap',
            name: 'baz',
          },
          {
            type: 'Layer',
            name: 'bar',
          },
        ];
        collection.parseItems(config, 'foo');
        items = [...collection].filter((i) => i[moduleIdSymbol] === 'foo');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should add valid instances to the collection', () => {
        expect(items).to.have.length(2);
        expect(items.every((l) => l instanceof Layer)).to.be.true;
      });

      it('should ensure the items are ordered', () => {
        expect(items[0]).to.have.property('name', 'foo');
        expect(items[1]).to.have.property('name', 'bar');
      });
    });

    describe('if the array contains duplicate entries', () => {
      let collection: LayerTestCollection;
      let items: Layer[];
      let logWarning: SinonStub;

      before(() => {
        logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
        collection = makeOverrideCollection<
          Layer,
          Collection<Layer>,
          TypedConstructorOptions
        >(new Collection<Layer>(), {
          getDynamicModuleId: getModuleId,
          deserializeItem: getObjectFromClassRegistry.bind(
            null,
            layerClassRegistry,
          ),
          ctor: Layer,
        });
        const config = [
          {
            type: 'Layer',
            name: 'foo',
          },
          {
            type: 'Layer',
            name: 'bar',
          },
          {
            type: 'Layer',
            name: 'foo',
            properties: {
              test: true,
            },
          },
        ];
        collection.parseItems(config, 'foo');
        items = [...collection].filter((i) => i[moduleIdSymbol] === 'foo');
      });

      after(() => {
        logWarning.restore();
        destroyCollection(collection);
      });

      it('should add instances to the collection', () => {
        expect(items).to.have.length(2);
        expect(items.every((l) => l instanceof Layer)).to.be.true;
      });

      it('should load the first of the duplicate entries, at its position', () => {
        expect(items[0]).to.have.property('name', 'foo');
        expect(items[0].properties).to.not.have.property('test');
        expect(items[1]).to.have.property('name', 'bar');
      });

      it('should not shadow an entry of the module with another entry of the module', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
      });

      it('should log a warning for the duplicate entry', () => {
        expect(logWarning).to.have.been.calledOnce;
      });
    });

    describe('and removing the entire module, if the array contains duplicate entries', () => {
      let collection: LayerTestCollection;
      let logWarning: SinonStub;

      before(() => {
        logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
        collection = makeOverrideCollection<
          Layer,
          Collection<Layer>,
          TypedConstructorOptions
        >(new Collection<Layer>(), {
          getDynamicModuleId: getModuleId,
          deserializeItem: getObjectFromClassRegistry.bind(
            null,
            layerClassRegistry,
          ),
          ctor: Layer,
        });
        const config = [
          {
            type: 'Layer',
            name: 'foo',
          },
          {
            type: 'Layer',
            name: 'bar',
          },
          {
            type: 'Layer',
            name: 'foo',
            properties: {
              test: true,
            },
          },
        ];
        collection.parseItems(config, 'foo');
        collection.removeModule('foo');
      });

      after(() => {
        logWarning.restore();
        destroyCollection(collection);
      });

      it('should not recreate the shadows of the same module', () => {
        expect([...collection]).to.be.empty;
      });

      it('should ensure all shadows are gone', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
      });
    });
  });

  describe('serializing a module', () => {
    describe('which has no shadows', () => {
      let items: TestItem[];
      let collection: TestIndexedCollection;
      let serializedModule: VcsObjectOptions[];

      before(() => {
        collection = makeTestCollection(
          new IndexedCollection<TestItem>(),
          getModuleId,
        );

        items = ['foo', 'bar', 'baz'].map((name) => {
          const item = new VcsObject({ name });
          item[moduleIdSymbol] = 'foo';
          collection.override(item);
          return item;
        });

        collection.override(new VcsObject({ name: 'grape' }));
        serializedModule = collection.serializeModule('foo');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should serialize all items of said module', () => {
        expect(serializedModule).to.have.lengthOf(items.length);
      });

      it('should return the serialized representation', () => {
        expect(serializedModule).to.have.deep.ordered.members(
          items.map(serializeTestItem),
        );
      });
    });

    describe('which has Object Items', () => {
      let collection: TestIndexedCollection;
      let serializedModule: VcsObjectOptions[];

      before(() => {
        collection = makeTestCollection(
          new IndexedCollection<TestItem>(),
          () => 'foo',
        );

        collection.override({ name: 'grape' });
        serializedModule = collection.serializeModule('foo');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should serialize all items of said module', () => {
        expect(serializedModule).to.have.lengthOf(1);
      });

      it('the serialized item should not be the same item', () => {
        expect(serializedModule[0]).to.not.equal(collection.get(0));
      });
    });

    describe('which has shadows', () => {
      let items: TestItem[];
      let collection: TestIndexedCollection;
      let serializedModule: VcsObjectOptions[];

      before(() => {
        collection = makeTestCollection(
          new IndexedCollection<TestItem>(),
          getModuleId,
        );

        items = ['foo', 'bar', 'baz'].map((name) => {
          const item = new VcsObject({ name });
          item[moduleIdSymbol] = 'foo';
          collection.override(item);
          return item;
        });

        collection.override(new VcsObject({ name: 'bar' }));
        serializedModule = collection.serializeModule('foo');
      });

      after(() => {
        destroyCollection(collection);
      });

      it('should serialize all items of said module', () => {
        expect(serializedModule).to.have.lengthOf(items.length);
      });

      it('should return the serialized representation, maintaining the index', () => {
        expect(serializedModule).to.have.deep.ordered.members(
          items.map(serializeTestItem),
        );
      });
    });
  });

  describe('configs which cannot be deserialized', () => {
    let collection: OverrideCollection<
      VcsObject,
      IndexedCollection<VcsObject>,
      VcsObjectOptions
    >;
    let config: VcsObjectOptions[];

    beforeEach(() => {
      collection = makeOverrideCollection<
        VcsObject,
        IndexedCollection<VcsObject>,
        VcsObjectOptions
      >(new IndexedCollection<VcsObject>(), {
        getDynamicModuleId: getModuleId,
        deserializeItem: (options) => {
          if (options.type === 'throws') {
            throw new Error('cannot deserialize');
          }
          return options.type === 'unknown' ? null : new VcsObject(options);
        },
        ctor: VcsObject,
      });
      config = [
        { type: 'unknown', name: 'first', properties: { foo: 1 } },
        { type: 'VcsObject', name: 'second' },
        { type: 'throws', name: 'third' },
        { type: 'VcsObject', name: 'fourth' },
      ];
      collection.parseItems(config, 'foo');
    });

    afterEach(() => {
      destroyCollection(collection);
    });

    it('should add the items which can be deserialized, also if a deserializer throws', () => {
      expect([...collection].map((item) => item.name)).to.have.ordered.members([
        'second',
        'fourth',
      ]);
    });

    it('should serialize the configs at the position they were parsed from', () => {
      const names = collection.serializeModule('foo').map((c) => c.name);
      expect(names).to.have.ordered.members([
        'first',
        'second',
        'third',
        'fourth',
      ]);
    });

    it('should serialize a copy of the unchanged config', () => {
      const parsed = structuredClone(config[0]);
      // changing the parsed config afterwards must not change what is kept
      config[0].properties!.foo = 'changed input';
      const [first] = collection.serializeModule('foo');
      expect(first).to.eql(parsed);
      // nor changing a serialized copy
      first.properties!.foo = 'changed output';
      expect(collection.serializeModule('foo')[0]).to.eql(parsed);
    });

    it('should not serialize the configs for another module', () => {
      expect(collection.serializeModule('bar')).to.be.empty;
    });

    it('should no longer serialize the configs, once the module is removed', () => {
      collection.removeModule('foo');
      expect(collection.serializeModule('foo')).to.be.empty;
    });

    it('should remove the module, if an keptConfigs.changed listener throws', () => {
      const logError = sinon.stub(getLogger('VcsEvent'), 'error');
      collection.keptConfigs.changed.addEventListener(() => {
        throw new Error('listener');
      });
      collection.removeModule('foo');
      logError.restore();
      expect([...collection]).to.be.empty;
      expect(logError).to.have.been.calledOnce;
    });

    it('should not override with an item of the module, which has the key of a kept config', () => {
      const logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
      const item = new VcsObject({ name: 'first' });
      item[moduleIdSymbol] = 'foo';
      const overridden = collection.override(item);
      logWarning.restore();
      expect(overridden).to.be.null;
      expect(collection.hasKey('first')).to.be.false;
      const firsts = collection
        .serializeModule('foo')
        .filter((c) => c.name === 'first');
      expect(firsts).to.have.lengthOf(1);
      expect(firsts[0]).to.have.nested.property('properties.foo', 1);
      item.destroy();
    });

    it('should provide copies of the configs', () => {
      const unresolved = getNotLoadedConfigs(collection, 'foo');
      expect(unresolved.map((c) => c.name)).to.have.ordered.members([
        'first',
        'third',
      ]);
      expect(unresolved[0]).to.eql(config[0]);
      unresolved[0].properties!.foo = 'changed';
      expect(getNotLoadedConfigs(collection, 'foo')[0]).to.eql(config[0]);
    });

    it('should raise keptConfigs.changed, if parsing keeps a config', () => {
      const changed: string[] = [];
      collection.keptConfigs.changed.addEventListener((moduleId) => {
        changed.push(moduleId);
      });
      collection.parseItems([{ type: 'unknown', name: 'fifth' }], 'foo');
      expect(changed).to.have.members(['foo']);
    });

    it('should not keep a config, if the module already has an item with its key', () => {
      collection.parseItems([{ type: 'unknown', name: 'second' }], 'foo');
      expect(
        getNotLoadedConfigs(collection, 'foo').map((c) => c.name),
      ).to.have.ordered.members(['first', 'third']);
      expect(
        collection.serializeModule('foo').filter((c) => c.name === 'second'),
      ).to.have.lengthOf(1);
    });

    it('should drop the configs and raise keptConfigs.changed, if the collection is cleared', () => {
      const changed: string[] = [];
      collection.keptConfigs.changed.addEventListener((moduleId) => {
        changed.push(moduleId);
      });
      collection.clear();
      expect(getNotLoadedConfigs(collection, 'foo')).to.be.empty;
      expect(collection.serializeModule('foo')).to.be.empty;
      expect(changed).to.have.members(['foo']);
    });

    it('should remove a config by its id and raise keptConfigs.changed', () => {
      const changed: string[] = [];
      collection.keptConfigs.changed.addEventListener((moduleId) => {
        changed.push(moduleId);
      });
      const [{ id }] = collection.keptConfigs.getEntries('foo');
      collection.keptConfigs.remove('foo', id);
      expect(
        getNotLoadedConfigs(collection, 'foo').map((c) => c.name),
      ).to.have.members(['third']);
      expect(changed).to.have.members(['foo']);
    });

    it('should keep a retried config, which still cannot be deserialized, with its id and position', () => {
      const { id } = collection.keptConfigs.getEntries('foo')[1];
      const retried = collection.keptConfigs.apply('foo', id, {
        type: 'unknown',
        name: 'third',
        properties: { foo: 2 },
      });
      expect(retried).to.equal('kept');
      expect(collection.keptConfigs.getEntries('foo')[1]).to.include({
        id,
        reason: 'unresolved',
      });
      const names = collection.serializeModule('foo').map((c) => c.name);
      expect(names).to.have.ordered.members([
        'first',
        'second',
        'third',
        'fourth',
      ]);
      expect(getNotLoadedConfigs(collection, 'foo')[1]).to.have.nested.property(
        'properties.foo',
        2,
      );
    });

    it('should load a retried config, which can be deserialized now, and remove its entry', () => {
      const [{ id }] = collection.keptConfigs.getEntries('foo');
      const item = collection.keptConfigs.apply('foo', id, {
        type: 'VcsObject',
        name: 'first',
      });
      expect(item).to.equal('loaded');
      expect(collection.getByKey('first')?.[moduleIdSymbol]).to.equal('foo');
      expect(
        getNotLoadedConfigs(collection, 'foo').map((c) => c.name),
      ).to.have.members(['third']);
    });

    it('should neither load nor keep a config parsed again with the key of a kept config', () => {
      const logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
      collection.parseItems([{ type: 'VcsObject', name: 'first' }], 'foo');
      logWarning.restore();
      expect(collection.hasKey('first')).to.be.false;
      expect(getNotLoadedConfigs(collection, 'foo')[0]).to.eql(config[0]);
      expect(logWarning).to.have.been.called;
    });

    it('should throw for an id the module has no kept config with', () => {
      expect(() => collection.keptConfigs.apply('foo', 'unknown')).to.throw(
        'Unknown kept config',
      );
    });

    it('should throw for a config, which cannot be cloned, and keep the entry unchanged', () => {
      const [{ id }] = collection.keptConfigs.getEntries('foo');
      expect(() =>
        collection.keptConfigs.apply('foo', id, {
          type: 'VcsObject',
          name: 'first',
          properties: { onClick: (): void => {} },
        }),
      ).to.throw();
      expect(collection.keptConfigs.getEntries('foo')[0]).to.eql({
        id,
        config: config[0],
        reason: 'unresolved',
      });
    });
  });

  describe('keeping every config of a module, which cannot be deserialized', () => {
    // serializeModule writes back each config of a module that could not be deserialized, once. Configs without a
    // key, or sharing a key, are configs of their own; a key the module holds with a shadow is held already.
    let collection: OverrideCollection<
      VcsObject,
      IndexedCollection<VcsObject>,
      VcsObjectOptions
    >;

    beforeEach(() => {
      collection = makeOverrideCollection<
        VcsObject,
        IndexedCollection<VcsObject>,
        VcsObjectOptions
      >(new IndexedCollection<VcsObject>(), {
        getDynamicModuleId: getModuleId,
        deserializeItem: (options) =>
          options.type === 'unknown' ? null : new VcsObject(options),
        ctor: VcsObject,
      });
    });

    afterEach(() => {
      destroyCollection(collection);
    });

    it('loads a keyless config when the deserializer supplies a name', () => {
      collection.parseItems([{ type: 'VcsObject' }], 'foo');
      const [item] = collection;
      expect(item.name).to.be.a('string').and.not.empty;
      expect(collection.hasModuleKey('foo', item.name)).to.be.true;
      expect(collection.keptConfigs.getEntries('foo')).to.be.empty;
      expect(collection.serializeModule('foo')[0].name).to.equal(item.name);
    });

    describe('configs without a key', () => {
      // VcsObject creates a name for a config without one, so such a config is valid
      const configs: VcsObjectOptions[] = [
        { type: 'unknown', properties: { position: 0 } },
        { type: 'VcsObject', name: 'loaded' },
        { type: 'unknown', properties: { position: 2 } },
      ];

      beforeEach(() => {
        collection.parseItems(structuredClone(configs), 'foo');
        // the premise: only the config with the known type is loaded
        expect([...collection].map((item) => item.name)).to.have.members([
          'loaded',
        ]);
      });

      it('should keep both configs', () => {
        expect(
          getNotLoadedConfigs(collection, 'foo'),
        ).to.have.deep.ordered.members([configs[0], configs[2]]);
      });

      it('should serialize both configs at their position', () => {
        expect(collection.serializeModule('foo')).to.have.deep.ordered.members(
          configs,
        );
      });
    });

    describe('configs sharing a key', () => {
      const configs: VcsObjectOptions[] = [
        { type: 'unknown', name: 'shared', properties: { position: 0 } },
        { type: 'VcsObject', name: 'loaded' },
        { type: 'unknown', name: 'shared', properties: { position: 2 } },
      ];
      let logWarning: SinonStub;

      beforeEach(() => {
        logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
        collection.parseItems(structuredClone(configs), 'foo');
        logWarning.restore();
        // the premise: only the config with the known type is loaded
        expect([...collection].map((item) => item.name)).to.have.members([
          'loaded',
        ]);
      });

      it('should keep both configs', () => {
        expect(
          getNotLoadedConfigs(collection, 'foo'),
        ).to.have.deep.ordered.members([configs[0], configs[2]]);
      });

      it('should keep the second config as a duplicate', () => {
        expect(
          collection.keptConfigs.getEntries('foo').map(({ reason }) => reason),
        ).to.have.ordered.members(['unresolved', 'duplicate']);
      });

      it('should serialize both configs at their position', () => {
        expect(collection.serializeModule('foo')).to.have.deep.ordered.members(
          configs,
        );
      });
    });

    describe('a loadable config with the key of an earlier config of the same parse', () => {
      const configs: VcsObjectOptions[] = [
        { type: 'VcsObject', name: 'shared', properties: { position: 0 } },
        { type: 'VcsObject', name: 'shared', properties: { position: 1 } },
      ];
      let logWarning: SinonStub;

      beforeEach(() => {
        logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
        collection.parseItems(structuredClone(configs), 'foo');
        logWarning.restore();
      });

      it('should load the first config', () => {
        expect(collection.getByKey('shared')?.properties).to.eql({
          position: 0,
        });
      });

      it('should keep the second config as a duplicate', () => {
        expect(collection.keptConfigs.getEntries('foo')).to.have.lengthOf(1);
        expect(collection.keptConfigs.getEntries('foo')[0]).to.have.property(
          'reason',
          'duplicate',
        );
      });

      it('should log a warning', () => {
        expect(logWarning).to.have.been.calledOnce;
      });

      it('should serialize both configs', () => {
        expect(
          collection.serializeModule('foo').map((c) => c.properties),
        ).to.have.deep.ordered.members([{ position: 0 }, { position: 1 }]);
      });
    });

    describe('a config with the key of a shadow of the module, for example retried with a changed key', () => {
      let logWarning: SinonStub;

      beforeEach(() => {
        collection.parseItems([{ type: 'VcsObject', name: 'x' }], 'foo');
        collection.parseItems([{ type: 'VcsObject', name: 'x' }], 'bar');
        logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
        collection.parseItems(
          [{ type: 'unknown', name: 'x', properties: { retried: true } }],
          'foo',
        );
        logWarning.restore();
        // the premise: a later module holds the key, the config of the module is its shadow
        expect(collection.getByKey('x')?.[moduleIdSymbol]).to.equal('bar');
      });

      it('should serialize the key once', () => {
        expect(
          collection.serializeModule('foo').map((config) => config.name),
        ).to.have.ordered.members(['x']);
      });

      it('should not keep the config', () => {
        expect(collection.keptConfigs.getEntries('foo')).to.be.empty;
      });
    });

    describe('a config of the module, retried and still not deserializable', () => {
      let id: string;

      beforeEach(() => {
        collection.parseItems(
          [
            { type: 'unknown', name: 'retried', properties: { attempt: 1 } },
            { type: 'VcsObject', name: 'loaded' },
          ],
          'foo',
        );
        [{ id }] = collection.keptConfigs.getEntries('foo');
        collection.keptConfigs.apply('foo', id, {
          type: 'unknown',
          name: 'retried',
          properties: { attempt: 2 },
        });
      });

      it('should replace the kept config, keeping its position', () => {
        expect(collection.serializeModule('foo')).to.have.deep.ordered.members([
          { type: 'unknown', name: 'retried', properties: { attempt: 2 } },
          { type: 'VcsObject', name: 'loaded' },
        ]);
      });

      it('should keep the id of the replaced config', () => {
        expect(collection.keptConfigs.getEntries('foo')).to.have.lengthOf(1);
        expect(collection.keptConfigs.getEntries('foo')[0]).to.have.property(
          'id',
          id,
        );
      });
    });

    describe('removing a kept config without a key', () => {
      beforeEach(() => {
        collection.parseItems(
          [{ type: 'unknown' }, { type: 'unknown' }],
          'foo',
        );
        // the premise: both configs are kept
        expect(collection.keptConfigs.getEntries('foo')).to.have.lengthOf(2);
      });

      it('should no longer serialize the config, but the other one', () => {
        const [{ id }] = collection.keptConfigs.getEntries('foo');
        collection.keptConfigs.remove('foo', id);
        expect(collection.serializeModule('foo')).to.have.lengthOf(1);
        expect(collection.keptConfigs.getEntries('foo')[0].id).to.not.equal(id);
      });
    });
  });

  describe('serializing a module with an item, which cannot be serialized', () => {
    type NestedConfig = ItemConfig & { nested: { value: number } };
    const nested = { value: 1 };
    let error: Error;
    let collection: OverrideCollection<
      ConfigItem,
      IndexedCollection<ConfigItem>,
      NestedConfig
    >;

    beforeEach(() => {
      nested.value = 1;
      error = new Error('cannot serialize');
      collection = makeOverrideCollection<
        ConfigItem,
        IndexedCollection<ConfigItem>,
        NestedConfig
      >(new IndexedCollection<ConfigItem>('id'), {
        getDynamicModuleId: () => 'dynamicModuleId',
        serializeItem: ({ id }) => {
          if (id === 'b') {
            throw error;
          }
          return { id, nested };
        },
        deserializeItem: ({ id }) => ({ id }),
      });
      ['a', 'b', 'c'].forEach((id) => {
        collection.add({ id });
      });
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should throw', () => {
      expect(() => collection.serializeModule('dynamicModuleId')).to.throw(
        error,
      );
    });

    it('should leave out only that item and report it, if onSkipped is passed', () => {
      const onSkipped = sinon.spy();
      const configs = collection.serializeModule('dynamicModuleId', onSkipped);
      expect(configs.map(({ id }) => id)).to.eql(['a', 'c']);
      expect(onSkipped).to.have.been.calledOnceWithExactly(
        collection.getByKey('b'),
        error,
      );
    });

    it('should return configs independent of the items, if onSkipped is passed', () => {
      const [config] = collection.serializeModule('dynamicModuleId', () => {});
      nested.value = 2;
      expect(config.nested.value).to.equal(1);
    });
  });

  describe('the kept copy of a config, which cannot be deserialized', () => {
    // The collection keeps a structured clone of the config as passed, taken before the deserializer runs, and
    // serializes it unchanged. The deserializer gets a copy of its own, so it cannot change what is kept. The collection
    // never shares an object with the caller. A config, which cannot be cloned, is not kept.
    let collection: OverrideCollection<
      VcsObject,
      IndexedCollection<VcsObject>,
      VcsObjectOptions
    >;

    function createCollection(
      deserialize: (options: VcsObjectOptions) => VcsObject | null = (
        options,
      ) => (options.type === 'unknown' ? null : new VcsObject(options)),
    ): void {
      collection = makeOverrideCollection<
        VcsObject,
        IndexedCollection<VcsObject>,
        VcsObjectOptions
      >(new IndexedCollection<VcsObject>(), {
        getDynamicModuleId: getModuleId,
        deserializeItem: deserialize,
        ctor: VcsObject,
      });
    }

    afterEach(() => {
      destroyCollection(collection);
    });

    describe('a deserializer changing its input, before it returns null', () => {
      const config: VcsObjectOptions = {
        type: 'unknown',
        name: 'x',
        properties: { foo: 1 },
      };

      beforeEach(() => {
        createCollection((options) => {
          Object.assign(options, { properties: { changedBy: 'deserializer' } });
          return null;
        });
        collection.parseItems([structuredClone(config)], 'foo');
      });

      it('should keep the config as passed', () => {
        expect(getNotLoadedConfigs(collection, 'foo')).to.deep.equal([config]);
      });

      it('should serialize the config as passed', () => {
        expect(collection.serializeModule('foo')).to.deep.equal([config]);
      });
    });

    describe('a deserializer changing its input, before it throws', () => {
      const config: VcsObjectOptions = {
        type: 'unknown',
        name: 'x',
        properties: { foo: 1 },
      };

      beforeEach(() => {
        createCollection((options) => {
          Object.assign(options, { properties: { changedBy: 'deserializer' } });
          throw new Error('cannot deserialize');
        });
        const logError = sinon.stub(getLogger('OverrideCollection'), 'error');
        collection.parseItems([structuredClone(config)], 'foo');
        logError.restore();
      });

      it('should serialize the config as passed', () => {
        expect(collection.serializeModule('foo')).to.deep.equal([config]);
      });
    });

    describe('a config, which cannot be cloned', () => {
      let logError: SinonStub;

      beforeEach(() => {
        createCollection();
        logError = sinon.stub(getLogger('OverrideCollection'), 'error');
        collection.parseItems(
          [
            {
              type: 'VcsObject',
              name: 'function',
              properties: { onClick: (): void => {} },
            },
            { type: 'VcsObject', name: 'loaded' },
          ],
          'foo',
        );
        logError.restore();
      });

      it('should not load the config', () => {
        expect(collection.getByKey('function')).to.be.undefined;
      });

      it('should not keep it', () => {
        expect(collection.keptConfigs.getEntries('foo')).to.be.empty;
      });

      it('should load the other configs of the module', () => {
        expect(collection.getByKey('loaded')).to.exist;
      });

      it('should log an error', () => {
        expect(logError).to.have.been.calledOnce;
      });
    });

    describe('handing out the kept config', () => {
      beforeEach(() => {
        createCollection();
        collection.parseItems(
          [{ type: 'unknown', name: 'x', properties: { foo: 1 } }],
          'foo',
        );
      });

      it('should hand out copies, which the caller may change', () => {
        const [unresolved] = getNotLoadedConfigs(collection, 'foo');
        unresolved.properties!.foo = 2;
        const [serialized] = collection.serializeModule('foo');
        serialized.properties!.foo = 3;
        expect(collection.serializeModule('foo')[0].properties).to.deep.equal({
          foo: 1,
        });
      });
    });
  });

  describe('keys of the active module, which no loaded item of it holds', () => {
    // A module holds a key with a loaded item, with a config that could not be deserialized, or with a config that a
    // later module shadows. renameItem rejects each of them, as it rejects the key of a loaded item of the module.
    let collection: ConfigCollection;
    let source: ConfigItem;

    function tryRename(newKey: string): unknown {
      try {
        collection.renameItem(source, newKey);
        return undefined;
      } catch (error) {
        return error;
      }
    }

    function serializedIds(): string[] {
      return collection
        .serializeModule('dynamicModuleId')
        .map((config) => config.id);
    }

    afterEach(() => {
      collection.destroy();
    });

    describe('renaming onto the key of a config of the module, which could not be deserialized', () => {
      beforeEach(() => {
        // only the parsed config fails, not the replacement renameItem creates with its key
        let parsing = true;
        collection = createRenameCollection((config) =>
          parsing && config.id === 'unloadable'
            ? null
            : createConfigItem(config.id),
        );
        collection.parseItems(
          [{ id: 'a' }, { id: 'unloadable' }],
          'dynamicModuleId',
        );
        parsing = false;
        source = collection.getByKey('a') as ConfigItem;
        // the premise: the key is held by a kept config, not by a loaded item
        expect(
          getNotLoadedConfigs(collection, 'dynamicModuleId'),
        ).to.deep.equal([{ id: 'unloadable' }]);
        expect(collection.hasKey('unloadable')).to.be.false;
      });

      it('should throw', () => {
        expect(tryRename('unloadable')).to.be.an.instanceOf(Error);
      });

      it('should keep the source', () => {
        tryRename('unloadable');
        expect(collection.getByKey('a')).to.equal(source);
      });

      it('should keep the config in the serialized module', () => {
        tryRename('unloadable');
        expect(serializedIds()).to.have.ordered.members(['a', 'unloadable']);
      });
    });

    describe('renaming onto a key of the module, which a later module overrides', () => {
      beforeEach(() => {
        collection = createRenameCollection();
        collection.parseItems(
          [{ id: 'a' }, { id: 'overridden' }],
          'dynamicModuleId',
        );
        collection.parseItems([{ id: 'overridden' }], 'laterModule');
        source = collection.getByKey('a') as ConfigItem;
        // the premise: the later module holds the key, the config of the module is its shadow
        expect(collection.getByKey('overridden')?.[moduleIdSymbol]).to.equal(
          'laterModule',
        );
      });

      it('should throw', () => {
        expect(tryRename('overridden')).to.be.an.instanceOf(Error);
      });

      it('should keep the source', () => {
        tryRename('overridden');
        expect(collection.getByKey('a')).to.equal(source);
      });

      it('should keep the shadowed config in the serialized module', () => {
        tryRename('overridden');
        expect(serializedIds()).to.have.ordered.members(['a', 'overridden']);
      });
    });

    describe('retrying a config of the module, which can be deserialized now', () => {
      beforeEach(() => {
        let loadable = false;
        collection = createRenameCollection((config) =>
          loadable ? createConfigItem(config.id) : null,
        );
        collection.parseItems([{ id: 'unloadable' }], 'dynamicModuleId');
        loadable = true;
        const [{ id }] = collection.keptConfigs.getEntries('dynamicModuleId');
        collection.keptConfigs.apply('dynamicModuleId', id);
      });

      it('should drop the kept config', () => {
        expect(collection.keptConfigs.getEntries('dynamicModuleId')).to.be
          .empty;
      });

      it('should serialize the loaded item once', () => {
        expect(serializedIds()).to.have.ordered.members(['unloadable']);
      });
    });
  });

  describe('preserving module configs', () => {
    it('keeps an edit and disposes of a frozen candidate during apply', () => {
      const destroy = sinon.spy();
      const collection = createRenameCollection((config) =>
        config.loadable
          ? Object.freeze(createConfigItem(config.id, destroy))
          : null,
      );
      collection.parseItems([{ id: 'a' }], 'm');
      const [entry] = collection.keptConfigs.getEntries('m');
      const edit = { id: 'b', loadable: true };
      expect(collection.keptConfigs.apply('m', entry.id, edit)).to.equal(
        'kept',
      );
      expect(collection.keptConfigs.getEntries('m')).to.eql([
        { ...entry, config: edit },
      ]);
      expect(collection.size).to.equal(0);
      expect(destroy).to.have.been.calledOnce;
      collection.destroy();
    });

    it('reserves an unresolved key for direct adds until explicitly removed', () => {
      const collection = createRenameCollection(() => null);
      const moduleId = 'dynamicModuleId';
      collection.parseItems([{ id: 'a' }], moduleId);
      const [entry] = collection.keptConfigs.getEntries(moduleId);
      const item = createConfigItem('a');
      expect(collection.add(item)).to.be.null;
      expect(collection.keptConfigs.getEntries(moduleId)).to.eql([entry]);
      collection.keptConfigs.remove(moduleId, entry.id);
      expect(collection.add(item)).to.equal(0);
      collection.destroy();
    });

    it('keeps the repaired owner before its duplicate even when the owner moves', () => {
      const collection = createRenameCollection((c) =>
        c.loadable ? createConfigItem(c.id) : null,
      );
      const duplicate = { id: 'a', attempt: 2 };
      const changes: string[] = [];
      collection.keptConfigs.changed.addEventListener((id) => {
        changes.push(id);
      });
      collection.parseItems(
        [{ id: 'a' }, duplicate, { id: 'b', loadable: true }],
        'm',
      );
      expect(changes).to.eql(['m', 'm']);
      expect(collection.serializeModule('m')).to.eql([
        { id: 'a' },
        duplicate,
        { id: 'b' },
      ]);
      const [owner] = collection.keptConfigs.getEntries('m');
      collection.keptConfigs.apply('m', owner.id, {
        id: 'a',
        loadable: true,
      });
      const item = collection.getByKey('a')!;
      collection.moveTo(item, 1);
      const saved = collection.serializeModule('m');
      expect(saved).to.eql([{ id: 'b' }, { id: 'a' }, duplicate]);
      const reloaded = createRenameCollection();
      reloaded.parseItems(saved, 'm');
      expect(reloaded.keptConfigs.getEntries('m')[0].config).to.eql(duplicate);
      reloaded.destroy();
      collection.destroy();
    });

    it('keeps the snapshot taken before deserializing, if a deserializer changes the passed config', () => {
      const input = { id: 'a' };
      const collection = createRenameCollection(() => {
        input.id = 'b';
        return null;
      });
      collection.parseItems([input], 'm');
      expect(collection.serializeModule('m')).to.eql([{ id: 'a' }]);
      expect(collection.hasModuleKey('m', 'a')).to.be.true;
      collection.destroy();
    });

    it('releases the reservation before notifying listeners of a repaired item', () => {
      const collection = createRenameCollection((c) =>
        c.loadable ? createConfigItem(c.id) : null,
      );
      collection.parseItems([{ id: 'a' }], 'dynamicModuleId');
      const [entry] = collection.keptConfigs.getEntries('dynamicModuleId');
      const events: string[] = [];
      collection.added.addEventListener((item) => {
        events.push(
          `added ${item.id} with ${collection.keptConfigs.getEntries('dynamicModuleId').length} kept`,
        );
      });
      collection.keptConfigs.changed.addEventListener((id) => {
        events.push(`changed ${id}`);
      });
      expect(
        collection.keptConfigs.apply('dynamicModuleId', entry.id, {
          id: 'b',
          loadable: true,
        }),
      ).to.equal('loaded');
      expect(events).to.eql(['added b with 0 kept', 'changed dynamicModuleId']);
      collection.destroy();
    });

    it('processes entries in order and keeps the config when a factory throws', () => {
      const trace: string[] = [];
      const collection = createRenameCollection((c) => {
        trace.push(`parse ${c.id}`);
        if (c.id === 'b') throw new Error('invalid config');
        return createConfigItem(c.id);
      });
      collection.added.addEventListener((item) => {
        trace.push(`added ${item.id}`);
      });
      collection.parseItems([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'm');
      expect(trace).to.eql([
        'parse a',
        'added a',
        'parse b',
        'parse c',
        'added c',
      ]);
      expect(collection.serializeModule('m')).to.eql([
        { id: 'a' },
        { id: 'b' },
        { id: 'c' },
      ]);
      expect(collection.keptConfigs.getEntries('m')[0].config).to.eql({
        id: 'b',
      });
      collection.destroy();
    });
  });

  describe('retrying one of two kept configs with the same key', () => {
    // a module with [a (unresolved), a (duplicate)]: a retry changes only the entry it is given by id
    let collection: ConfigCollection;
    let unresolvedId: string;
    let duplicateId: string;

    beforeEach(() => {
      collection = createRenameCollection((config) =>
        config.loadable ? createConfigItem(config.id) : null,
      );
      collection.parseItems(
        [
          { id: 'a', attempt: 1 },
          { id: 'a', attempt: 2 },
        ],
        'foo',
      );
      [{ id: unresolvedId }, { id: duplicateId }] =
        collection.keptConfigs.getEntries('foo');
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should keep the second as a duplicate', () => {
      expect(
        collection.keptConfigs.getEntries('foo').map(({ reason }) => reason),
      ).to.eql(['unresolved', 'duplicate']);
    });

    it('should keep the duplicate, once the first loads', () => {
      collection.keptConfigs.apply('foo', unresolvedId, {
        id: 'a',
        attempt: 1,
        loadable: true,
      });
      expect(collection.hasKey('a')).to.be.true;
      expect(collection.keptConfigs.getEntries('foo')).to.eql([
        {
          id: duplicateId,
          config: { id: 'a', attempt: 2 },
          reason: 'duplicate',
        },
      ]);
    });

    it('should report a conflict for the duplicate with its key, and change nothing', () => {
      const before = collection.keptConfigs.getEntries('foo');
      expect(
        collection.keptConfigs.apply('foo', duplicateId, {
          id: 'a',
          loadable: true,
        }),
      ).to.equal('conflict');
      expect(collection.keptConfigs.getEntries('foo')).to.eql(before);
      expect(collection.hasKey('a')).to.be.false;
    });

    it('should load the duplicate with its key, once the first is removed', () => {
      collection.keptConfigs.remove('foo', unresolvedId);
      const item = collection.keptConfigs.apply('foo', duplicateId, {
        id: 'a',
        loadable: true,
      });
      expect(item).to.equal('loaded');
      expect(collection.keptConfigs.getEntries('foo')).to.be.empty;
    });

    it('should change only the duplicate, if it fails with another key', () => {
      collection.keptConfigs.apply('foo', duplicateId, { id: 'b' });
      expect(collection.keptConfigs.getEntries('foo')).to.eql([
        {
          id: unresolvedId,
          config: { id: 'a', attempt: 1 },
          reason: 'unresolved',
        },
        { id: duplicateId, config: { id: 'b' }, reason: 'unresolved' },
      ]);
    });

    it('should load the duplicate with another key', () => {
      const item = collection.keptConfigs.apply('foo', duplicateId, {
        id: 'b',
        loadable: true,
      });
      expect(item).to.equal('loaded');
      expect(
        collection.keptConfigs.getEntries('foo').map(({ id }) => id),
      ).to.eql([unresolvedId]);
    });
  });

  describe('retrying with a deserializer returning a promise', () => {
    let errorStub: SinonStub;

    beforeEach(() => {
      errorStub = sinon.stub(getLogger('OverrideCollection'), 'error');
    });

    afterEach(() => {
      errorStub.restore();
    });

    it('should keep the entry right away and destroy the late item', async () => {
      let returnPromise = false;
      const destroy = sinon.spy();
      const collection = createRenameCollection((config) => {
        if (!returnPromise) {
          return null;
        }
        return returningPromise(() =>
          Promise.resolve(createConfigItem(config.id, destroy)),
        )(config);
      });
      collection.parseItems([{ id: 'a' }], 'foo');
      returnPromise = true;
      const [entry] = collection.keptConfigs.getEntries('foo');
      const result = collection.keptConfigs.apply('foo', entry.id);
      expect(result).to.equal('kept');
      expect(collection.keptConfigs.getEntries('foo')).to.eql([entry]);
      expect([...collection]).to.be.empty;
      await flushPromises();
      expect(destroy).to.have.been.calledOnce;
      expect([...collection]).to.be.empty;
      collection.destroy();
    });
  });

  describe('hasModuleKey', () => {
    let collection: ConfigCollection;

    beforeEach(() => {
      collection = createRenameCollection((config) =>
        config.id === 'unloadable' ? null : createConfigItem(config.id),
      );
      collection.parseItems(
        [{ id: 'loaded' }, { id: 'unloadable' }, { id: 'shadowed' }],
        'foo',
      );
      collection.parseItems([{ id: 'shadowed' }], 'bar');
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should be true for the key of a loaded item of the module', () => {
      expect(collection.hasModuleKey('foo', 'loaded')).to.be.true;
    });

    it('should be true for the key of a kept config of the module', () => {
      expect(collection.hasModuleKey('foo', 'unloadable')).to.be.true;
    });

    it('should be true for the key of a shadow of the module', () => {
      expect(collection.hasModuleKey('foo', 'shadowed')).to.be.true;
    });

    it('should be true for the key of the item, which shadows the config of another module', () => {
      expect(collection.hasModuleKey('bar', 'shadowed')).to.be.true;
    });

    it('should be false for the keys of another module', () => {
      expect(collection.hasModuleKey('bar', 'loaded')).to.be.false;
      expect(collection.hasModuleKey('bar', 'unloadable')).to.be.false;
    });

    it('should be false for an unknown key', () => {
      expect(collection.hasModuleKey('foo', 'unknown')).to.be.false;
    });
  });

  describe('overriding with an item, whose module holds its key with a shadow', () => {
    let collection: ConfigCollection;
    let logWarning: SinonStub;
    let overridden: ConfigItem | null;

    beforeEach(() => {
      collection = createRenameCollection();
      collection.parseItems([{ id: 'x' }], 'foo');
      collection.parseItems([{ id: 'x' }], 'bar');
      const item = createConfigItem('x');
      item[moduleIdSymbol] = 'foo';
      logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
      overridden = collection.override(item);
      logWarning.restore();
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should not override', () => {
      expect(overridden).to.be.null;
      expect(collection.getByKey('x')?.[moduleIdSymbol]).to.equal('bar');
    });

    it('should log a warning', () => {
      expect(logWarning).to.have.been.calledOnce;
    });

    it('should serialize the shadow of the module once', () => {
      expect(collection.serializeModule('foo')).to.eql([{ id: 'x' }]);
    });
  });

  describe('a shadow, which cannot be restored', () => {
    let collection: ConfigCollection;
    let restorable: boolean;

    beforeEach(() => {
      restorable = true;
      collection = createRenameCollection((config) =>
        restorable ? createConfigItem(config.id) : null,
      );
      collection.parseItems([{ id: 'x' }], 'foo');
      collection.parseItems([{ id: 'x' }], 'bar');
      restorable = false;
      collection.removeModule('bar');
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should not hold an item with the key', () => {
      expect(collection.hasKey('x')).to.be.false;
    });

    it('should keep the shadow for its module', () => {
      expect(collection.keptConfigs.getEntries('foo')).to.eql([
        {
          id: collection.keptConfigs.getEntries('foo')[0].id,
          config: { id: 'x' },
          reason: 'unresolved',
        },
      ]);
    });

    it('should serialize the shadow with its module', () => {
      expect(collection.serializeModule('foo')).to.eql([{ id: 'x' }]);
    });

    it('should hold the key for its module', () => {
      expect(collection.hasModuleKey('foo', 'x')).to.be.true;
    });

    it('should load it, once it is retried and can be deserialized', () => {
      restorable = true;
      const [{ id }] = collection.keptConfigs.getEntries('foo');
      collection.keptConfigs.apply('foo', id);
      expect(collection.getByKey('x')?.[moduleIdSymbol]).to.equal('foo');
      expect(collection.keptConfigs.getEntries('foo')).to.be.empty;
    });
  });

  describe('synchronous parseItems', () => {
    let collection: ConfigCollection;
    const parse = (configs: unknown, moduleId = 'foo'): unknown =>
      (collection.parseItems as (c: unknown, m: string) => unknown)(
        configs,
        moduleId,
      );

    afterEach(() => {
      collection.destroy();
    });

    it('completes a populated batch before returning', () => {
      collection = createRenameCollection((config) =>
        config.id === 'b' ? null : createConfigItem(config.id),
      );
      expect(parse([{ id: 'a' }, { id: 'b' }])).to.be.undefined;
      expect(collection.hasKey('a')).to.be.true;
      expect(
        collection.keptConfigs.getEntries('foo').map((e) => e.config),
      ).to.eql([{ id: 'b' }]);
    });

    it('keeps the config of a frozen candidate and loads its neighbours', () => {
      const destroy = sinon.spy();
      collection = createRenameCollection(({ id }) =>
        id === 'b'
          ? Object.freeze(createConfigItem(id, destroy))
          : createConfigItem(id),
      );
      const configs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
      parse(configs);
      expect([...collection].map((item) => item.id)).to.eql(['a', 'c']);
      expect(
        collection.keptConfigs.getEntries('foo').map((e) => e.config),
      ).to.eql([{ id: 'b' }]);
      expect(collection.serializeModule('foo')).to.eql(configs);
      expect(destroy).to.have.been.calledOnce;
    });

    it('completes an empty batch immediately', () => {
      collection = createRenameCollection();
      const changed = sinon.spy();
      collection.keptConfigs.changed.addEventListener(changed);
      expect(parse([])).to.be.undefined;
      expect(collection.size).to.equal(0);
      expect(changed).to.not.have.been.called;
    });

    it('completes an undefined batch immediately', () => {
      collection = createRenameCollection();
      expect(parse(undefined)).to.be.undefined;
      expect(collection.size).to.equal(0);
      expect(collection.serializeModule('foo')).to.be.empty;
    });

    it('skips null and undefined entries and loads their neighbours', () => {
      const deserialize = sinon.spy((config: ItemConfig) =>
        createConfigItem(config.id),
      );
      collection = createRenameCollection(deserialize);
      const logError = sinon.stub(getLogger('OverrideCollection'), 'error');
      parse([{ id: 'a' }, null, undefined, { id: 'b' }]);
      logError.restore();
      expect(logError.args.map(([message]) => message)).to.eql([
        'Skipping the empty config at index 1 of module foo',
        'Skipping the empty config at index 2 of module foo',
      ]);
      expect(deserialize).to.have.been.calledTwice;
      expect(collection.keptConfigs.getEntries('foo')).to.be.empty;
      expect(collection.serializeModule('foo')).to.eql([
        { id: 'a' },
        { id: 'b' },
      ]);
    });

    it('completes an entirely uncloneable batch immediately, without loading or keeping it', () => {
      const deserialize = sinon.spy((config: ItemConfig) =>
        createConfigItem(config.id),
      );
      collection = createRenameCollection(deserialize);
      const logError = sinon.stub(getLogger('OverrideCollection'), 'error');
      const result = parse([
        { id: 'a', fn: (): void => {} },
        { id: 'b', fn: (): void => {} },
      ]);
      logError.restore();
      expect(result).to.be.undefined;
      expect(deserialize).to.not.have.been.called;
      expect(collection.size).to.equal(0);
      expect(collection.keptConfigs.getEntries('foo')).to.be.empty;
      expect(logError).to.have.been.calledTwice;
    });

    describe('with a deserializer returning a promise', () => {
      let errorStub: SinonStub;
      let warningStub: SinonStub;

      beforeEach(() => {
        errorStub = sinon.stub(getLogger('OverrideCollection'), 'error');
        warningStub = sinon.stub(getLogger('OverrideCollection'), 'warning');
      });

      afterEach(() => {
        errorStub.restore();
        warningStub.restore();
      });

      it('keeps the config right away, never inserting the promise or the late item', async () => {
        const destroy = sinon.spy();
        collection = createRenameCollection((config) =>
          config.id === 'b'
            ? returningPromise(() =>
                Promise.resolve(createConfigItem('b', destroy)),
              )(config)
            : createConfigItem(config.id),
        );
        const added = sinon.spy();
        collection.added.addEventListener(added);
        expect(parse([{ id: 'a' }, { id: 'b' }, { id: 'c' }])).to.be.undefined;
        const loaded = (): string[] => [...collection].map((i) => i.id);
        expect(loaded()).to.have.ordered.members(['a', 'c']);
        expect(collection.keptConfigs.getEntries('foo')).to.eql([
          {
            id: collection.keptConfigs.getEntries('foo')[0].id,
            config: { id: 'b' },
            reason: 'unresolved',
          },
        ]);
        expect(errorStub).to.have.been.calledWithMatch(
          'deserialization must be synchronous',
        );

        await flushPromises();
        expect(destroy).to.have.been.calledOnce;
        expect(loaded()).to.have.ordered.members(['a', 'c']);
        expect(added).to.have.been.calledTwice;
        expect(collection.serializeModule('foo')).to.eql([
          { id: 'a' },
          { id: 'b' },
          { id: 'c' },
        ]);
      });

      it('handles a rejection, keeping the config', async () => {
        collection = createRenameCollection(
          returningPromise(() => Promise.reject(new Error('late failure'))),
        );
        parse([{ id: 'a' }]);
        expect(collection.size).to.equal(0);
        expect(collection.hasModuleKey('foo', 'a')).to.be.true;
        await flushPromises();
        expect(errorStub).to.have.been.calledWithMatch(
          'The promise of the deserializer rejected',
        );
        expect(collection.size).to.equal(0);
        expect(collection.serializeModule('foo')).to.eql([{ id: 'a' }]);
      });

      it('does not add a late item, even after the collection is destroyed', async () => {
        const destroy = sinon.spy();
        const destroyedCollection = createRenameCollection(
          returningPromise((config) =>
            Promise.resolve(createConfigItem(config.id, destroy)),
          ),
        );
        destroyedCollection.parseItems([{ id: 'a' }], 'foo');
        destroyedCollection.destroy();
        // for afterEach
        collection = createRenameCollection();
        await flushPromises();
        expect(destroy).to.have.been.calledOnce;
        expect(destroyedCollection.size).to.equal(0);
      });
    });
  });

  describe('overriding an item of the same module', () => {
    // a module cannot shadow its own item: the shadow would bring an outdated version back once the item is removed
    let collection: TestCollection;
    let logWarning: SinonStub;

    function createItem(moduleId?: string, version = 1): TestItem {
      const item = new VcsObject({ name: 'foo', properties: { version } });
      if (moduleId) {
        item[moduleIdSymbol] = moduleId;
      }
      return item;
    }

    beforeEach(() => {
      logWarning = sinon.stub(getLogger('OverrideCollection'), 'warning');
      collection = makeTestCollection(
        new Collection<TestItem>(),
        getModuleId,
        undefined,
        (option) => new VcsObject(option),
      );
    });

    afterEach(() => {
      logWarning.restore();
      destroyCollection(collection);
    });

    describe('if the item has the module id of the existing item', () => {
      let existing: TestItem;
      let item: TestItem;
      let returned: TestItem | null;
      let replaced: SinonSpy;

      beforeEach(() => {
        existing = createItem('foo');
        collection.add(existing);
        replaced = sinon.spy();
        collection.replaced.addEventListener(replaced);
        item = createItem('foo', 2);
        returned = collection.override(item);
      });

      it('should return null', () => {
        expect(returned).to.be.null;
      });

      it('should keep the existing item', () => {
        expect(collection.getByKey('foo')).to.equal(existing);
        expect(existing.isDestroyed).to.not.be.true;
      });

      it('should not keep a shadow, nor raise replaced', () => {
        expect(collection.getShadowedItems('foo')).to.be.empty;
        expect(replaced).to.not.have.been.called;
      });

      it('should log a warning', () => {
        expect(logWarning).to.have.been.calledOnce;
      });

      it('should leave the rejected item to the caller', () => {
        expect(item.isDestroyed).to.not.be.true;
        item.destroy?.();
      });

      it('should not bring an older version back, once the item of the module is removed', () => {
        collection.remove(existing);
        expect(collection.hasKey('foo')).to.be.false;
      });
    });

    describe('if the item has no module id, and the existing item belongs to the active dynamic module', () => {
      it('should return null and keep the existing item', () => {
        const existing = createItem('dynamicModuleId');
        collection.add(existing);
        const item = createItem(undefined, 2);
        expect(collection.override(item)).to.be.null;
        expect(collection.getByKey('foo')).to.equal(existing);
        item.destroy?.();
      });
    });

    describe('if the item has no module id, and the existing item belongs to another module (control)', () => {
      it('should shadow the existing item for the active dynamic module', () => {
        collection.add(createItem('foo'));
        const item = createItem(undefined, 2);
        expect(collection.override(item)).to.equal(item);
        expect(item[moduleIdSymbol]).to.equal('dynamicModuleId');
        expect(collection.getShadowedItems('foo')).to.have.lengthOf(1);
      });
    });

    describe('if parseItems gets two configs with the same key', () => {
      it('skips the factory for a known duplicate', () => {
        const created: TestItem[] = [];
        const parsing = makeTestCollection(
          new Collection<TestItem>(),
          getModuleId,
          undefined,
          (option) => {
            const item = new VcsObject(option);
            created.push(item);
            return item;
          },
        );
        parsing.parseItems([{ name: 'foo' }, { name: 'foo' }], 'foo');
        expect(created).to.have.length(1);
        expect(parsing.keptConfigs.getEntries('foo')[0].reason).to.equal(
          'duplicate',
        );
        expect(parsing.getByKey('foo')).to.equal(created[0]);
        destroyCollection(parsing);
      });
    });
  });

  describe('the order of events of renameItem', () => {
    // renamed is raised before the source is removed: a listener that follows an item through renamed no longer
    // matches the source once removed is raised, so it needs no renaming flag to tell a rename from a removal
    let collection: ConfigCollection;

    function addOwned(id: string, destroy?: () => void): ConfigItem {
      const item = createConfigItem(id, destroy);
      item[moduleIdSymbol] = 'dynamicModuleId';
      collection.add(item);
      return item;
    }

    /** follows an item by its key, as the starting item of a module does */
    function track(key: string): { key: string | null } {
      const tracked: { key: string | null } = { key };
      collection.renamed.addEventListener(({ oldKey, newKey }) => {
        if (oldKey === tracked.key) {
          tracked.key = newKey;
        }
      });
      collection.removed.addEventListener((item) => {
        if (item.id === tracked.key) {
          tracked.key = null;
        }
      });
      return tracked;
    }

    beforeEach(() => {
      collection = createRenameCollection();
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should let a listener follow the renamed item, without taking the rename for a removal', () => {
      const tracked = track('a');
      collection.renameItem(addOwned('a'), 'x');
      expect(tracked.key).to.equal('x');
    });
  });

  describe('renameItem without a collision in an indexed collection', () => {
    // the replacement is added right after the source, not added elsewhere and moved there
    let collection: ConfigCollection;
    let source: ConfigItem;

    function addOwned(id: string): ConfigItem {
      const item = createConfigItem(id);
      item[moduleIdSymbol] = 'dynamicModuleId';
      collection.add(item);
      return item;
    }

    beforeEach(() => {
      collection = createRenameCollection();
      source = addOwned('a');
      addOwned('b');
    });

    afterEach(() => {
      collection.destroy();
    });

    it('should not raise moved', () => {
      const moved = sinon.spy();
      collection.moved.addEventListener(moved);
      collection.renameItem(source, 'x');
      expect(moved).to.not.have.been.called;
    });

    it('should add the replacement right after the source', () => {
      let indexWhenAdded: number | undefined;
      collection.added.addEventListener((item) => {
        indexWhenAdded = collection.indexOf(item);
      });
      collection.renameItem(source, 'x');
      expect(indexWhenAdded).to.equal(1);
    });

    it('should put the renamed item at the position of the source (control)', () => {
      collection.renameItem(source, 'x');
      expect([...collection].map((item) => item.id)).to.have.ordered.members([
        'x',
        'b',
      ]);
    });
  });

  describe('once the source has left the collection', () => {
    // A throw means nothing changed. Once the source is removed, replaceConfig and renameItem commit: errors of
    // destroy and of listeners are logged, and the replacement is returned.
    let collection: ConfigCollection;
    let source: ConfigItem;
    let logError: SinonStub;
    let logListenerError: SinonStub;

    function addOwned(id: string, destroy?: () => void): ConfigItem {
      const item = createConfigItem(id, destroy);
      item[moduleIdSymbol] = 'dynamicModuleId';
      collection.add(item);
      return item;
    }

    function tryReplace(): { error?: unknown; replacement?: ConfigItem } {
      try {
        return { replacement: collection.replaceConfig(source, { id: 'a' }) };
      } catch (error) {
        return { error };
      }
    }

    function tryRename(): { error?: unknown; replacement?: ConfigItem } {
      try {
        return { replacement: collection.renameItem(source, 'x') };
      } catch (error) {
        return { error };
      }
    }

    beforeEach(() => {
      logError = sinon.stub(getLogger('OverrideCollection'), 'error');
      logListenerError = sinon.stub(getLogger('VcsEvent'), 'error');
    });

    afterEach(() => {
      logError.restore();
      logListenerError.restore();
      collection.destroy();
    });

    describe('replaceConfig, if destroying the source throws', () => {
      beforeEach(() => {
        collection = createConfigCollection();
        source = addOwned('a', () => {
          throw new Error('destroy');
        });
      });

      it('should not throw', () => {
        expect(tryReplace().error).to.be.undefined;
      });

      it('should return the replacement, which is at the key', () => {
        const { replacement } = tryReplace();
        expect(replacement).to.exist;
        expect(collection.getByKey('a')).to.equal(replacement);
      });

      it('should log the error', () => {
        tryReplace();
        expect(logError).to.have.been.calledOnce;
      });
    });

    describe('replaceConfig, if an added listener throws', () => {
      beforeEach(() => {
        collection = createConfigCollection();
        source = addOwned('a');
        collection.added.addEventListener(() => {
          throw new Error('added listener');
        });
      });

      it('should not throw', () => {
        expect(tryReplace().error).to.be.undefined;
      });

      it('should return the replacement, which is at the key', () => {
        const { replacement } = tryReplace();
        expect(replacement).to.exist;
        expect(collection.getByKey('a')).to.equal(replacement);
      });

      it('should log the error', () => {
        tryReplace();
        expect(logListenerError).to.have.been.calledOnce;
        expect(logError).to.not.have.been.called;
      });
    });

    describe('renameItem, if an added listener throws', () => {
      beforeEach(() => {
        collection = createRenameCollection();
        source = addOwned('a');
        collection.added.addEventListener(() => {
          throw new Error('added listener');
        });
      });

      it('should not throw', () => {
        expect(tryRename().error).to.be.undefined;
      });

      it('should not keep the source next to the renamed item', () => {
        tryRename();
        expect([...collection].map((item) => item.id)).to.have.ordered.members([
          'x',
        ]);
      });

      it('should log the error', () => {
        tryRename();
        expect(logListenerError).to.have.been.calledOnce;
        expect(logError).to.not.have.been.called;
      });
    });

    describe('renameItem onto an inherited key, if an added listener throws', () => {
      beforeEach(() => {
        collection = createRenameCollection();
        const inherited = createConfigItem('x');
        inherited[moduleIdSymbol] = 'inheritedModule';
        collection.add(inherited);
        source = addOwned('a');
        collection.added.addEventListener(() => {
          throw new Error('added listener');
        });
      });

      it('should return the renamed item, which shadows the inherited one', () => {
        const { error, replacement } = tryRename();
        expect(error).to.be.undefined;
        expect(collection.getByKey('x')).to.equal(replacement);
        expect([...collection].map(itemLabel)).to.have.ordered.members([
          'x:dynamicModuleId',
        ]);
        expect(logListenerError).to.have.been.calledOnce;
      });
    });

    describe('renameItem, if destroying the source throws', () => {
      beforeEach(() => {
        collection = createRenameCollection();
        source = addOwned('a', () => {
          throw new Error('destroy');
        });
      });

      it('should return the renamed item, which is at the new key', () => {
        const { error, replacement } = tryRename();
        expect(error).to.be.undefined;
        expect(collection.getByKey('x')).to.equal(replacement);
        expect(collection.has(source)).to.be.false;
      });
    });
  });

  describe('destroying items that leave the collection', () => {
    // one convention wherever the collection destroys an item: skip an item a listener already destroyed
    // (isDestroyed), and log an error of destroy instead of throwing it
    let collection: TestCollection;
    let logError: SinonStub;

    function createItem(
      name: string,
      moduleId: string,
      destroy: () => void = (): void => {},
    ): TestItem {
      const item: TestItem = { name };
      item[moduleIdSymbol] = moduleId;
      item.destroy = (): void => {
        destroy();
        item.isDestroyed = true;
      };
      return item;
    }

    beforeEach(() => {
      logError = sinon.stub(getLogger('OverrideCollection'), 'error');
      collection = makeTestCollection(
        new Collection<TestItem>(),
        () => 'dynamicModuleId',
        (item) => ({ name: item.name }),
      );
    });

    afterEach(() => {
      logError.restore();
      collection.destroy();
    });

    describe('override', () => {
      it('should not destroy the shadowed item a second time, if a replaced listener destroyed it', () => {
        const destroy = sinon.spy();
        collection.add(createItem('a', 'otherModule', destroy));
        collection.replaced.addEventListener(({ old }) => {
          old.destroy?.();
        });
        collection.override(createItem('a', 'dynamicModuleId'));
        expect(destroy).to.have.been.calledOnce;
      });

      it('should add the item, if destroying the shadowed item throws', () => {
        collection.add(
          createItem('a', 'otherModule', () => {
            throw new Error('destroy');
          }),
        );
        const item = createItem('a', 'dynamicModuleId');
        expect(collection.override(item)).to.equal(item);
        expect(collection.getByKey('a')).to.equal(item);
        expect(logError).to.have.been.calledOnce;
      });
    });

    describe('removeModule', () => {
      it('should not destroy an item a second time, if a removed listener destroyed it', () => {
        const destroy = sinon.spy();
        collection.add(createItem('a', 'otherModule', destroy));
        collection.removed.addEventListener((item) => {
          item.destroy?.();
        });
        collection.removeModule('otherModule');
        expect(destroy).to.have.been.calledOnce;
      });
    });

    describe('replaceConfig', () => {
      it('should reject with the reason, if destroying the replacement it does not use throws', () => {
        const replacing = createConfigCollection((config): ConfigItem =>
          createConfigItem(config.id, () => {
            throw new Error('destroy');
          }),
        );
        const existing = createConfigItem('old');
        existing[moduleIdSymbol] = 'dynamicModuleId';
        replacing.add(existing);
        const error = getError(() =>
          replacing.replaceConfig(existing, { id: 'new' }),
        );
        expect(error.message).to.include('renameItem');
        expect(replacing.getByKey('old')).to.equal(existing);
        replacing.destroy();
      });
    });
  });

  describe('configs passed to replaceConfig, deserializeItem and parseItems', () => {
    // The collection works on its own copy of a config, as it does for a config it cannot deserialize: the caller still
    // owns what it passed. Otherwise, with the default deserializer the config becomes the item, and changing the
    // config changes the item behind the collection's back.
    let collection: TestCollection;

    function addOwned(name: string): TestItem {
      const item: TestItem = { name };
      item[moduleIdSymbol] = 'dynamicModuleId';
      collection.override(item);
      return item;
    }

    afterEach(() => {
      collection.destroy();
    });

    describe('with the default deserializer', () => {
      beforeEach(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          () => 'dynamicModuleId',
        );
      });

      describe('replaceConfig', () => {
        let config: VcsObjectOptions;
        let replacement: TestItem;

        beforeEach(() => {
          addOwned('b');
          config = { name: 'a' };
          replacement = collection.replaceConfig(addOwned('a'), config);
        });

        it('should not insert the passed config itself', () => {
          expect(replacement).to.not.equal(config);
        });

        it('should keep the key of the item, if the caller changes the config afterwards', () => {
          config.name = 'b';
          expect(collection.getByKey('a')).to.equal(replacement);
        });
      });

      describe('replaceConfig of an item, which shadows an item of another module', () => {
        it('should restore the shadow once the item is removed, if the caller changed the config', () => {
          collection.parseItems([{ name: 'a' }], 'otherModule');
          const config: VcsObjectOptions = { name: 'a' };
          const replacement = collection.replaceConfig(addOwned('a'), config);
          config.name = 'b';
          collection.remove(replacement);
          expect(collection.getByKey('a')?.[moduleIdSymbol]).to.equal(
            'otherModule',
          );
        });
      });

      describe('deserializeItem', () => {
        it('should not return the passed config itself', () => {
          const config: VcsObjectOptions = { name: 'a' };
          expect(collection.deserializeItem(config)).to.not.equal(config);
        });

        it('should keep the key of the added item, if the caller changes the config afterwards', () => {
          addOwned('b');
          const config: VcsObjectOptions = { name: 'a' };
          collection.add(collection.deserializeItem(config));
          config.name = 'b';
          expect(collection.getByKey('a')).to.exist;
        });

        it('should keep the top-level symbol keys of the config, as plugin configs carry them', () => {
          const marker = Symbol('marker');
          const config = { name: 'a', [marker]: 'value' };
          const item: Record<symbol, unknown> =
            collection.deserializeItem(config);
          expect(item).to.not.equal(config);
          expect(item[marker]).to.equal('value');
        });

        it('should throw for a config holding a function', () => {
          const config = { name: 'a', callback: (): void => {} };
          expect(() => collection.deserializeItem(config)).to.throw();
        });

        it('should throw for a proxy, as a reactive config of Vue', () => {
          const config = new Proxy({ name: 'a' }, {});
          expect(() => collection.deserializeItem(config)).to.throw();
        });

        it('should copy a class instance as a plain object', () => {
          const config = { name: 'a', nested: new VcsObject({ name: 'b' }) };
          const item: Record<string, unknown> =
            collection.deserializeItem(config);
          expect(item.nested).to.not.be.an.instanceOf(VcsObject);
          expect(item.nested).to.have.property('name', 'b');
        });
      });

      describe('parseItems', () => {
        it('should keep the key of a parsed item, if the caller changes the config afterwards', () => {
          const config: VcsObjectOptions = { name: 'a' };
          collection.parseItems([config], 'otherModule');
          config.name = 'b';
          expect(collection.getByKey('a')).to.exist;
        });
      });
    });

    describe('with a deserializer, which keeps nested objects of the config, as VcsObject keeps its properties', () => {
      beforeEach(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          () => 'dynamicModuleId',
          undefined,
          (options) => new VcsObject(options),
        );
      });

      it('should not share the properties of a config passed to replaceConfig', () => {
        const properties: Record<string, unknown> = { title: 'original' };
        const replacement = collection.replaceConfig(addOwned('a'), {
          name: 'a',
          properties,
        });
        properties.title = 'changed';
        expect(replacement.properties).to.have.property('title', 'original');
      });

      it('should not share the properties of a config passed to deserializeItem', () => {
        const properties: Record<string, unknown> = { title: 'original' };
        const item = collection.deserializeItem({ name: 'a', properties });
        properties.title = 'changed';
        expect(item.properties).to.have.property('title', 'original');
      });
    });

    describe('a config parseItems cannot deserialize (control)', () => {
      beforeEach(() => {
        collection = makeTestCollection(
          new Collection<TestItem>(),
          () => 'dynamicModuleId',
          undefined,
          () => null,
        );
      });

      it('should be kept as a copy', () => {
        const config: VcsObjectOptions = { name: 'unloadable' };
        collection.parseItems([config], 'dynamicModuleId');
        config.name = 'changed';
        expect(
          getNotLoadedConfigs(collection, 'dynamicModuleId'),
        ).to.deep.equal([{ name: 'unloadable' }]);
      });

      it('should be handed out as a copy', () => {
        collection.parseItems([{ name: 'unloadable' }], 'dynamicModuleId');
        const [kept] = getNotLoadedConfigs(collection, 'dynamicModuleId');
        kept.name = 'changed';
        expect(
          getNotLoadedConfigs(collection, 'dynamicModuleId'),
        ).to.deep.equal([{ name: 'unloadable' }]);
      });
    });
  });

  describe('the collection contract of an override collection', () => {
    let collection: ConfigCollection;

    function addFrom(id: string, moduleId: string): ConfigItem {
      const item = createConfigItem(id);
      item[moduleIdSymbol] = moduleId;
      collection.override(item);
      return item;
    }

    beforeEach(() => {
      collection = createConfigCollection();
    });

    afterEach(() => {
      collection.destroy();
    });

    it('assigns the owner before the first added listener is called', () => {
      const indexed = new IndexedCollection<ConfigItem>(configUniqueKey);
      let owner: string | undefined;
      // registered before the collection is made an override collection
      indexed.added.addEventListener((item) => {
        owner = item[moduleIdSymbol];
      });
      const overrideCollection = makeOverrideCollection<
        ConfigItem,
        IndexedCollection<ConfigItem>,
        ItemConfig
      >(indexed, { getDynamicModuleId: () => 'dynamicModuleId' });
      overrideCollection.add(createConfigItem('a'));
      expect(owner).to.equal('dynamicModuleId');
      overrideCollection.destroy();
    });

    it('returns whether remove removed the item', () => {
      const item = addFrom('a', 'dynamicModuleId');
      expect(collection.remove(item)).to.be.true;
      expect(collection.remove(item)).to.be.false;
    });

    it('destroys a removed item after removed is raised and before its shadow is restored', () => {
      addFrom('a', 'base');
      const events: string[] = [];
      const item = createConfigItem('a', () => {
        events.push('destroyed');
      });
      collection.override(item);
      collection.removed.addEventListener(() => {
        events.push('removed');
      });
      collection.added.addEventListener(() => {
        events.push('added');
      });
      collection.remove(item);
      expect(events).to.have.ordered.members(['removed', 'destroyed', 'added']);
    });

    it('does not destroy an item, which is not in the collection', () => {
      const destroy = sinon.spy();
      addFrom('a', 'dynamicModuleId');
      expect(collection.remove(createConfigItem('a', destroy))).to.be.false;
      expect(destroy).to.not.have.been.called;
    });

    it('destroys all items on clear, after removed is raised for each of them', () => {
      const events: string[] = [];
      ['a', 'b'].forEach((id) => {
        collection.add(
          createConfigItem(id, () => {
            events.push(`destroyed ${id}`);
          }),
        );
      });
      collection.removed.addEventListener(({ id }) => {
        events.push(`removed ${id}`);
      });
      collection.clear();
      expect(events).to.have.ordered.members([
        'removed a',
        'removed b',
        'destroyed a',
        'destroyed b',
      ]);
    });

    it('does not remove another item with the key, nor restore its shadow', () => {
      addFrom('a', 'base');
      const item = addFrom('a', 'dynamicModuleId');
      const impostor = createConfigItem('a');
      expect(collection.remove(impostor)).to.be.false;
      expect(collection.getByKey('a')).to.equal(item);
      expect(collection.getShadowedItems('base')).to.have.length(1);
    });

    it('restores a shadow at the position of the removed item, without writing to the item', () => {
      addFrom('first', 'base');
      addFrom('a', 'base');
      addFrom('last', 'base');
      const item = addFrom('a', 'dynamicModuleId');
      const symbols = Object.getOwnPropertySymbols(item);
      expect(collection.remove(item)).to.be.true;
      expect([...collection].map(itemLabel)).to.have.ordered.members([
        'first:base',
        'a:base',
        'last:base',
      ]);
      expect(Object.getOwnPropertySymbols(item)).to.have.members(symbols);
    });

    it('discards shadows and kept configs before raising removed on clear, and restores nothing', () => {
      addFrom('a', 'base');
      addFrom('a', 'dynamicModuleId');
      const unloadable = createConfigCollection((config) =>
        config.loadable === false ? null : createConfigItem(config.id),
      );
      unloadable.parseItems([{ id: 'kept', loadable: false }], 'base');
      expect(unloadable.keptConfigs.getEntries('base')).to.have.length(1);

      let shadowsInListener: number | undefined;
      collection.removed.addEventListener(() => {
        shadowsInListener = collection.getShadowedItems('base').length;
      });
      let keptInListener: number | undefined;
      unloadable.removed.addEventListener(() => {
        keptInListener = unloadable.keptConfigs.getEntries('base').length;
      });
      unloadable.add(createConfigItem('b'));
      collection.clear();
      unloadable.clear();
      expect(shadowsInListener).to.equal(0);
      expect(keptInListener).to.equal(0);
      expect(collection.size).to.equal(0);
      unloadable.destroy();
    });
  });

  describe('module ownership and restoration', () => {
    type Config = { name: string; value: number };
    type Item = Config & OverrideCollectionItem;
    const config = (name: string, value: number): Config => ({ name, value });
    const owned = (name: string, value: number, moduleId: string): Item => ({
      ...config(name, value),
      [moduleIdSymbol]: moduleId,
    });
    class Items extends IndexedCollection<Item> {
      reject?: number;
      protected _replace(
        old: Item | undefined,
        item: Item,
        index?: number | null,
      ): number | null {
        return this.reject === item.value
          ? null
          : super._replace(old, item, index);
      }
    }

    let modules: string[];
    let active: string;
    let collection: OverrideCollection<Item, Items, Config>;
    let failed: Set<number>;
    let destroyed: number[];
    let factories: number[];
    let throwOnSave: number | undefined;
    const create = (): typeof collection =>
      makeOverrideCollection<Item, Items, Config>(new Items(), {
        getDynamicModuleId: () => active,
        compareModulePriority: (a, b) =>
          modules.indexOf(a) - modules.indexOf(b),
        serializeItem: ({ name, value }) => {
          if (throwOnSave === value) throw new Error('save failed');
          return config(name, value);
        },
        deserializeItem: ({ name, value }) => {
          factories.push(value);
          if (failed.has(value)) return null;
          return {
            name,
            value,
            destroy: (): void => {
              destroyed.push(value);
            },
          };
        },
      });

    beforeEach(() => {
      modules = ['base', 'a', 'b', 'c'];
      active = 'a';
      destroyed = [];
      failed = new Set();
      factories = [];
      throwOnSave = undefined;
      collection = create();
    });

    afterEach(() => {
      collection.destroy();
    });

    // Type checks only. Consumers can subscribe but cannot replace events or rewrite their payloads.
    function checkEvents(c: typeof collection): void {
      c.replaced.addEventListener((event) => {
        // @ts-expect-error readonly payload
        event.old = event.new;
      });
      c.renamed.addEventListener((event) => {
        // @ts-expect-error readonly keys
        event.oldKey = event.newKey;
      });
      // @ts-expect-error readonly event
      c.replaced = collection.replaced;
      // @ts-expect-error readonly event
      c.renamed = collection.renamed;
      // @ts-expect-error readonly event
      c.shadowsChanged = collection.shadowsChanged;
    }
    checkEvents;

    it('preserves a symbol key through plain serialization and restoration', () => {
      const c = makeOverrideCollection<TestItem>(
        new Collection<TestItem>(uniqueSymbol),
        { getDynamicModuleId: getModuleId },
      );
      const original = { name: 'old', [uniqueSymbol]: 'shared' };
      c.parseItems([original], 'base');
      c.override({ name: 'new', [uniqueSymbol]: 'shared' });
      expect(c.serializeModule('base')).to.eql([original]);
      c.removeModule(getModuleId());
      expect(c.getByKey('shared')?.name).to.equal('old');
      c.destroy();
    });

    it('checks a generated key against live and shadow owners on repair', () => {
      let generated: string | undefined;
      const dispose = sinon.spy();
      const c = makeOverrideCollection<
        TestItem,
        Collection<TestItem>,
        VcsObjectOptions
      >(new Collection<TestItem>(), {
        getDynamicModuleId: () => active,
        compareModulePriority: (a, b) =>
          modules.indexOf(a) - modules.indexOf(b),
        serializeItem: (item) => ({ name: item.name }),
        deserializeItem: (input) => {
          const name = input.name ?? generated;
          return name ? { name, destroy: dispose } : null;
        },
      });
      c.parseItems([{}, {}, { name: 'mine' }], 'a');
      c.parseItems([{ name: 'mine' }, { name: 'later' }], 'b');
      const [first, second] = c.keptConfigs.getEntries('a');
      dispose.resetHistory();
      generated = 'mine';
      expect(c.keptConfigs.apply('a', first.id)).to.equal('conflict');
      generated = 'later';
      expect(c.keptConfigs.apply('a', second.id)).to.equal('conflict');
      expect(dispose.callCount).to.equal(2);
      expect(c.keptConfigs.getEntries('a')).to.eql([first, second]);
      generated = 'free';
      expect(c.keptConfigs.apply('a', second.id)).to.equal('loaded');
      expect(c.keptConfigs.getEntries('a')).to.eql([first]);
      expect(c.hasModuleKey('a', 'free')).to.be.true;
      c.destroy();
    });

    describe('if the deserializer generates a key, which is taken', () => {
      let dispose: sinon.SinonSpy;
      let c: OverrideCollection<
        TestItem,
        Collection<TestItem>,
        VcsObjectOptions
      >;

      beforeEach(() => {
        dispose = sinon.spy();
        c = makeOverrideCollection<
          TestItem,
          Collection<TestItem>,
          VcsObjectOptions
        >(new Collection<TestItem>(), {
          getDynamicModuleId: () => active,
          compareModulePriority: (a, b) =>
            modules.indexOf(a) - modules.indexOf(b),
          deserializeItem: ({ name }) => ({
            name: name ?? 'x',
            destroy: dispose,
          }),
          serializeItem: ({ name }) => ({ name }),
        });
      });

      afterEach(() => {
        c.destroy();
      });

      it('keeps the keyless input as unresolved and destroys the item', () => {
        c.add({ name: 'x' });
        c.parseItems([{}], 'a');
        const [entry] = c.keptConfigs.getEntries('a');
        expect(entry.reason).to.equal('unresolved');
        expect(entry.config).to.eql({});
        expect(dispose.calledOnce).to.be.true;
        c.parseItems([{}], 'base');
        expect(c.keptConfigs.getEntries('base')[0].reason).to.equal(
          'unresolved',
        );
        expect(c.serializeModule('base')).to.eql([{}]);
        expect(c.keptConfigs.apply('a', entry.id, { name: 'y' })).to.equal(
          'loaded',
        );
        expect(c.hasKey('y')).to.be.true;
      });

      it('keeps the keyless input after the owner through save and reload', () => {
        c.parseItems([{ name: 'x' }, {}], 'a');
        expect(c.keptConfigs.getEntries('a')[0].reason).to.equal('unresolved');
        const saved = c.serializeModule('a');
        expect(saved).to.eql([{ name: 'x' }, {}]);
        c.clear();
        c.parseItems(saved, 'a');
        expect(c.keptConfigs.getEntries('a')[0].config).to.eql({});
        expect(c.serializeModule('a')).to.eql(saved);
      });

      it('lets a later input with the generated key be a duplicate', () => {
        c.parseItems([{}, { name: 'x' }], 'a');
        const [entry] = c.keptConfigs.getEntries('a');
        expect(entry.reason).to.equal('duplicate');
        expect(entry.config).to.eql({ name: 'x' });
      });
    });

    it('keeps an input, whose normalized key is taken, as unresolved and saves both configs', () => {
      const dispose = sinon.spy();
      const createNormalized = (): ConfigCollection =>
        createRenameCollection(({ id }) =>
          createConfigItem(id.trim().toLowerCase(), dispose),
        );
      const c = createNormalized();
      const normalized = { id: ' X ', attempt: 2 };
      c.parseItems([{ id: 'X' }, normalized, { id: 'y' }, { id: 'z' }], 'a');
      expect(dispose.calledOnce).to.be.true;
      const [entry] = c.keptConfigs.getEntries('a');
      expect(entry.reason).to.equal('unresolved');
      expect(entry.config).to.eql(normalized);
      const saved = c.serializeModule('a');
      expect(saved).to.eql([{ id: 'x' }, normalized, { id: 'y' }, { id: 'z' }]);
      const reloaded = createNormalized();
      reloaded.parseItems(saved, 'a');
      expect(reloaded.keptConfigs.getEntries('a')[0].config).to.eql(normalized);
      expect(reloaded.serializeModule('a')).to.eql(saved);
      reloaded.destroy();
      c.destroy();
    });

    it('only decorates empty collections and preserves concrete identity', () => {
      const plain = new Items();
      expect(isOverrideCollection(plain)).to.be.false;
      expect(isOverrideCollection(null)).to.be.false;
      expect(isOverrideCollection(collection)).to.be.true;
      expect(collection).to.be.instanceOf(Items);
      plain.add(config('full', 1));
      expect(() =>
        makeOverrideCollection<Item>(plain, {
          getDynamicModuleId: getModuleId,
        }),
      ).to.throw('not empty');
      expect(isOverrideCollection(plain)).to.be.false;
    });

    it('skips all blocked imports before conversion and preserves the previous stack', () => {
      for (const [index, id] of ['base', 'b', 'c'].entries())
        collection.parseItems([config('terrain', index)], id);
      const warning = sinon.spy(getLogger('OverrideCollection'), 'warning');
      try {
        collection.parseItems(
          [config('terrain', 3), config('park', 4), config('terrain', 5)],
          'a',
        );
        expect(warning.firstCall.args[0])
          .to.include('terrain')
          .and.include('module a')
          .and.include('module c');
      } finally {
        warning.restore();
      }
      expect(factories).to.eql([0, 1, 2, 4]);
      expect(collection.serializeModule('a')).to.eql([config('park', 4)]);
      expect(collection.hasModuleKey('a', 'terrain')).to.be.false;
      expect(collection.getKeyConflict('a', 'terrain')).to.eql({
        reason: 'higherPriority',
        moduleId: 'c',
      });
      expect(collection.getKeyConflict('base', 'terrain')).to.eql({
        reason: 'duplicate',
        moduleId: 'base',
      });
      expect(collection.getShadowedItems('base')).to.eql([
        { key: 'terrain', moduleId: 'base', overriddenBy: ['c', 'b'] },
      ]);
      expect(collection.getShadowedItems('c')).to.be.empty;
      const park = collection.getByKey('park')!;
      const mutated = sinon.spy();
      collection.added.addEventListener(mutated);
      collection.removed.addEventListener(mutated);
      expect(() => collection.renameItem(park, 'terrain')).to.throw(
        'higher priority',
      );
      expect(() => collection.renameItem(park, '')).to.throw('empty');
      expect(collection.add(config('terrain', 6))).to.be.null;
      expect(collection.override(config('terrain', 6))).to.be.null;
      expect(mutated.called).to.be.false;
      expect(collection.getByKey('park')).to.equal(park);
      expect(factories).to.have.length(4);
      collection.removeModule('c');
      expect(collection.getByKey('terrain')?.value).to.equal(1);
      collection.removeModule('b');
      expect(collection.getByKey('terrain')?.value).to.equal(0);
    });

    it('notifies while parsing, as each live item and kept entry becomes available', () => {
      const states: string[] = [];
      const record = (event: string): void => {
        states.push(
          [
            event,
            collection.size,
            collection.keptConfigs.getEntries('a').length,
          ].join(' '),
        );
      };
      collection.added.addEventListener(() => {
        record('live');
      });
      collection.keptConfigs.changed.addEventListener(() => {
        record('kept');
      });
      failed.add(2);
      collection.parseItems(
        [config('x', 1), config('x', 3), config('y', 2), config('z', 4)],
        'a',
      );
      expect(states).to.eql(['live 1 0', 'kept 1 1', 'kept 1 2', 'live 2 2']);
    });

    it('notifies once per write, including removal of a middle owner at several keys', () => {
      const notify = sinon.spy();
      collection.shadowsChanged.addEventListener(notify);
      for (const id of ['base', 'a', 'b'])
        collection.parseItems([config('x', 1), config('y', 2)], id);
      const rows = collection.getShadowedItems('base');
      expect(notify.callCount).to.equal(4);
      const liveChanged = sinon.spy();
      collection.added.addEventListener(liveChanged);
      collection.removed.addEventListener(liveChanged);
      collection.removeModule('a');
      expect(liveChanged.called).to.be.false;
      expect(notify.callCount).to.equal(5);
      expect(rows[0].overriddenBy).to.eql(['b', 'a']);
      expect(collection.getShadowedItems('base')[0].overriddenBy).to.eql(['b']);
      expect(collection.getShadowedItems('a')).to.be.empty;
    });

    it('scopes repair exemptions to an unresolved owner in its own collection', () => {
      failed.add(1);
      const other = create();
      for (const c of [collection, other])
        c.parseItems([config('x', 1), config('x', 2)], 'a');
      const [entry, duplicate] = collection.keptConfigs.getEntries('a');
      const foreign = other.keptConfigs.getEntries('a')[0].id;
      other.destroy();
      for (const id of [foreign, duplicate.id])
        expect(collection.getKeyConflict('a', 'x', id)?.reason).to.equal(
          'duplicate',
        );
      expect(collection.getKeyConflict('a', 'x', entry.id)).to.be.undefined;
      expect(() => collection.keptConfigs.apply('a', foreign)).to.throw(
        'Unknown',
      );
      collection.parseItems([config('x', 3)], 'b');
      const changed = sinon.spy();
      collection.keptConfigs.changed.addEventListener(changed);
      failed.clear();
      expect(collection.keptConfigs.apply('a', entry.id)).to.equal('conflict');
      expect(factories).to.eql([1, 1, 3]);
      expect(collection.keptConfigs.getEntries('a')).to.eql([entry, duplicate]);
      expect(changed.called).to.be.false;
      expect(collection.getByKey('x')?.value).to.equal(3);
      collection.removeModule('b');
      expect(collection.keptConfigs.apply('a', entry.id)).to.equal('loaded');
      expect(collection.getByKey('x')?.value).to.equal(1);
      expect(collection.getByKey('x')?.[moduleIdSymbol]).to.equal('a');
    });

    it('tries older shadows at the same index, saves both owners and repairs after reload', () => {
      collection.parseItems(
        [config('left', 0), config('x', 1), config('right', 4)],
        'base',
      );
      collection.parseItems([config('x', 2)], 'a');
      collection.parseItems([config('x', 3)], 'b');
      const departing = collection.getByKey('x');
      failed.add(2);
      const removed = sinon.spy();
      collection.removed.addEventListener(removed);
      const kept = sinon.spy();
      collection.keptConfigs.changed.addEventListener(kept);
      collection.removeModule('b');
      const restored = collection.get(1);
      expect(restored?.value).to.equal(1);
      expect(removed).to.have.been.calledOnceWithExactly(departing);
      expect(restored?.[moduleIdSymbol]).to.equal('base');
      expect(kept.args).to.eql([['a']]);
      const base = collection.serializeModule('base');
      const a = collection.serializeModule('a');
      expect(base).to.eql([
        config('left', 0),
        config('x', 1),
        config('right', 4),
      ]);
      expect(a).to.eql([config('x', 2)]);
      collection.clear();
      collection.parseItems(base, 'base');
      collection.parseItems(a, 'a');
      failed.clear();
      expect(
        collection.keptConfigs.apply(
          'a',
          collection.keptConfigs.getEntries('a')[0].id,
        ),
      ).to.equal('loaded');
      expect(collection.get(1)?.value).to.equal(2);
      expect(collection.get(1)?.[moduleIdSymbol]).to.equal('a');
      expect(collection.getShadowedItems('base')[0].overriddenBy).to.eql(['a']);
    });

    function failRestores(ids: string[]): void {
      ids.forEach((id, i) => {
        collection.parseItems([config('x', i)], id);
      });
      const item = owned('x', 3, 'b');
      collection.override(item);
      failed = new Set([0, 1]);
      const kept = sinon.spy();
      collection.keptConfigs.changed.addEventListener(kept);
      collection.remove(item);
      expect(collection.size).to.equal(0);
      expect(kept.args).to.eql([...ids].reverse().map((id) => [id]));
      ids.forEach((id, i) =>
        expect(collection.serializeModule(id)).to.eql([config('x', i)]),
      );
    }

    it('keeps the only shadow when restoration fails', () => {
      failRestores(['a']);
    });

    it('keeps both owners when restoration fails twice', () => {
      failRestores(['base', 'a']);
    });

    it('retains a shadow without a live key and never drains it on save', () => {
      collection.parseItems([config('x', 1)], 'base');
      collection.override(config('x', 2));
      const clone = sinon
        .stub(globalThis, 'structuredClone')
        .throws(new Error('cannot clone'));
      try {
        collection.removeModule('a');
        expect(collection.hasKey('x')).to.be.false;
        expect(collection.hasModuleKey('base', 'x')).to.be.true;
        expect(() => collection.serializeModule('base')).to.throw(
          'cannot clone',
        );
      } finally {
        clone.restore();
      }
      expect(collection.serializeModule('base')).to.eql([config('x', 1)]);
      expect(collection.serializeModule('base')).to.eql([config('x', 1)]);
    });

    it('disposes of a rejected restoration and keeps the successful one despite a throwing listener', () => {
      for (const [value, id] of ['base', 'a', 'b'].entries())
        collection.parseItems([config('x', value)], id);
      destroyed.length = 0;
      collection.reject = 1;
      collection.added.addEventListener(() => {
        throw new Error('after install');
      });
      collection.removeModule('b');
      expect(destroyed).to.eql([2, 1]);
      expect(collection.serializeModule('a')).to.eql([config('x', 1)]);
      expect(collection.keptConfigs.getEntries('base')).to.be.empty;
      expect(collection.serializeModule('base')).to.eql([config('x', 0)]);
    });

    it('does not detach or publish on insertion veto or serialization failure', () => {
      collection.parseItems(
        [config('left', 0), config('x', 1), config('right', 2)],
        'a',
      );
      const source = collection.get(1)!;
      const saved = collection.serializeModule('a');
      const listener = sinon.spy();
      collection.replaced.addEventListener(listener);
      collection.added.addEventListener(listener);
      collection.shadowsChanged.addEventListener(listener);
      collection.reject = 3;
      expect(collection.override(owned('x', 3, 'b'))).to.be.null;
      expect(() => collection.replaceConfig(source, config('x', 3))).to.throw();
      collection.reject = 1;
      expect(() => collection.renameItem(source, 'new')).to.throw();
      throwOnSave = 1;
      expect(() => collection.override(owned('x', 4, 'b'))).to.throw(
        'save failed',
      );
      throwOnSave = undefined;
      expect(collection.get(1)).to.equal(source);
      expect(collection.serializeModule('a')).to.eql(saved);
      expect(collection.serializeModule('b')).to.be.empty;
      expect(listener.called).to.be.false;
      expect(destroyed).to.eql([3, 1]);
    });

    it('lets a listener read the new owner and write to a different collection', () => {
      const other = create();
      collection.add(owned('x', 1, 'base'));
      collection.replaced.addEventListener(({ new: item }) => {
        const owner = collection.getByKey(item.name)!;
        other.add(config(owner.name, owner.value));
      });
      collection.override(config('x', 2));
      expect(other.getByKey('x')?.value).to.equal(2);
      other.destroy();
    });

    it('restores the original item and hooks if setup fails during replacement', () => {
      class FailingItems extends Items {
        readonly connected = new Set<Item>();

        protected _setupItem(item: Item): void {
          this.connected.add(item);
          if (item.value === 2) {
            throw new Error('setup failed');
          }
        }
        protected _teardownItem(item: Item): void {
          this.connected.delete(item);
        }
      }
      const c = makeOverrideCollection<Item, FailingItems, Config>(
        new FailingItems(),
        {
          getDynamicModuleId: () => active,
        },
      );
      const source = config('x', 1);
      c.add(source);
      const right = config('y', 3);
      c.add(right);
      const listener = sinon.spy();
      c.added.addEventListener(listener);
      c.replaced.addEventListener(listener);
      expect(() => c.override(owned('x', 2, 'b'))).to.throw('setup failed');
      expect([...c]).to.eql([source, right]);
      expect([...c.connected]).to.have.members([source, right]);
      expect(listener.called).to.be.false;
      expect(c.getShadowedItems('a')).to.be.empty;
      c.clear();
      expect(c.size).to.equal(0);
      expect(c.connected.size).to.equal(0);
      c.destroy();
    });

    it('raises lifecycle events in order when renaming onto an inherited key', () => {
      collection.parseItems([config('x', 1), config('y', 2)], 'base');
      const shadowed = collection.getByKey('y');
      const old = config('x', 3);
      collection.override(old);
      const events: string[] = [];
      collection.replaced.addEventListener(() => {
        events.push('replaced');
      });
      collection.added.addEventListener((i) => {
        events.push(`added ${i.name}`);
      });
      collection.renamed.addEventListener(() => {
        events.push('renamed');
      });
      collection.removed.addEventListener(() => {
        events.push('removed');
      });
      const item = collection.renameItem(old, 'y');
      expect(events).to.eql([
        'replaced',
        'added y',
        'renamed',
        'removed',
        'added x',
      ]);
      expect(collection.has(shadowed!)).to.be.false;
      expect(collection.getByKey('y')).to.equal(item);
      expect(collection.getByKey('x')?.value).to.equal(1);
    });

    it('keeps a config as unresolved and continues the parse, if serializing the displaced item fails', () => {
      collection.add(owned('x', 0, 'base'));
      collection.add(owned('end', 1, 'base'));
      throwOnSave = 1;
      collection.parseItems(
        [config('free', 2), config('end', 4), config('x', 3)],
        'a',
      );
      throwOnSave = undefined;
      expect(collection.getByKey('free')?.value).to.equal(2);
      expect(collection.getByKey('x')?.value).to.equal(3);
      expect(collection.getByKey('end')?.value).to.equal(1);
      expect(destroyed).to.eql([4]);
      const [entry] = collection.keptConfigs.getEntries('a');
      expect(entry.reason).to.equal('unresolved');
      expect(entry.config).to.eql(config('end', 4));
      expect(collection.serializeModule('base')).to.eql([
        config('x', 0),
        config('end', 1),
      ]);
      expect(collection.keptConfigs.apply('a', entry.id)).to.equal('loaded');
      expect(collection.getByKey('end')?.value).to.equal(4);
    });

    describe('if the setup of a parsed item throws', () => {
      class FailingItems extends Items {
        failOn?: number;

        protected _setupItem(item: Item): void {
          if (item.value === this.failOn) throw new Error('setup failed');
        }
      }
      let c: OverrideCollection<Item, FailingItems, Config>;

      beforeEach(() => {
        c = makeOverrideCollection<Item, FailingItems, Config>(
          new FailingItems(),
          {
            getDynamicModuleId: () => active,
            compareModulePriority: (a, b) =>
              modules.indexOf(a) - modules.indexOf(b),
            serializeItem: ({ name, value }) => config(name, value),
            deserializeItem: ({ name, value }) => ({
              name,
              value,
              destroy: (): void => {
                destroyed.push(value);
              },
            }),
          },
        );
        c.failOn = 2;
      });

      afterEach(() => {
        c.destroy();
      });

      it('keeps its config as unresolved and continues the batch', () => {
        c.parseItems([config('x', 1), config('y', 2), config('z', 3)], 'a');
        expect([...c].map((i) => i.value)).to.eql([1, 3]);
        expect(destroyed).to.eql([2]);
        const [entry] = c.keptConfigs.getEntries('a');
        expect(entry.reason).to.equal('unresolved');
        expect(entry.config).to.eql(config('y', 2));
        expect(c.serializeModule('a')).to.eql([
          config('x', 1),
          config('y', 2),
          config('z', 3),
        ]);
      });

      it('leaves the item it should shadow in place', () => {
        c.parseItems([config('x', 1)], 'base');
        const base = c.getByKey('x');
        c.parseItems([config('x', 2)], 'a');
        expect(c.getByKey('x')).to.equal(base);
        expect(c.getShadowedItems('a')).to.be.empty;
        expect(c.keptConfigs.getEntries('a')[0].config).to.eql(config('x', 2));
      });

      it('lets keptConfigs.apply keep the config, until setup succeeds', () => {
        c.parseItems([config('y', 2)], 'a');
        const [entry] = c.keptConfigs.getEntries('a');
        expect(c.keptConfigs.apply('a', entry.id)).to.equal('kept');
        expect(c.keptConfigs.getEntries('a')).to.have.lengthOf(1);
        c.failOn = undefined;
        expect(c.keptConfigs.apply('a', entry.id)).to.equal('loaded');
        expect(c.getByKey('y')?.value).to.equal(2);
        expect(c.keptConfigs.getEntries('a')).to.be.empty;
      });
    });

    it('passes the incoming item, the displaced item and its index to determineShadowIndex', () => {
      const calls: [number, number, number | undefined][] = [];
      const c = makeOverrideCollection<Item, Items, Config>(new Items(), {
        getDynamicModuleId: () => active,
        compareModulePriority: (a, b) =>
          modules.indexOf(a) - modules.indexOf(b),
        determineShadowIndex: (incoming, displaced, index) => {
          calls.push([incoming.value, displaced.value, index]);
          return index;
        },
      });
      c.parseItems([config('w', 0), config('x', 1)], 'base');
      c.parseItems([config('x', 2)], 'a');
      c.remove(c.getByKey('x')!);
      expect(calls).to.eql([
        [2, 1, 1],
        [1, 2, 1],
      ]);
      expect([...c].map((i) => i.value)).to.eql([0, 1]);
      c.destroy();
    });

    it('notifies kept listeners after live items have been cleared', () => {
      failed.add(0);
      collection.parseItems([config('bad', 0), config('ok', 1)], 'a');
      const sizes: number[] = [];
      collection.keptConfigs.changed.addEventListener(() => {
        sizes.push(collection.size);
      });
      collection.clear();
      expect(sizes).to.eql([0]);
    });

    it('preserves every accepted contribution across seeded edits and reloads', () => {
      const subject = collection;
      const seed = 317831;
      let state = seed;
      function pick<A>(list: A[]): A {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return list[Math.floor((state / 4294967296) * list.length)];
      }
      const names = ['x', 'y', 'z'];
      const expected = new Map(modules.map((id) => [id, [] as Config[]]));
      const history: string[] = [];
      const owners = (name: string): string[] =>
        modules.filter((id) =>
          expected
            .get(id)!
            .some((c) => c.name === name && !failed.has(c.value)),
        );
      const conflicts = (id: string, name: string): boolean =>
        expected.get(id)!.some((c) => c.name === name) ||
        modules.indexOf(owners(name).at(-1) ?? '') > modules.indexOf(id);
      const sorted = (items: Config[]): Config[] =>
        [...items].sort((a, b) => a.value - b.value);
      const unloaded: string[] = [];
      const actions = [
        'load',
        'removeModule',
        'parse',
        'override',
        'replace',
        'rename',
        'remove',
        'failRestore',
        'repair',
      ];
      for (let step = 1; step <= 350; step++) {
        const operation = pick(actions);
        const name = pick(names);
        const ids = owners(name);
        const live = ids.at(-1);
        const id = pick(modules);
        const incoming = config(name, step);
        history.push([step, operation, id, name].join(' '));
        if (operation === 'removeModule' && id !== 'base') {
          collection.removeModule(id);
          modules.splice(modules.indexOf(id), 1);
          unloaded.push(id);
          expected.delete(id);
        } else if (operation === 'load' && unloaded.length) {
          const reload = unloaded.pop()!;
          modules.push(reload);
          expected.set(reload, [incoming]);
          collection.parseItems([incoming], reload);
        } else if (operation === 'override') {
          const allowed = !conflicts(id, name);
          const item = owned(name, step, id);
          expect(collection.override(item), history.join(', ')).to.equal(
            allowed ? item : null,
          );
          if (allowed) expected.get(id)!.push(incoming);
        } else if (operation === 'repair') {
          const kept = collection.keptConfigs.getEntries(id)[0];
          if (kept) {
            const ownerId = owners(kept.config.name).at(-1);
            const blocked =
              ownerId && modules.indexOf(ownerId) > modules.indexOf(id);
            const edit = config(kept.config.name, step);
            expect(
              collection.keptConfigs.apply(id, kept.id, edit),
              history.join(', '),
            ).to.equal(blocked ? 'conflict' : 'loaded');
            if (!blocked) {
              const list = expected.get(id)!;
              list[list.findIndex((c) => c.value === kept.config.value)] = edit;
            }
          }
        } else if (
          live &&
          ['remove', 'failRestore', 'replace', 'rename'].includes(operation)
        ) {
          active = live;
          const list = expected.get(live)!;
          const index = list.findIndex((c) => c.name === name);
          const item = collection.getByKey(name)!;
          if (operation === 'replace') {
            collection.replaceConfig(item, incoming);
            list[index] = incoming;
          } else if (operation === 'rename') {
            const target = pick(names);
            if (conflicts(live, target))
              expect(() => subject.renameItem(item, target)).to.throw();
            else {
              collection.renameItem(item, target);
              list[index] = { ...list[index], name: target };
            }
          } else {
            if (operation === 'failRestore' && ids.length > 1) {
              const older = expected
                .get(ids[ids.length - 2])!
                .find((c) => c.name === name)!;
              failed.add(older.value);
            }
            collection.remove(item);
            list.splice(index, 1);
          }
        } else {
          if (!conflicts(id, name)) {
            if (step % 5 === 0) failed.add(step);
            expected.get(id)!.push(incoming);
          }
          collection.parseItems([incoming], id);
        }
        const trace = `seed ${seed} ${history.join(', ')}`;
        for (const moduleId of modules) {
          const wanted = sorted(expected.get(moduleId)!);
          expect(sorted(collection.serializeModule(moduleId)), trace).to.eql(
            wanted,
          );
          expect(sorted(collection.serializeModule(moduleId)), trace).to.eql(
            wanted,
          );
        }
      }
    });
  });
});
