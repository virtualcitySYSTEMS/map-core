/* eslint-disable max-classes-per-file */
import { expect, use } from 'chai';
import chaiAsPromised from 'chai-as-promised';
import sinon, { type SinonSpy, type SinonStub } from 'sinon';
import { getLogger } from '@vcsuite/logger';
import VectorLayer from '../../src/layer/vectorLayer.js';
import LayerCollection from '../../src/util/layerCollection.js';
import Viewpoint from '../../src/util/viewpoint.js';
import VcsModule, { type VcsModuleConfig } from '../../src/vcsModule.js';
import OpenlayersMap from '../../src/map/openlayersMap.js';
import VcsApp from '../../src/vcsApp.js';
import ClippingPolygonObject from '../../src/util/clipping/clippingPolygonObject.js';
import DeclarativeStyleItem from '../../src/style/declarativeStyleItem.js';
import StyleItem from '../../src/style/styleItem.js';
import VectorStyleItem from '../../src/style/vectorStyleItem.js';
import { getDefaultVectorStyleItemOptions } from '../../src/style/styleHelpers.js';
import ObliqueMap from '../../src/map/obliqueMap.js';
import ObliqueCollection from '../../src/oblique/obliqueCollection.js';
import DefaultObliqueCollection from '../../src/oblique/defaultObliqueCollection.js';
import { moduleIdSymbol } from '../../src/moduleIdSymbol.js';

use(chaiAsPromised);

/**
 * Resolves with the next collection the map sets. A map falling back to the default collection, once the collection it
 * shows is destroyed, does so asynchronously and resolves with the default collection.
 */
function nextCollection(map: ObliqueMap): Promise<ObliqueCollection> {
  return new Promise((resolve) => {
    const remove = map.collectionChanged.addEventListener((collection) => {
      remove();
      resolve(collection);
    });
  });
}

describe('vcsApp', () => {
  describe('parsing a module in a subclass', () => {
    class TestApp extends VcsApp {
      parse(module: VcsModule): Promise<void> {
        return super._parseModule(module);
      }
    }

    let app: TestApp;

    beforeEach(() => {
      app = new TestApp();
    });

    afterEach(() => {
      app.destroy();
    });

    it('parses through the last collection before returning the promise', async () => {
      const parseFlights = sinon.spy(app.flights, 'parseItems');
      const result = app.parse(new VcsModule({}));
      expect(parseFlights).to.have.been.calledOnce;
      await result;
    });

    it('rejects the returned promise when parsing fails', async () => {
      const error = new Error('Failed to parse flights');
      sinon.stub(app.flights, 'parseItems').throws(error);
      await expect(app.parse(new VcsModule({}))).to.be.rejectedWith(error);
    });
  });

  it('uses load order during parsing and after switching the editing target', async () => {
    const app = new VcsApp();
    try {
      const workspace = app.dynamicModuleId;
      app.hiddenObject.add({ id: 'shared' });
      const project = new VcsModule({ _id: 'project' });
      await app.addModule(project);
      const conflicts: unknown[] = [];
      app.hiddenObject.added.addEventListener((item) => {
        if (item.id === 'later') {
          conflicts.push(
            app.getModuleById('later'),
            app.hiddenObject.getKeyConflict(workspace, 'later'),
          );
        }
      });
      await app.addModule(
        new VcsModule({
          _id: 'later',
          hiddenObjects: [{ id: 'shared' }, { id: 'later' }],
        }),
      );
      expect(conflicts).to.eql([
        undefined,
        { reason: 'higherPriority', moduleId: 'later' },
      ]);
      expect(app.hiddenObject.override({ id: 'later' })).to.be.null;
      app.setDynamicModule(project);
      expect(app.hiddenObject.override({ id: 'later' })).to.be.null;
      expect(app.hiddenObject.getByKey('shared')?.[moduleIdSymbol]).to.equal(
        'later',
      );
      await app.removeModule('later');
      expect(app.hiddenObject.getByKey('shared')?.[moduleIdSymbol]).to.equal(
        workspace,
      );
    } finally {
      app.destroy();
    }
  });

  describe('adding of a module', () => {
    describe('normal', () => {
      let module: VcsModule;
      let app: VcsApp;
      let startingVp: Viewpoint;
      let added: SinonSpy;

      before(async () => {
        startingVp = new Viewpoint({
          name: 'foo',
          groundPosition: [13, 52],
          distance: 200,
        });
        module = new VcsModule({
          layers: [
            new VectorLayer({ name: 'foo' }).toJSON(),
            new VectorLayer({ name: 'bar', activeOnStartup: true }).toJSON(),
          ],
          viewpoints: [new Viewpoint({}).toJSON(), startingVp.toJSON()],
          maps: [new OpenlayersMap({ name: 'foo' }).toJSON()],
          startingViewpointName: 'foo',
          startingMapName: 'foo',
          hiddenObjects: [{ id: 'foo' }, { id: 'bar' }],
          clippingPolygons: [
            {
              name: 'foo',
              coordinates: [
                [1, 1, 1],
                [2, 2, 2],
                [3, 3, 3],
              ],
              activeOnStartup: true,
            },
          ],
        });
        app = new VcsApp();
        added = sinon.spy();
        app.moduleAdded.addEventListener(added);
        await app.addModule(module);
      });

      after(() => {
        app.destroy();
      });

      it('should add the module', () => {
        expect(app.getModuleById(module._id)).to.equal(module);
      });

      it('should raise the moduleAdded event', () => {
        expect(added).to.have.been.called;
      });

      it('should add the modules resources', () => {
        expect(app.layers.hasKey('foo')).to.be.true;
        expect(app.layers.hasKey('bar')).to.be.true;
        expect(app.maps.hasKey('foo')).to.be.true;
        expect(app.viewpoints.hasKey('foo')).to.be.true;
      });

      it('should load layers which are active on startup', () => {
        const layer = app.layers.getByKey('bar');
        expect(layer).to.be.an.instanceOf(VectorLayer);
        expect(layer!.active || layer!.loading).to.be.true; // we do not wait for layers. so all good _as long as its not inactive_
      });

      it('should activate clipping polygons which are active on startup', () => {
        const clippingPolygon = app.clippingPolygons.getByKey('foo');
        expect(clippingPolygon).to.be.an.instanceOf(ClippingPolygonObject);
        expect(clippingPolygon!.active).to.be.true;
      });

      it('should activate the starting map', () => {
        expect(app.maps.activeMap).to.have.property('name', 'foo');
      });

      it('should activate the starting view point', () => {
        const vp = app.maps.activeMap?.getViewpointSync();
        expect(vp?.equals(startingVp, 10e-8)).to.be.true;
      });

      it('should globaly hide hidden objects', () => {
        expect(app.layers.globalHider.hiddenObjects).to.have.keys(
          module.config.hiddenObjects!.map((o) => o.id),
        );
      });
    });

    describe('adding of a second module', () => {
      let module: VcsModule;
      let app: VcsApp;
      let startingVp: Viewpoint;
      let added: SinonSpy;

      before(async () => {
        startingVp = new Viewpoint({
          name: 'foo',
          groundPosition: [13, 52],
          distance: 200,
        });
        const initialModule = new VcsModule({
          layers: [
            new VectorLayer({ name: 'foo' }).toJSON(),
            new VectorLayer({ name: 'bar', activeOnStartup: true }).toJSON(),
          ],
          viewpoints: [new Viewpoint({}).toJSON(), startingVp.toJSON()],
          maps: [new OpenlayersMap({ name: 'foo' }).toJSON()],
          startingViewpointName: 'foo',
          startingMapName: 'foo',
          hiddenObjects: [{ id: 'foo' }, { id: 'bar' }],
        });
        module = new VcsModule({
          layers: [
            new VectorLayer({ name: 'foo', activeOnStartup: true }).toJSON(),
            new VectorLayer({ name: 'baz', activeOnStartup: false }).toJSON(),
          ],
          hiddenObjects: [{ id: 'foo' }],
        });

        app = new VcsApp();
        added = sinon.spy();
        app.moduleAdded.addEventListener(added);
        await app.addModule(initialModule);
        app.layers.getByKey('bar')!.deactivate();
        await app.addModule(module);
      });

      after(() => {
        app.destroy();
      });

      it('should add the module', () => {
        expect(app.getModuleById(module._id)).to.equal(module);
      });

      it('should raise the moduleAdded event', () => {
        expect(added).to.have.been.calledTwice;
      });

      it('should add the modules resources', () => {
        expect(app.layers.hasKey('foo')).to.be.true;
        expect(app.layers.hasKey('baz')).to.be.true;
      });

      it('should load layers which are active on startup', () => {
        const layer = app.layers.getByKey('foo');
        expect(layer).to.be.an.instanceOf(VectorLayer);
        expect(layer!.active || layer!.loading).to.be.true; // we do not wait for layers. so all good _as long as its not inactive_
      });

      it('should not load layers which are active on startup and not in the current module', () => {
        const layer = app.layers.getByKey('bar');
        expect(layer).to.be.an.instanceOf(VectorLayer);
        expect(layer!.active || layer!.loading).to.be.false; // we do not wait for layers. so all good _as long as its not inactive_
      });

      it('should only hide an object once module', () => {
        expect(app.layers.globalHider.hiddenObjects).to.have.property('foo', 1);
        expect(app.layers.globalHider.hiddenObjects).to.have.property('bar', 1);
      });
    });

    describe('without an active map name', () => {
      let module: VcsModule;
      let app: VcsApp;
      let startingVp: Viewpoint;

      before(async () => {
        startingVp = new Viewpoint({
          name: 'foo',
          groundPosition: [13, 52],
          distance: 200,
        });
        module = new VcsModule({
          layers: [
            new VectorLayer({ name: 'foo' }).toJSON(),
            new VectorLayer({ name: 'bar', activeOnStartup: true }).toJSON(),
          ],
          viewpoints: [new Viewpoint({}).toJSON(), startingVp.toJSON()],
          maps: [
            new OpenlayersMap({ name: 'foo' }).toJSON(),
            new OpenlayersMap({ name: 'bar' }).toJSON(),
          ],
          startingViewpointName: 'foo',
          startingMapName: 'foo',
        });
        app = new VcsApp();
        await app.addModule(module);
      });

      after(() => {
        app.destroy();
      });

      it('should activate the first map', () => {
        expect(app.maps.activeMap).to.have.property('name', 'foo');
      });
    });

    describe('if activating the same module twice', () => {
      let module: VcsModule;
      let app: VcsApp;
      let startingVp: Viewpoint;
      let added: SinonSpy;

      before(async () => {
        startingVp = new Viewpoint({
          name: 'foo',
          groundPosition: [13, 52],
          distance: 200,
        });
        module = new VcsModule({
          layers: [
            new VectorLayer({ name: 'foo' }).toJSON(),
            new VectorLayer({ name: 'bar', activeOnStartup: true }).toJSON(),
          ],
          viewpoints: [new Viewpoint({}).toJSON(), startingVp.toJSON()],
          maps: [new OpenlayersMap({ name: 'foo' }).toJSON()],
          startingViewpointName: 'foo',
          startingMapName: 'foo',
        });
        app = new VcsApp();
        added = sinon.spy();
        app.moduleAdded.addEventListener(added);
        // eslint-disable-next-line no-void
        void app.addModule(module);
        await app.addModule(module);
      });

      after(() => {
        app.destroy();
      });

      it('should add the module once', () => {
        expect(app.getModuleById(module._id)).to.equal(module);
      });

      it('should raise the moduleAdded event once', () => {
        expect(added).to.have.been.calledOnce;
      });

      it('should add the modules resources', () => {
        expect(app.layers.hasKey('foo')).to.be.true;
        expect(app.layers.hasKey('bar')).to.be.true;
        expect(app.maps.hasKey('foo')).to.be.true;
        expect(app.viewpoints.hasKey('foo')).to.be.true;
      });

      it('should load layers which are active on startup', () => {
        const layer = app.layers.getByKey('bar');
        expect(layer).to.be.an.instanceOf(VectorLayer);
        expect(layer!.active || layer!.loading).to.be.true; // we do not wait for layers. so all good _as long as its not inactive_
      });

      it('should activate the starting map', () => {
        expect(app.maps.activeMap).to.have.property('name', 'foo');
      });

      it('should activate the starting view point', () => {
        const vp = app.maps.activeMap?.getViewpointSync();
        expect(vp?.equals(startingVp, 10e-8)).to.be.true;
      });
    });

    describe('if activating a module with the same _id', () => {
      let module: VcsModule;
      let app: VcsApp;
      let startingVp: Viewpoint;
      let added: SinonSpy;

      before(async () => {
        startingVp = new Viewpoint({
          name: 'foo',
          groundPosition: [13, 52],
          distance: 200,
        });
        module = new VcsModule({
          _id: 'foo',
          layers: [
            new VectorLayer({ name: 'foo' }).toJSON(),
            new VectorLayer({ name: 'bar', activeOnStartup: true }).toJSON(),
          ],
          viewpoints: [new Viewpoint({}).toJSON(), startingVp.toJSON()],
          maps: [new OpenlayersMap({ name: 'foo' }).toJSON()],
          startingViewpointName: 'foo',
          startingMapName: 'foo',
        });
        app = new VcsApp();
        added = sinon.spy();
        app.moduleAdded.addEventListener(added);
        // eslint-disable-next-line no-void
        void app.addModule(module);
        await app.addModule(new VcsModule(module.config));
      });

      after(() => {
        app.destroy();
      });

      it('should add the module once', () => {
        expect(app.getModuleById(module._id)).to.equal(module);
      });

      it('should raise the moduleAdded event once', () => {
        expect(added).to.have.been.calledOnce;
      });

      it('should add the modules resources', () => {
        expect(app.layers.hasKey('foo')).to.be.true;
        expect(app.layers.hasKey('bar')).to.be.true;
        expect(app.maps.hasKey('foo')).to.be.true;
        expect(app.viewpoints.hasKey('foo')).to.be.true;
      });

      it('should load layers which are active on startup', () => {
        const layer = app.layers.getByKey('bar');
        expect(layer).to.be.an.instanceOf(VectorLayer);
        expect(layer!.active || layer!.loading).to.be.true; // we do not wait for layers. so all good _as long as its not inactive_
      });

      it('should activate the starting map', () => {
        expect(app.maps.activeMap).to.have.property('name', 'foo');
      });

      it('should activate the starting view point', () => {
        const vp = app.maps.activeMap?.getViewpointSync();
        expect(vp?.equals(startingVp, 10e-8)).to.be.true;
      });
    });

    describe('adding an invalid module', () => {
      let module: VcsModule;
      let app: VcsApp;

      before(() => {
        module = new VcsModule({
          maps: [new OpenlayersMap({ name: 'foo' }).toJSON()],
          projection: {
            epsg: '11111',
          },
        });
        app = new VcsApp();
      });

      after(() => {
        app.destroy();
      });

      it('should throw an error', async () => {
        await expect(app.addModule(module)).to.eventually.be.rejected;
      });

      it('should remove already added items of the invalid module', async () => {
        try {
          await app.addModule(module);
        } catch (err) {
          expect(err).to.exist;
        }
        expect(app.maps.hasKey('foo')).to.be.false;
      });

      it('should add second module, if first crashes', async () => {
        const secondModule = new VcsModule({ name: 'second' });
        try {
          // eslint-disable-next-line no-void
          void app.addModule(new VcsModule(module.config));
          await app.addModule(secondModule);
        } catch (err) {
          expect(err).to.exist;
        }
        expect(app.getModuleById(secondModule._id)).to.equal(secondModule);
      });
    });

    describe('if starting the module fails', () => {
      class FailingApp extends VcsApp {
        startupError?: Error;

        cleanupError?: Error;

        protected async _setModuleState(module: VcsModule): Promise<void> {
          await super._setModuleState(module);
          if (this.startupError) {
            throw this.startupError;
          }
        }

        protected async _removeModule(moduleId: string): Promise<void> {
          await super._removeModule(moduleId);
          if (this.cleanupError) {
            throw this.cleanupError;
          }
        }
      }

      let app: FailingApp;
      let second: VcsModuleConfig;
      let startupError: Error;

      beforeEach(async () => {
        app = new FailingApp();
        const createConfig = (_id: string): VcsModuleConfig => ({
          _id,
          // the second entry is kept as a duplicate
          hiddenObjects: [{ id: 'shared' }, { id: 'shared' }],
        });
        second = createConfig('second');
        await app.addModule(new VcsModule(createConfig('first')));
        startupError = new Error('startup');
        app.startupError = startupError;
      });

      afterEach(() => {
        app.destroy();
      });

      it('should restore the items the module has overridden', async () => {
        const saved = app.serializeModule('first');
        await expect(app.addModule(new VcsModule(second))).to.be.rejectedWith(
          startupError,
        );
        expect(app.getModuleById('second')).to.be.undefined;
        expect(app.hiddenObject.size).to.equal(1);
        expect(app.hiddenObject.getByKey('shared')?.[moduleIdSymbol]).to.equal(
          'first',
        );
        expect(app.hiddenObject.getShadowedItems('first')).to.be.empty;
        expect(app.hiddenObject.keptConfigs.getEntries('second')).to.be.empty;
        expect(app.serializeModule('first')).to.eql(saved);
      });

      it('should load the module again without duplicating its items', async () => {
        await expect(app.addModule(new VcsModule(second))).to.be.rejected;
        app.startupError = undefined;
        await app.addModule(new VcsModule(second));
        expect(app.hiddenObject.size).to.equal(1);
        expect(app.hiddenObject.getByKey('shared')?.[moduleIdSymbol]).to.equal(
          'second',
        );
        const saved = app.serializeModule('second');
        expect(saved.hiddenObjects).to.eql(second.hiddenObjects);
        await app.removeModule('second');
        expect(app.hiddenObject.getByKey('shared')?.[moduleIdSymbol]).to.equal(
          'first',
        );
      });

      it('should reject with the loading error, if the cleanup fails as well', async () => {
        app.cleanupError = new Error('cleanup');
        const logged = sinon.stub(getLogger('init'), 'error');
        try {
          await expect(app.addModule(new VcsModule(second))).to.be.rejectedWith(
            startupError,
          );
          expect(logged).to.have.been.calledOnce;
          expect(logged.firstCall.args).to.include(app.cleanupError);
        } finally {
          logged.restore();
        }
      });
    });

    describe('if the app is destroyed while the module is loading', () => {
      class WaitingApp extends VcsApp {
        waitIn: 'parse' | 'state' = 'parse';

        stateSet = false;

        reached!: () => void;

        resume!: () => void;

        readonly waiting = new Promise<void>((resolve) => {
          this.reached = resolve;
        });

        private readonly _resumed = new Promise<void>((resolve) => {
          this.resume = resolve;
        });

        protected async _parseModule(module: VcsModule): Promise<void> {
          if (this.waitIn === 'parse') {
            this.reached();
            await this._resumed;
          }
          await super._parseModule(module);
        }

        protected async _setModuleState(module: VcsModule): Promise<void> {
          this.stateSet = true;
          if (this.waitIn === 'state') {
            this.reached();
            await this._resumed;
          }
          await super._setModuleState(module);
        }
      }

      let app: WaitingApp;
      let unhandled: SinonSpy;

      beforeEach(() => {
        app = new WaitingApp();
        unhandled = sinon.spy();
        process.on('unhandledRejection', unhandled);
      });

      afterEach(() => {
        process.off('unhandledRejection', unhandled);
      });

      async function destroyWhileLoading(): Promise<void> {
        const loading = app.addModule(
          new VcsModule({ hiddenObjects: [{ id: 'foo' }] }),
        );
        await app.waiting;
        app.destroy();
        app.resume();
        await expect(loading).to.be.rejectedWith('VcsApp was destroyed');
        // unhandled rejections are reported once the microtasks are done
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
        expect(unhandled).to.not.have.been.called;
      }

      it('should reject and discard a module, which is not parsed yet', async () => {
        await destroyWhileLoading();
        expect(app.stateSet).to.be.false;
        expect(app.hiddenObject.size).to.equal(0);
        expect(app.modules).to.be.empty;
      });

      it('should reject and not add a module, which is starting', async () => {
        app.waitIn = 'state';
        await destroyWhileLoading();
        expect(app.modules).to.be.empty;
      });

      it('rejects queued additions and removals without waiting for the active load', async () => {
        const loading = app.addModule(new VcsModule({ _id: 'first' }));
        await app.waiting;
        const parsed = sinon.spy(app.flights, 'parseItems');
        const queued = [
          app.addModule(new VcsModule({ _id: 'second' })),
          app.removeModule('first'),
        ].map((operation) =>
          expect(operation).to.be.rejectedWith('VcsApp was destroyed'),
        );
        app.destroy();
        try {
          await Promise.all(queued);
          expect(parsed).not.to.have.been.called;
        } finally {
          app.resume();
          await expect(loading).to.be.rejectedWith('VcsApp was destroyed');
        }
        expect(parsed).to.have.been.calledOnce;
      });
    });
  });

  describe('destroying the app', () => {
    it('continues past a failed layer destructor and destroys shared layers once', () => {
      const app = new VcsApp();
      const first = new VectorLayer({ name: 'first' });
      const middle = new VectorLayer({ name: 'middle' });
      const last = new VectorLayer({ name: 'last' });
      app.layers.add(first);
      app.layers.add(middle);
      app.layers.add(last);
      const error = new Error('layer cleanup');
      sinon.stub(middle, 'destroy').throws(error);
      const destroyLayers = sinon.spy(app.layers, 'destroy');
      const destroyed = sinon.spy();
      app.destroyed.addEventListener(destroyed);
      const logged = sinon.stub(getLogger('init'), 'error');
      try {
        app.destroy();
      } finally {
        logged.restore();
      }
      expect(logged).to.have.been.calledOnceWithExactly(
        sinon.match.string,
        error,
      );
      expect(first.isDestroyed).to.be.true;
      expect(last.isDestroyed).to.be.true;
      expect(destroyLayers).to.have.been.calledOnce;
      expect(destroyed).to.have.been.calledOnce;
    });

    it('destroys both layer collections if the maps use a different collection', () => {
      const app = new VcsApp();
      const layer = new VectorLayer({});
      const other = new VectorLayer({});
      app.layers.add(layer);
      app.maps.layerCollection = LayerCollection.from([other]);
      app.destroy();
      expect(layer.isDestroyed).to.be.true;
      expect(other.isDestroyed).to.be.true;
    });
  });

  describe('removing a module', () => {
    describe('normal', () => {
      let module: VcsModule;
      let app: VcsApp;
      let startingVp: Viewpoint;
      let removed: SinonSpy;

      before(async () => {
        startingVp = new Viewpoint({
          name: 'foo',
          groundPosition: [13, 52],
          distance: 200,
        });
        module = new VcsModule({
          layers: [
            new VectorLayer({ name: 'foo' }).toJSON(),
            new VectorLayer({ name: 'bar', activeOnStartup: true }).toJSON(),
          ],
          viewpoints: [new Viewpoint({}).toJSON(), startingVp.toJSON()],
          maps: [new OpenlayersMap({ name: 'foo' }).toJSON()],
          startingViewpointName: 'foo',
          startingMapName: 'foo',
          hiddenObjects: [{ id: 'foo' }, { id: 'bar' }],
        });
        app = new VcsApp();
        removed = sinon.spy();
        app.moduleRemoved.addEventListener(removed);
        await app.addModule(module);
        await app.removeModule(module._id);
      });

      after(() => {
        app.destroy();
      });

      it('should remove the module', () => {
        expect(app.getModuleById(module._id)).to.be.undefined;
      });

      it('should raise the moduleRemoved event', () => {
        expect(removed).to.have.been.called;
      });

      it('should remove the modules resources', () => {
        expect([...app.layers]).to.be.empty;
        expect([...app.maps]).to.be.empty;
        expect([...app.viewpoints]).to.be.empty;
      });

      it('should show globaly hidden objects', () => {
        expect(app.layers.globalHider.hiddenObjects).to.not.have.keys(
          module.config.hiddenObjects!.map((o) => o.id),
        );
      });
    });

    describe('if the module overrides a layer and its style', () => {
      let app: VcsApp;

      before(async () => {
        app = new VcsApp();
        const config = {
          styles: [new VectorStyleItem({ name: 'style' }).toJSON()],
          layers: [
            { ...new VectorLayer({ name: 'layer' }).toJSON(), style: 'style' },
          ],
        };
        await app.addModule(new VcsModule({ _id: 'base', ...config }));
        await app.addModule(new VcsModule({ _id: 'override', ...config }));
        await app.removeModule('override');
      });

      after(() => {
        app.destroy();
      });

      it('should restore the layer with the restored style', () => {
        const layer = app.layers.getByKey('layer') as VectorLayer;
        expect(layer.style).to.equal(app.styles.getByKey('style'));
      });
    });

    describe('if a module overrides only the style of a layer of another module', () => {
      let app: VcsApp;
      let layer: VectorLayer;

      before(async () => {
        app = new VcsApp();
        const config = {
          styles: [new VectorStyleItem({ name: 'style' }).toJSON()],
          layers: [
            { ...new VectorLayer({ name: 'layer' }).toJSON(), style: 'style' },
          ],
        };
        await app.addModule(new VcsModule({ _id: 'base', ...config }));
        layer = app.layers.getByKey('layer') as VectorLayer;
      });

      after(() => {
        app.destroy();
      });

      it('should set the overriding style on the layer, and the restored style once the module is removed', async () => {
        await app.addModule(
          new VcsModule({
            _id: 'theme',
            styles: [new VectorStyleItem({ name: 'style' }).toJSON()],
          }),
        );
        const overriding = app.styles.getByKey('style');
        expect(overriding?.[moduleIdSymbol]).to.equal('theme');
        expect(layer.style).to.equal(overriding);

        await app.removeModule('theme');
        const restored = app.styles.getByKey('style');
        expect(restored).to.not.equal(overriding);
        expect(layer.style).to.equal(restored);
      });
    });

    describe('if removing the same module twice', () => {
      let module: VcsModule;
      let app: VcsApp;
      let startingVp: Viewpoint;
      let removed: SinonSpy;

      before(async () => {
        startingVp = new Viewpoint({
          name: 'foo',
          groundPosition: [13, 52],
          distance: 200,
        });
        module = new VcsModule({
          layers: [
            new VectorLayer({ name: 'foo' }).toJSON(),
            new VectorLayer({ name: 'bar', activeOnStartup: true }).toJSON(),
          ],
          viewpoints: [new Viewpoint({}).toJSON(), startingVp.toJSON()],
          maps: [new OpenlayersMap({ name: 'foo' }).toJSON()],
          startingViewpointName: 'foo',
          startingMapName: 'foo',
        });
        app = new VcsApp();
        removed = sinon.spy();
        app.moduleRemoved.addEventListener(removed);
        await app.addModule(module);
        await app.removeModule(module._id);
      });

      after(() => {
        app.destroy();
      });

      it('should remove the module', () => {
        expect(app.getModuleById(module._id)).to.be.undefined;
      });

      it('should raise the moduleRemoved event once', () => {
        expect(removed).to.have.been.calledOnce;
      });

      it('should remove the modules resources', () => {
        expect([...app.layers]).to.be.empty;
        expect([...app.maps]).to.be.empty;
        expect([...app.viewpoints]).to.be.empty;
      });
    });
  });

  describe('replacing a map', () => {
    // core swaps the map and keeps nothing: the caller decides whether the replacement is shown (keepState in the UI)
    let app: VcsApp;

    beforeEach(() => {
      app = new VcsApp();
    });

    afterEach(() => {
      app.destroy();
    });

    it('should not activate the replacement of the active map', async () => {
      const map = new OpenlayersMap({ name: 'foo' });
      app.maps.add(map);
      await app.maps.setActiveMap('foo');
      const replacement = app.maps.replaceConfig(map, map.toJSON());
      expect(map.isDestroyed).to.be.true;
      expect(app.maps.activeMap).to.be.null;
      expect(replacement.active).to.be.false;
    });

    it('should keep the viewpoint, if the caller activates the replacement of the active map', async () => {
      const map = new OpenlayersMap({ name: 'foo' });
      app.maps.add(map);
      await app.maps.setActiveMap('foo');
      await map.gotoViewpoint(
        new Viewpoint({ groundPosition: [13, 52], distance: 200 }),
      );
      const replacement = app.maps.replaceConfig(map, map.toJSON());
      await app.maps.setActiveMap('foo');
      expect(app.maps.activeMap).to.equal(replacement);
      // the viewpoint is cached once the replaced map is removed, before it is destroyed
      const groundPosition = replacement.getViewpointSync()!.groundPosition!;
      expect(groundPosition[0]).to.be.closeTo(13, 0.0001);
      expect(groundPosition[1]).to.be.closeTo(52, 0.0001);
    });

    it('should not activate the replacement of an inactive map', async () => {
      const active = new OpenlayersMap({ name: 'active' });
      app.maps.add(active);
      app.maps.add(new OpenlayersMap({ name: 'inactive' }));
      await app.maps.setActiveMap('active');
      const replacement = app.maps.replaceConfig(
        app.maps.getByKey('inactive')!,
        { type: OpenlayersMap.className, name: 'inactive' },
      );
      expect(app.maps.activeMap).to.equal(active);
      expect(replacement.active).to.be.false;
    });
  });

  describe('a map of a module, which fails to initialize', () => {
    let app: VcsApp;
    let config: VcsModuleConfig;

    beforeEach(async () => {
      app = new VcsApp();
      config = {
        _id: 'module',
        maps: [
          { type: OpenlayersMap.className, name: 'fallback' },
          {
            type: ObliqueMap.className,
            name: 'broken',
            fallbackMap: 'fallback',
          },
          { type: OpenlayersMap.className, name: 'last' },
        ],
        startingMapName: 'fallback',
      };
      await app.addModule(new VcsModule(config));
      const broken = app.maps.getByKey('broken') as ObliqueMap;
      sinon.stub(broken, 'initialize').callsFake(() => {
        broken.initializedPromise = Promise.reject(
          new Error('WebGL is not supported'),
        );
        return broken.initializedPromise;
      });
      sinon.stub(getLogger('MapCollection'), 'error');
      await app.maps.setActiveMap('broken');
    });

    afterEach(() => {
      sinon.restore();
      app.destroy();
    });

    it('activates the fallback map', () => {
      expect(app.maps.activeMap?.name).to.equal('fallback');
    });

    it('saves the module with the map at its position', () => {
      expect(app.serializeModule('module').maps).to.eql(config.maps);
    });

    it('loads the map again, when the saved module is loaded', async () => {
      const saved = app.serializeModule('module');
      await app.removeModule('module');
      await app.addModule(new VcsModule(saved));
      expect(app.maps.getByKey('broken')?.failed).to.be.false;
    });

    it('activates the map, once it is replaced', async () => {
      app.setDynamicModule(app.getModuleById('module')!);
      app.maps.replaceConfig(app.maps.getByKey('broken')!, config.maps![1]);
      await app.maps.setActiveMap('broken');
      expect(app.maps.activeMap?.name).to.equal('broken');
    });

    it('loads another module, if only the failed map is left', async () => {
      app.maps.remove(app.maps.getByKey('fallback')!);
      app.maps.remove(app.maps.getByKey('last')!);
      await app.addModule(new VcsModule({ _id: 'other' }));
      expect(app.getModuleById('other')).to.exist;
      expect(app.maps.activeMap).to.be.null;
    });

    it('loads another module with a starting oblique collection', async () => {
      await app.addModule(
        new VcsModule({
          _id: 'other',
          obliqueCollections: [{ name: 'collection' }],
          startingObliqueCollectionName: 'collection',
        }),
      );
      expect(app.getModuleById('other')).to.exist;
    });
  });

  describe('replacing an oblique collection', () => {
    // core swaps the collection and keeps nothing: the caller decides what the maps show (keepState in the UI)
    let app: VcsApp;
    let current: ObliqueCollection;
    let map: ObliqueMap;

    beforeEach(() => {
      app = new VcsApp();
      current = new ObliqueCollection({ name: 'collection' });
      app.obliqueCollections.add(current);
      map = new ObliqueMap({ name: 'oblique' });
      app.maps.add(map);
    });

    afterEach(() => {
      app.destroy();
    });

    describe('shown on a map', () => {
      beforeEach(async () => {
        await map.setCollection(current);
        await app.maps.setActiveMap('oblique');
      });

      it('should make the map fall back to the default collection', async () => {
        const changed = nextCollection(map);
        const replacement = app.obliqueCollections.replaceConfig(
          current,
          current.toJSON(),
        );
        expect(current.isDestroyed).to.be.true;
        const fallback = await changed;
        expect(fallback).to.be.an.instanceOf(DefaultObliqueCollection);
        expect(map.collection).to.equal(fallback);
        expect(map.collection).to.not.equal(replacement);
      });
    });

    describe('set on a map, which was not activated yet', () => {
      beforeEach(async () => {
        // as a module with a startingObliqueCollectionName does: the map is not initialized and only keeps the collection
        await map.setCollection(current);
        expect(map.collection).to.be.null;
      });

      it('should make the map load the default collection, once it is activated', async () => {
        app.obliqueCollections.replaceConfig(current, current.toJSON());
        await app.maps.setActiveMap('oblique');
        expect(map.collection).to.be.an.instanceOf(DefaultObliqueCollection);
      });
    });
  });

  describe('an oblique map, after setting another collection failed', () => {
    let app: VcsApp;
    let map: ObliqueMap;
    let shown: ObliqueCollection;
    let failed: ObliqueCollection;
    const viewpoint = new Viewpoint({
      groundPosition: [13, 52],
      distance: 200,
    });

    /** like a click on a collection in the content tree, which has no image at the current location */
    async function failToSetCollection(): Promise<void> {
      sinon.stub(failed, 'hasImageAtCoordinate').resolves(false);
      const failedToSet = sinon.spy();
      map.failedToSetCollection.addEventListener(failedToSet);
      await map.setCollection(failed, viewpoint);
      expect(failedToSet).to.have.been.calledOnce;
      expect(map.collection).to.equal(shown);
    }

    beforeEach(async () => {
      app = new VcsApp();
      await app.addModule(
        new VcsModule({
          _id: 'aerial',
          obliqueCollections: [
            new ObliqueCollection({ name: 'shown' }).toJSON(),
          ],
        }),
      );
      shown = app.obliqueCollections.getByKey('shown')!;
      failed = new ObliqueCollection({ name: 'failed' });
      app.obliqueCollections.add(failed);
      map = new ObliqueMap({
        name: 'oblique',
        maintainViewpointOnCollectionChange: true,
      });
      app.maps.add(map);
      await map.setCollection(shown);
      await app.maps.setActiveMap('oblique');
    });

    afterEach(() => {
      sinon.restore();
      app.destroy();
    });

    it('keeps the shown collection after a load error and falls back when its module leaves', async () => {
      const error = new Error('Failed to fetch metadata');
      sinon.stub(failed, 'load').rejects(error);
      await expect(map.setCollection(failed)).to.be.rejectedWith(error);
      expect(map.collection).to.equal(shown);
      expect(map.currentOrPendingCollection).to.equal(shown);

      const changed = nextCollection(map);
      await app.removeModule('aerial');
      expect(await changed).to.be.an.instanceOf(DefaultObliqueCollection);
    });

    it('falls back if the shown collection disappears before a load rejects', async () => {
      const error = new Error('Failed to fetch metadata');
      sinon.stub(failed, 'load').callsFake(async () => {
        await app.removeModule('aerial');
        throw error;
      });
      await expect(map.setCollection(failed)).to.be.rejectedWith(error);
      expect(map.collection).to.be.an.instanceOf(DefaultObliqueCollection);
      expect(map.currentOrPendingCollection).to.equal(map.collection);
    });

    it('leaves a newer selection alone when an earlier load rejects', async () => {
      const other = new ObliqueCollection({ name: 'other' });
      app.obliqueCollections.add(other);
      const error = new Error('Failed to fetch metadata');
      sinon.stub(failed, 'load').callsFake(async () => {
        await map.setCollection(other);
        throw error;
      });
      await expect(map.setCollection(failed)).to.be.rejectedWith(error);
      expect(map.collection).to.equal(other);
      expect(map.currentOrPendingCollection).to.equal(other);
    });

    it('restores the shown collection when the image check rejects', async () => {
      const error = new Error('Image check failed');
      sinon.stub(failed, 'hasImageAtCoordinate').rejects(error);
      await expect(map.setCollection(failed, viewpoint)).to.be.rejectedWith(
        error,
      );
      expect(map.currentOrPendingCollection).to.equal(shown);
      expect(map.collection).to.equal(shown);
    });

    it('ignores a successful image check after a newer selection', async () => {
      const other = new ObliqueCollection({ name: 'other' });
      app.obliqueCollections.add(other);
      sinon.stub(failed, 'hasImageAtCoordinate').callsFake(async () => {
        await map.setCollection(other);
        return true;
      });
      await map.setCollection(failed, viewpoint);
      expect(map.collection).to.equal(other);
      expect(map.currentOrPendingCollection).to.equal(other);
    });

    it('should fall back to the default collection, once the module of the shown collection is removed', async () => {
      await failToSetCollection();
      const changed = Promise.race([
        nextCollection(map),
        new Promise<undefined>((resolve) => {
          setTimeout(() => {
            resolve(undefined);
          }, 500);
        }),
      ]);
      await app.removeModule('aerial');
      expect(shown.isDestroyed).to.be.true;
      expect(await changed, 'the map sets a collection').to.exist;
      expect(map.collection).to.not.equal(shown);
    });

    it('should show a collection set while the failed check was pending (control, passes today)', async () => {
      let resolveCheck: (canShow: boolean) => void = () => {};
      let checkStarted: () => void = () => {};
      const started = new Promise<void>((resolve) => {
        checkStarted = resolve;
      });
      sinon.stub(failed, 'hasImageAtCoordinate').callsFake(() => {
        checkStarted();
        return new Promise<boolean>((resolve) => {
          resolveCheck = resolve;
        });
      });
      const other = new ObliqueCollection({ name: 'other' });
      app.obliqueCollections.add(other);
      let openLoad: () => void = () => {};
      const loadOpened = new Promise<void>((resolve) => {
        openLoad = resolve;
      });
      const load = other.load.bind(other);
      sinon.stub(other, 'load').callsFake(() => loadOpened.then(load));

      const failing = map.setCollection(failed, viewpoint);
      await started;
      const switching = map.setCollection(other);
      // the failed check finishes while the other collection is loading
      resolveCheck(false);
      await failing;
      openLoad();
      await switching;
      expect(map.collection).to.equal(other);
    });

    describe('if the shown collection is destroyed while the failed check is pending', () => {
      let resolveCheck: (canShow: boolean) => void;
      let failing: Promise<void>;
      let changed: Promise<ObliqueCollection | undefined>;

      beforeEach(async () => {
        let checkStarted: () => void = () => {};
        const started = new Promise<void>((resolve) => {
          checkStarted = resolve;
        });
        sinon.stub(failed, 'hasImageAtCoordinate').callsFake(() => {
          checkStarted();
          return new Promise<boolean>((resolve) => {
            resolveCheck = resolve;
          });
        });
        failing = map.setCollection(failed, viewpoint);
        await started;
        changed = Promise.race([
          nextCollection(map),
          new Promise<undefined>((resolve) => {
            setTimeout(() => {
              resolve(undefined);
            }, 500);
          }),
        ]);
      });

      it('should fall back to the default collection, if the module of the shown collection is removed', async () => {
        await app.removeModule('aerial');
        expect(shown.isDestroyed).to.be.true;
        resolveCheck(false);
        await failing;
        expect(await changed, 'the map sets a collection').to.exist;
        expect(map.collection).to.not.equal(shown);
      });

      it('should fall back to the default collection, if the shown collection is replaced', async () => {
        app.setDynamicModule(app.getModuleById('aerial')!);
        const replacement = app.obliqueCollections.replaceConfig(
          shown,
          shown.toJSON(),
        );
        expect(shown.isDestroyed).to.be.true;
        resolveCheck(false);
        await failing;
        const next = await changed;
        expect(next, 'the map sets a collection').to.exist;
        // without the sync hooks, core does not follow the replacement
        expect(next).to.not.equal(replacement);
        expect(map.collection).to.not.equal(shown);
      });

      it('should show a collection set by a listener of failedToSetCollection, instead of the default collection', async () => {
        app.setDynamicModule(app.getModuleById('aerial')!);
        const replacement = app.obliqueCollections.replaceConfig(
          shown,
          shown.toJSON(),
        );
        // like keepState in the module editor, which waits for the pending switch to fail
        const listener = map.failedToSetCollection.addEventListener(() => {
          listener();
          // eslint-disable-next-line no-void
          void map.setCollection(replacement);
        });
        resolveCheck(false);
        await failing;
        expect(await changed).to.equal(replacement);
        expect(map.collection).to.equal(replacement);
      });
    });
  });

  describe('a map or collection replaced while it is still loading', () => {
    // the caller shows the replacement, as keepState in the UI does: these specs call setActiveMap / setCollection
    let app: VcsApp;

    beforeEach(() => {
      app = new VcsApp();
    });

    afterEach(() => {
      sinon.restore();
      app.destroy();
    });

    describe('a map', () => {
      it('should activate the replacement of a map, which is replaced while it is activated', async () => {
        const map = new OpenlayersMap({ name: 'foo' });
        app.maps.add(map);
        const activating = app.maps.setActiveMap('foo');
        // the map is still initializing
        const replacement = app.maps.replaceConfig(map, map.toJSON());
        await activating;
        expect(map.isDestroyed).to.be.true;
        expect(app.maps.activeMap).to.equal(replacement);
        expect(replacement.active).to.be.true;
      });
    });

    describe('an oblique collection', () => {
      let map: ObliqueMap;
      let shown: ObliqueCollection;
      let loading: ObliqueCollection;
      let loadingLoad: SinonStub;
      let openLoad: () => void;

      beforeEach(async () => {
        shown = new ObliqueCollection({ name: 'shown' });
        loading = new ObliqueCollection({ name: 'loading' });
        app.obliqueCollections.add(shown);
        app.obliqueCollections.add(loading);
        map = new ObliqueMap({
          name: 'oblique',
          maintainViewpointOnCollectionChange: true,
        });
        app.maps.add(map);
        await map.setCollection(shown);
        await app.maps.setActiveMap('oblique');
        const loadOpened = new Promise<void>((resolve) => {
          openLoad = resolve;
        });
        const load = loading.load.bind(loading);
        loadingLoad = sinon
          .stub(loading, 'load')
          .callsFake(() => loadOpened.then(load));
      });

      it('should be the currentOrPendingCollection, while the map loads it', async () => {
        const switching = map.setCollection(loading);
        expect(map.collection).to.equal(shown);
        expect(map.currentOrPendingCollection).to.equal(loading);
        openLoad();
        await switching;
        expect(map.currentOrPendingCollection).to.equal(loading);
      });

      it('should not be the currentOrPendingCollection, after setting it failed', async () => {
        sinon.stub(loading, 'hasImageAtCoordinate').resolves(false);
        openLoad();
        await map.setCollection(
          loading,
          new Viewpoint({ groundPosition: [13, 52], distance: 200 }),
        );
        expect(map.collection).to.equal(shown);
        expect(map.currentOrPendingCollection).to.equal(shown);
      });

      it('should show the replacement of a collection, which the map is still loading, if the caller sets it', async () => {
        // like a click on the collection in the content tree, while its config is edited
        const switching = map.setCollection(loading);
        // the map waits for the collection to load, when it is replaced
        await new Promise((resolve) => {
          setTimeout(resolve, 0);
        });
        expect(loadingLoad).to.have.been.calledOnce;
        // the caller finds the maps loading the collection, before replacing it
        expect(map.currentOrPendingCollection).to.equal(loading);
        const replacement = app.obliqueCollections.replaceConfig(
          loading,
          loading.toJSON(),
        );
        await map.setCollection(replacement);
        expect(map.collection).to.equal(replacement);
        // the replaced collection finishes loading after the replacement is shown, and must not win over it
        openLoad();
        await switching;
        expect(map.collection).to.equal(replacement);
      });

      describe('if the collection the map loads is destroyed meanwhile', () => {
        // the caller does not set another collection

        /** stubs load of the collection: it loads once open is called */
        function holdLoad(collection: ObliqueCollection): {
          open: () => void;
          load: SinonStub;
        } {
          let open: () => void = () => {};
          const opened = new Promise<void>((resolve) => {
            open = resolve;
          });
          const originalLoad = collection.load.bind(collection);
          const load = sinon
            .stub(collection, 'load')
            .callsFake(() => opened.then(originalLoad));
          return { open, load };
        }

        /** sets the held collection and resolves once the map waits for it to load */
        async function startLoading(
          collection: ObliqueCollection,
          load: SinonStub,
        ): Promise<{ switching: Promise<void> }> {
          const switching = map.setCollection(collection);
          await new Promise((resolve) => {
            setTimeout(resolve, 0);
          });
          expect(load).to.have.been.calledOnce;
          return { switching };
        }

        it('should keep the shown collection, if the collection is replaced', async () => {
          const edited = new ObliqueCollection({ name: 'edited' });
          app.obliqueCollections.add(edited);
          const { open, load } = holdLoad(edited);
          const { switching } = await startLoading(edited, load);
          app.obliqueCollections.replaceConfig(edited, edited.toJSON());
          expect(edited.isDestroyed).to.be.true;
          open();
          await switching;
          expect(map.collection).to.equal(shown);
          expect(map.currentOrPendingCollection).to.equal(shown);
        });

        it('should keep the shown collection, if the module of the collection is removed', async () => {
          await app.addModule(
            new VcsModule({
              _id: 'aerial',
              obliqueCollections: [
                new ObliqueCollection({ name: 'fromModule' }).toJSON(),
              ],
            }),
          );
          const fromModule = app.obliqueCollections.getByKey('fromModule')!;
          const { open, load } = holdLoad(fromModule);
          const { switching } = await startLoading(fromModule, load);
          await app.removeModule('aerial');
          expect(fromModule.isDestroyed).to.be.true;
          open();
          await switching;
          expect(map.collection).to.equal(shown);
        });

        it('should fall back to the default collection, if the shown collection is destroyed as well', async () => {
          await app.addModule(
            new VcsModule({
              _id: 'aerial',
              obliqueCollections: [
                new ObliqueCollection({ name: 'first' }).toJSON(),
                new ObliqueCollection({ name: 'second' }).toJSON(),
              ],
            }),
          );
          const first = app.obliqueCollections.getByKey('first')!;
          const second = app.obliqueCollections.getByKey('second')!;
          await map.setCollection(first);
          const { open, load } = holdLoad(second);
          const { switching } = await startLoading(second, load);
          await app.removeModule('aerial');
          expect(first.isDestroyed).to.be.true;
          expect(second.isDestroyed).to.be.true;
          open();
          await switching;
          expect(map.collection).to.be.an.instanceOf(DefaultObliqueCollection);
        });
      });
    });
  });

  describe('replacing a style', () => {
    let app: VcsApp;

    beforeEach(() => {
      app = new VcsApp();
    });

    afterEach(() => {
      app.destroy();
    });

    async function checkNamedStyle(overrideLayer: boolean): Promise<void> {
      const roads = {
        type: 'VectorLayer',
        name: 'roads',
        style: 'roadStyle',
      };
      const red = new VectorStyleItem({
        name: 'roadStyle',
        fill: { color: [255, 0, 0, 1] },
      });
      const standard = new VectorStyleItem({
        ...getDefaultVectorStyleItemOptions(),
        name: 'roadStyle',
      });
      await app.addModule(
        new VcsModule({
          _id: 'base',
          styles: [red.toJSON()],
          layers: [roads],
        }),
      );
      await app.addModule(
        new VcsModule({
          _id: 'theme',
          styles: [standard.toJSON()],
          layers: overrideLayer ? [roads] : [],
        }),
      );
      const saved = app.serializeModule('base');
      expect(saved.layers?.[0]).to.have.property('style', 'roadStyle');
      await app.removeModule('theme');
      expect(app.serializeModule('base').layers?.[0]).to.have.property(
        'style',
        'roadStyle',
      );

      const restored = new VcsApp();
      try {
        await restored.addModule(new VcsModule(saved));
        const layer = restored.layers.getByKey('roads') as VectorLayer;
        expect(layer.style).to.equal(restored.styles.getByKey('roadStyle'));
        expect(layer.style.equals(red)).to.be.true;
      } finally {
        restored.destroy();
      }
    }

    it('preserves a named style matching the default on a live layer', () =>
      checkNamedStyle(false));

    it('preserves a named style matching the default on a shadowed layer', () =>
      checkNamedStyle(true));

    it('does not turn a private default style into a reference with the same name', () => {
      const style = new VectorStyleItem({
        ...getDefaultVectorStyleItemOptions(),
        name: 'private',
      });
      app.styles.add(new VectorStyleItem({ name: style.name }));
      app.layers.add(new VectorLayer({ style }));
      expect(
        app.serializeModule(app.dynamicModuleId).layers?.[0],
      ).not.to.have.property('style');
    });

    it('should set the replacement as style, default style and highlight style of the layers using it', () => {
      const current = new VectorStyleItem({ name: 'style' });
      app.styles.add(current);
      const layer = new VectorLayer({
        name: 'layer',
        style: current,
        highlightStyle: current,
      });
      app.layers.add(layer);
      const replacement = app.styles.replaceConfig(current, current.toJSON());
      expect(layer.style).to.equal(replacement);
      expect(layer.defaultStyle).to.equal(replacement);
      expect(layer.highlightStyle).to.equal(replacement);
    });

    it('rebinds both names when a rename overrides one style and restores another', async () => {
      await app.addModule(
        new VcsModule({
          _id: 'base',
          styles: [
            new VectorStyleItem({ name: 'style' }).toJSON(),
            new VectorStyleItem({ name: 'renamed' }).toJSON(),
          ],
        }),
      );
      const project = new VcsModule({ _id: 'project' });
      await app.addModule(project);
      app.setDynamicModule(project);
      const overriding = new VectorStyleItem({ name: 'style' });
      app.styles.override(overriding);
      const layer = new VectorLayer({
        name: 'layer',
        style: overriding,
        highlightStyle: overriding,
      });
      const destination = new VectorLayer({
        name: 'destination',
        style: app.styles.getByKey('renamed'),
      });
      app.layers.add(layer);
      app.layers.add(destination);
      const changed = sinon.spy();
      layer.styleChanged.addEventListener(changed);
      const renamed = app.styles.renameItem(overriding, 'renamed');
      const restored = app.styles.getByKey('style');
      expect(restored?.[moduleIdSymbol]).to.equal('base');
      expect(changed).to.have.been.calledOnceWithExactly(restored);
      expect(layer.style).to.equal(restored);
      expect(layer.defaultStyle).to.equal(restored);
      expect(layer.highlightStyle).to.equal(restored);
      expect(destination.style).to.equal(renamed);
      expect(destination.defaultStyle).to.equal(renamed);
    });

    it('uses the class default instead of following a rename without a shadow', () => {
      const current = new VectorStyleItem({ name: 'style' });
      app.styles.add(current);
      const layer = new VectorLayer({
        name: 'layer',
        style: current,
        highlightStyle: current,
      });
      app.layers.add(layer);
      const renamed = app.styles.renameItem(current, 'renamed');
      expect(current.isDestroyed).to.be.true;
      expect(layer.style).not.to.equal(renamed);
      expect(layer.style.isDestroyed).to.be.false;
      expect(layer.style.equals(layer.getStyleOrDefaultStyle())).to.be.true;
      expect(layer.defaultStyle).to.equal(layer.style);
      expect(layer.highlightStyle).to.be.undefined;
      const saved = app.serializeModule(app.dynamicModuleId).layers?.[0];
      expect(saved).not.to.have.property('style');
      expect(saved).not.to.have.property('highlightStyle');
    });

    it('drops missing style references when a different module provided the style', async () => {
      await app.addModule(
        new VcsModule({
          _id: 'theme',
          styles: [
            new VectorStyleItem({
              name: 'red',
              fill: { color: [255, 0, 0, 1] },
            }).toJSON(),
          ],
        }),
      );
      const roads = {
        type: 'VectorLayer',
        name: 'roads',
        style: 'red',
        highlightStyle: 'red',
      };
      await app.addModule(new VcsModule({ _id: 'base', layers: [roads] }));
      const layer = app.layers.getByKey('roads') as VectorLayer;
      const red = app.styles.getByKey('red')!;
      expect(layer.style).to.equal(red);
      expect(layer.highlightStyle).to.equal(red);
      await app.removeModule('theme');
      expect(red.isDestroyed).to.be.true;
      expect(layer.style.isDestroyed).to.be.false;
      expect(layer.defaultStyle).to.equal(layer.style);
      expect(layer.highlightStyle).to.be.undefined;
      const saved = app.serializeModule('base').layers?.[0];
      expect(saved).not.to.have.property('style');
      expect(saved).not.to.have.property('highlightStyle');
    });

    it('falls back once when no shadow of a removed style can be restored', async () => {
      class UnloadableStyle extends StyleItem {
        static get className(): string {
          return 'UnloadableStyle';
        }
      }
      app.styleClassRegistry.registerClass(
        app.dynamicModuleId,
        UnloadableStyle.className,
        UnloadableStyle,
      );
      await app.addModule(
        new VcsModule({
          _id: 'base',
          styles: [new UnloadableStyle({ name: 'style' }).toJSON()],
        }),
      );
      await app.addModule(
        new VcsModule({
          _id: 'theme',
          styles: [new VectorStyleItem({ name: 'style' }).toJSON()],
        }),
      );
      const overriding = app.styles.getByKey('style') as VectorStyleItem;
      const layer = new VectorLayer({
        name: 'layer',
        style: overriding,
        highlightStyle: overriding,
      });
      app.layers.add(layer);
      app.styleClassRegistry.unregisterClass(
        app.dynamicModuleId,
        UnloadableStyle.className,
      );
      const changed = sinon.spy();
      layer.styleChanged.addEventListener(changed);
      await app.removeModule('theme');
      expect(app.styles.hasKey('style')).to.be.false;
      expect(changed).to.have.been.calledOnce;
      expect(layer.style).not.to.equal(overriding);
      expect(layer.style.isDestroyed).to.be.false;
      expect(layer.defaultStyle).to.equal(layer.style);
      expect(layer.highlightStyle).to.be.undefined;
    });

    it('clears the highlight style when a declarative style takes the name', () => {
      const current = new VectorStyleItem({ name: 'style' });
      app.styles.add(current);
      const layer = new VectorLayer({
        name: 'layer',
        style: current,
        highlightStyle: current,
      });
      app.layers.add(layer);
      const replacement = app.styles.replaceConfig(
        current,
        new DeclarativeStyleItem({ name: 'style' }).toJSON(),
      );
      expect(layer.style).to.equal(replacement);
      expect(layer.highlightStyle).to.be.undefined;
    });

    it('keeps an independent default or current style on plain removal', () => {
      const removed = new VectorStyleItem({ name: 'temporary' });
      app.styles.add(removed);
      const first = new VectorLayer({ name: 'first' });
      const second = new VectorLayer({ name: 'second', style: removed });
      const independent = first.defaultStyle;
      first.setStyle(removed);
      second.setStyle(independent);
      app.layers.add(first);
      app.layers.add(second);
      app.styles.remove(removed);
      expect(removed.isDestroyed).to.be.true;
      expect(first.style).to.equal(independent);
      expect(second.style).to.equal(independent);
      expect(second.defaultStyle).not.to.equal(removed);
    });
  });

  describe('replacing a vector cluster group', () => {
    let app: VcsApp;
    let layer: VectorLayer;

    function countAddFeatureListeners(): number {
      return layer.getSource().getListeners('addfeature')?.length ?? 0;
    }

    beforeEach(async () => {
      app = new VcsApp();
      const module = new VcsModule({
        _id: 'base',
        vectorClusterGroups: [{ name: 'group' }],
        layers: [
          new VectorLayer({
            name: 'layer',
            vectorClusterGroup: 'group',
          }).toJSON(),
        ],
      });
      await app.addModule(module);
      app.setDynamicModule(module);
      layer = app.layers.getByKey('layer') as VectorLayer;
      await layer.activate();
    });

    afterEach(() => {
      app.destroy();
    });

    it('should not leave listeners of the replaced groups on the source of an active layer', () => {
      const before = countAddFeatureListeners();
      // the group listens to the source of the active layer
      expect(before).to.be.greaterThan(0);
      for (let i = 0; i < 3; i++) {
        const group = app.vectorClusterGroups.getByKey('group')!;
        app.vectorClusterGroups.replaceConfig(group, group.toJSON());
      }
      expect(countAddFeatureListeners()).to.equal(before);
    });
  });

  describe('replacing a clipping polygon', () => {
    // core keeps nothing: the state of the replacement is up to the caller, also if it is active on startup
    let app: VcsApp;

    beforeEach(() => {
      app = new VcsApp();
    });

    afterEach(() => {
      app.destroy();
    });

    it('should not activate the replacement of an active polygon, which is not active on startup', () => {
      const current = new ClippingPolygonObject({ coordinates: [] });
      app.clippingPolygons.add(current);
      current.activate();
      const replacement = app.clippingPolygons.replaceConfig(
        current,
        current.toJSON(),
      );
      expect(replacement.active).to.be.false;
    });

    it('should not activate the replacement of an inactive polygon, which is active on startup', () => {
      const current = new ClippingPolygonObject({
        coordinates: [],
        activeOnStartup: true,
      });
      app.clippingPolygons.add(current);
      const replacement = app.clippingPolygons.replaceConfig(
        current,
        current.toJSON(),
      );
      expect(replacement.active).to.be.false;
    });
  });

  describe('replacing the config of a layer', () => {
    let app: VcsApp;

    const getNames = (): string[] => [...app.layers].map((l) => l.name);
    const replace = (name: string, changes: object): void => {
      app.layers.replaceConfig(app.layers.getByKey(name)!, {
        ...app.layers.getSerializedByKey(name)!,
        ...changes,
      });
    };

    beforeEach(() => {
      app = new VcsApp();
      app.layers.add(new VectorLayer({ name: 'a', zIndex: 0 }));
      app.layers.add(new VectorLayer({ name: 'b', zIndex: 10 }));
      app.layers.add(new VectorLayer({ name: 'c', zIndex: 10 }));
      app.layers.add(new VectorLayer({ name: 'd', zIndex: 20 }));
    });

    afterEach(() => {
      app.destroy();
    });

    it('should move the layer up and save the new z index, if the config raises it', () => {
      replace('a', { zIndex: 15 });
      expect(getNames()).to.have.ordered.members(['b', 'c', 'a', 'd']);
      expect(app.layers.getSerializedByKey('a')).to.have.property('zIndex', 15);
    });

    it('should move the layer down and save the new z index, if the config lowers it', () => {
      replace('d', { zIndex: 5 });
      expect(getNames()).to.have.ordered.members(['a', 'd', 'b', 'c']);
      expect(app.layers.getSerializedByKey('d')).to.have.property('zIndex', 5);
    });

    it('should keep the position among layers with the same z index, if the config does not change it', () => {
      replace('b', { properties: { title: 'b' } });
      expect(getNames()).to.have.ordered.members(['a', 'b', 'c', 'd']);
    });

    it('should keep the position of a moved layer, if the config does not change the z index', () => {
      // its local z index, which is the one serialized, is raised to 10. its own stays 0
      app.layers.moveTo(app.layers.getByKey('a')!, 1);
      expect(getNames()).to.have.ordered.members(['b', 'a', 'c', 'd']);
      replace('a', { properties: { title: 'a' } });
      expect(getNames()).to.have.ordered.members(['b', 'a', 'c', 'd']);
    });
  });

  describe('renaming a layer', () => {
    let app: VcsApp;

    beforeEach(() => {
      app = new VcsApp();
    });

    afterEach(() => {
      app.destroy();
    });

    it('should keep the position of a layer, which was moved above layers with a higher z index', () => {
      app.layers.add(new VectorLayer({ name: 'a', zIndex: 0 }));
      app.layers.add(new VectorLayer({ name: 'b', zIndex: 10 }));
      app.layers.add(new VectorLayer({ name: 'd', zIndex: 20 }));
      const current = new VectorLayer({ name: 'c', zIndex: 0 });
      app.layers.add(current);
      // its local z index is raised to the one of b, the layer below it
      app.layers.moveTo(current, 2);
      expect([...app.layers].map((l) => l.name)).to.have.ordered.members([
        'a',
        'b',
        'c',
        'd',
      ]);

      // the app serializes the local z index 10, so the replacement is inserted after c
      app.layers.renameItem(current, 'renamed');
      expect([...app.layers].map((l) => l.name)).to.have.ordered.members([
        'a',
        'b',
        'renamed',
        'd',
      ]);
    });

    it('should keep the position of a layer, if the replacement is placed after it', () => {
      app.layers.add(new VectorLayer({ name: 'a', zIndex: 0 }));
      const current = new VectorLayer({ name: 'c', zIndex: 0 });
      app.layers.add(current);
      app.layers.add(new VectorLayer({ name: 'd', zIndex: 0 }));

      app.layers.renameItem(current, 'renamed');
      expect([...app.layers].map((l) => l.name)).to.have.ordered.members([
        'a',
        'renamed',
        'd',
      ]);
    });
  });

  describe('locale', () => {
    let app: VcsApp;

    before(() => {
      app = new VcsApp();
    });

    after(() => {
      app.destroy();
    });

    it('should synchronize the app.locale with the layerCollection locale', () => {
      expect(app.locale).to.be.equal(app.layers.locale);
    });

    it('should synchronize changes to the app.locale with the layerCollection', () => {
      app.locale = 'fr';
      expect(app.layers.locale).to.be.equal('fr');
    });

    it('should not change the locale if the locale is not valid', () => {
      app.locale = 'test';
      expect(app.locale).to.not.be.equal('test');
    });
  });
});
