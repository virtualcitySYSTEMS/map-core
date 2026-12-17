import { expect } from 'chai';
import { getLogger } from '@vcsuite/logger';
import { Entity, SplitDirection } from '@vcmap-cesium/engine';
import sinon from 'sinon';
import type { LayerOptions } from '../../../src/layer/layer.js';
import Layer from '../../../src/layer/layer.js';
import LayerCollection from '../../../src/util/layerCollection.js';
import { getVcsEventSpy } from '../helpers/cesiumHelpers.js';
import OpenStreetMapLayer from '../../../src/layer/openStreetMapLayer.js';
import { setOpenlayersMap } from '../helpers/openlayersHelpers.js';
import VcsApp from '../../../src/vcsApp.js';
import { getLayerIndex } from '../../../src/vcsModuleHelpers.js';
import type { OverrideCollection } from '../../../src/util/overrideCollection.js';
import makeOverrideCollection from '../../../src/util/overrideCollection.js';
import GlobalHider from '../../../src/layer/globalHider.js';
import VectorLayer from '../../../src/layer/vectorLayer.js';
import VectorClusterGroup from '../../../src/vectorCluster/vectorClusterGroup.js';
import { moduleIdSymbol } from '../../../src/moduleIdSymbol.js';

function getLocalZIndex(layerCollection: LayerCollection, l?: Layer): number {
  if (l) {
    // @ts-expect-error: z index is undefined
    return l[layerCollection.zIndexSymbol] as number;
  }
  return 0;
}

describe('LayerCollection', () => {
  let layer1: Layer;
  let layer2: Layer;
  let layer3: Layer;
  let layer4: Layer;
  let sandbox: sinon.SinonSandbox;

  before(() => {
    layer1 = new Layer({
      name: 'layer1',
    });
    layer2 = new Layer({
      name: 'layer2',
      zIndex: 5,
    });
    layer3 = new Layer({
      name: 'layer3',
      zIndex: 2,
    });
    layer4 = new Layer({
      name: 'layer4',
    });
    sandbox = sinon.createSandbox();
    sandbox.stub(Layer.prototype, 'isSupported').returns(true);
    sandbox.stub(Layer.prototype, 'initialize').resolves();
  });

  after(() => {
    layer1.destroy();
    layer2.destroy();
    layer3.destroy();
    layer4.destroy();
    sandbox.restore();
  });

  describe('creating from an existing array', () => {
    it('should add each layer, sorting by zIndex', () => {
      const layerCollection = LayerCollection.from([
        layer1,
        layer2,
        layer3,
        layer4,
      ]);
      const asArray = [...layerCollection];
      expect(asArray).to.have.ordered.members([layer1, layer4, layer3, layer2]);
      layerCollection.destroy();
    });
  });

  describe('setting globalHider', () => {
    it('transfers an active layer to a different hider exactly once', async () => {
      const layer = new Layer({ hiddenObjectIds: ['building'] });
      const layers = LayerCollection.from([layer]);
      const previous = layers.globalHider;
      await layer.activate();
      const next = new GlobalHider();
      layers.globalHider = next;
      layers.globalHider = next;
      expect(previous.hiddenObjects).to.be.empty;
      expect(next.hiddenObjects).to.eql({ building: 1 });
      layer.deactivate();
      expect(next.hiddenObjects).to.be.empty;
      layers.destroy();
      previous.destroy();
      layer.destroy();
    });

    it('balances shared hide counts on removal, re-addition and clear', async () => {
      const first = new Layer({ name: 'first', hiddenObjectIds: ['building'] });
      const second = new Layer({
        name: 'second',
        hiddenObjectIds: ['building'],
      });
      const layers = LayerCollection.from([first, second]);
      await Promise.all([first.activate(), second.activate()]);
      const { hiddenObjects } = layers.globalHider;
      expect(hiddenObjects.building).to.equal(2);
      layers.remove(first);
      expect(hiddenObjects.building).to.equal(1);
      layers.add(first);
      expect(hiddenObjects.building).to.equal(2);
      layers.clear();
      expect(hiddenObjects).to.be.empty;
      layers.destroy();
      first.destroy();
      second.destroy();
    });

    it('releases the hide count of a replaced layer', async () => {
      const app = new VcsApp();
      const layer = new VectorLayer({
        name: 'old',
        hiddenObjectIds: ['building'],
      });
      app.layers.add(layer);
      await layer.activate();
      expect(app.layers.globalHider.hiddenObjects.building).to.equal(1);
      app.layers.replaceConfig(layer, layer.toJSON());
      expect(app.layers.globalHider.hiddenObjects).to.be.empty;
      app.destroy();
    });

    it('should update the globalHider on all layers of the collection', () => {
      const layerCollection = LayerCollection.from([layer1]);
      const newGlobalHider = new GlobalHider();
      const entity = new Entity();
      newGlobalHider.addFeature('test', entity);
      layerCollection.globalHider = newGlobalHider;
      expect(layer1.globalHider!.hasFeature('test', entity)).to.be.true;
    });
  });

  describe('adding layers', () => {
    let layerCollection: LayerCollection;
    let layer5: Layer;
    let layer6: Layer;

    before(() => {
      layer5 = new Layer({
        name: 'layer5',
      });

      layer6 = new Layer({
        name: 'layer6',
        zIndex: 5,
      });
    });

    beforeEach(() => {
      layerCollection = new LayerCollection();
    });

    afterEach(() => {
      layerCollection.destroy();
    });

    after(() => {
      layer5.destroy();
      layer6.destroy();
    });

    it('should add a layer', () => {
      layerCollection.add(layer1);
      expect(layerCollection.hasKey(layer1.name)).to.be.true;
    });

    it('should raise the added event', () => {
      const spy = sandbox.spy();
      const listener = layerCollection.added.addEventListener(
        (layer: Layer) => {
          expect(layer).to.equal(layer2);
          spy();
          listener();
        },
      );
      layerCollection.add(layer2);
      expect(spy).to.have.been.calledOnce;
    });

    it('should place the layer at the correct location, based on zIndex', () => {
      layerCollection.add(layer1);
      layerCollection.add(layer2);
      layerCollection.add(layer3);
      layerCollection.add(layer4);
      layerCollection.add(layer5);
      const asArray = [...layerCollection];
      expect(asArray).to.have.ordered.members([
        layer1,
        layer4,
        layer5,
        layer3,
        layer2,
      ]);
    });

    it('should add a state change listener and emit state changed', async () => {
      layerCollection.add(layer1);
      const spy = sandbox.spy();
      const listener = layerCollection.stateChanged.addEventListener(
        (layer: Layer) => {
          expect(layer).to.equal(layer1);
          spy();
        },
      );
      await layer1.activate();
      expect(spy).to.have.been.calledTwice;
      layer1.deactivate();
      listener();
    });

    it('should add a zIndex changed listener and move the layer accordingly', () => {
      layerCollection.add(layer1);
      layerCollection.add(layer2);
      layerCollection.add(layer3);
      layerCollection.add(layer4);
      layerCollection.add(layer5);
      const spy = getVcsEventSpy(layerCollection.moved, sandbox);
      layer5.zIndex = 5;
      expect(spy).to.have.been.calledOnceWithExactly(layer5);
      expect(layerCollection.indexOf(layer5)).to.equal(4);
    });

    it('should add a layer at a given index, ensuring, it gets an appropriate local zIndex', () => {
      layerCollection.add(layer1);
      layerCollection.add(layer2);
      layerCollection.add(layer3);
      layerCollection.add(layer4);
      layerCollection.add(layer5);
      layerCollection.add(layer6, 1);
      expect(layerCollection.indexOf(layer6)).to.equal(1);
      layer5.zIndex = 1;
      expect(layerCollection.indexOf(layer5)).to.equal(3); // if layer6 did have zIndex of 5, zIndex 1 would have index 1 and not 3
    });

    it('should set globalHider on added layer', () => {
      layerCollection.add(layer1);
      expect(layer1.globalHider).to.be.equal(layerCollection.globalHider);
    });
  });

  describe('removing layers', () => {
    let layerCollection: LayerCollection;

    beforeEach(() => {
      layerCollection = LayerCollection.from([layer1, layer2, layer3, layer4]);
      layerCollection.remove(layer1);
    });

    afterEach(() => {
      layerCollection.destroy();
    });

    it('should no longer contain the layer', () => {
      expect(layerCollection.has(layer1)).to.be.false;
    });

    it('should no longer listen to state changes', async () => {
      const spy = sandbox.spy();
      const listener = layerCollection.stateChanged.addEventListener(spy);
      await layer1.activate();
      layer1.deactivate();
      expect(spy).to.not.have.been.called;
      listener();
    });

    it('should remove the local zIndex of a layer, ensuring the zIndex is reevaluated on adding the layer again', () => {
      layerCollection.lower(layer2, 3);
      expect(layerCollection.indexOf(layer2)).to.equal(0);
      layerCollection.remove(layer2);
      layerCollection.add(layer2);
      expect(layerCollection.indexOf(layer2)).to.equal(2);
    });

    it('should unset globalHider on removed layer', () => {
      expect(layer1.globalHider).to.be.undefined;
    });
  });

  describe('handling of exclusive layers', () => {
    let app: VcsApp;
    let layerCollection: LayerCollection;
    let layer5: OpenStreetMapLayer;
    let layer6: OpenStreetMapLayer;

    before(async () => {
      app = new VcsApp();
      await setOpenlayersMap(app);
      layer5 = new OpenStreetMapLayer({
        name: 'layer5',
        exclusiveGroups: ['test'],
      });

      layer6 = new OpenStreetMapLayer({
        name: 'layer6',
        zIndex: 5,
        exclusiveGroups: ['test'],
      });
    });

    beforeEach(() => {
      layerCollection = LayerCollection.from([layer1, layer5, layer6]);
    });

    afterEach(() => {
      layerCollection.destroy();
    });

    after(() => {
      layer5.destroy();
      layer6.destroy();
      app.destroy();
    });

    it('should handle exclusivity', async () => {
      await layer5.activate();
      await layer6.activate();
      expect(layer5.active).to.be.false;
    });

    it('should handle changes to exclusivity', async () => {
      await layer5.activate();
      const layer = new Layer({});
      layerCollection.add(layer);
      await layer.activate();
      layer.exclusiveGroups = ['test'];
      expect(layer5.active).to.be.false;
      layer.exclusiveGroups = [];
      await layer5.activate();
      expect(layer.active).to.be.true;
      layer.destroy();
    });

    it('should handle changes to split direction', async () => {
      layer5.splitDirection = SplitDirection.LEFT;
      layer6.splitDirection = SplitDirection.RIGHT;
      await layer5.activate();
      await layer6.activate();
      expect(layer5.active).to.be.true;
      expect(layer6.active).to.be.true;
      layer6.splitDirection = SplitDirection.NONE;
      expect(layer5.active).to.be.false;
    });

    it('should no longer manage exclusivity if a layer is removed', async () => {
      layerCollection.remove(layer6);
      await layer5.activate();
      await layer6.activate();
      expect(layer5.active).to.be.true;
      expect(layer6.active).to.be.true;
    });
  });

  describe('changing render order by moving items', () => {
    let layerCollection: LayerCollection;

    beforeEach(() => {
      layerCollection = LayerCollection.from([layer1, layer2, layer3, layer4]);
    });

    afterEach(() => {
      layerCollection.destroy();
    });

    it('should update the local zIndex according to new order moving forward', () => {
      layerCollection.moveTo(layer1, 2);

      expect([...layerCollection].indexOf(layer1)).to.equal(2);
      expect(getLocalZIndex(layerCollection, layer1)).to.be.greaterThanOrEqual(
        getLocalZIndex(layerCollection, [...layerCollection].at(-2)),
      );
    });

    it('should update the local zIndex when moving backward', () => {
      layerCollection.moveTo(layer2, 1);

      expect([...layerCollection].indexOf(layer2)).to.equal(1);
      expect(getLocalZIndex(layerCollection, layer2)).to.be.greaterThanOrEqual(
        getLocalZIndex(layerCollection, [...layerCollection].at(0)),
      );
    });

    it('should update the local zIndex when moving to the front', () => {
      layerCollection.moveTo(layer2, 0);

      expect([...layerCollection].indexOf(layer2)).to.equal(0);
      expect(getLocalZIndex(layerCollection, layer2)).to.be.lessThanOrEqual(
        getLocalZIndex(layerCollection, [...layerCollection].at(1)),
      );
    });

    it('should update the local zIndex when moving to the back', () => {
      layerCollection.moveTo(layer4, 3);

      expect([...layerCollection].indexOf(layer4)).to.equal(3);
      expect(getLocalZIndex(layerCollection, layer4)).to.be.greaterThanOrEqual(
        getLocalZIndex(layerCollection, [...layerCollection].at(-2)),
      );
    });
  });

  describe('handling changes to zIndex', () => {
    let layerCollection: LayerCollection;
    let layer5: Layer;
    let layer6: Layer;

    beforeEach(() => {
      layer5 = new Layer({
        name: 'layer5',
      });

      layer6 = new Layer({
        name: 'layer6',
        zIndex: 5,
      });

      layerCollection = LayerCollection.from([
        layer1,
        layer2,
        layer3,
        layer4,
        layer5,
        layer6,
      ]);
    });

    afterEach(() => {
      layerCollection.destroy();
      layer5.destroy();
      layer6.destroy();
    });

    it('should move the zIndex to the end of its block if increasing', () => {
      layer5.zIndex = 2;
      expect(layerCollection.indexOf(layer5)).to.equal(3);
    });

    it('should set the layer at the end, if there is no higher zIndex', () => {
      layer5.zIndex = 10;
      expect(layerCollection.indexOf(layer5)).to.equal(
        layerCollection.size - 1,
      );
    });

    it('should move a layer at the end of its block if decreasing', () => {
      layer6.zIndex = 2;
      expect(layerCollection.indexOf(layer6)).to.equal(4);
    });

    it('should move a layer to the beginning if it has the smallest zIndex', () => {
      layer5.zIndex = -1;
      expect(layerCollection.indexOf(layer5)).to.equal(0);
    });

    it('should maintain the position, if the zIndex changes but the position does not', () => {
      const indexOfLayer3 = layerCollection.indexOf(layer3);
      layer3.zIndex = 3;
      expect(layerCollection.indexOf(layer3)).to.equal(indexOfLayer3);
      layer3.zIndex = 1;
      expect(layerCollection.indexOf(layer3)).to.equal(indexOfLayer3);
    });
  });

  describe('overrideLayerCollection', () => {
    let layerCollection: OverrideCollection<Layer, LayerCollection>;
    let originalLayer: Layer;
    let overrideLayer: Layer;

    beforeEach(() => {
      originalLayer = new Layer({
        name: 'layer',
        exclusiveGroups: ['test'],
      });

      overrideLayer = new Layer({
        name: 'layer',
        exclusiveGroups: ['test'],
      });

      layerCollection = makeOverrideCollection<Layer, LayerCollection>(
        new LayerCollection(),
        {
          getDynamicModuleId: () => {
            return 'uuid';
          },
          serializeItem: (l: Layer) => l.toJSON(),
          deserializeItem: (o: LayerOptions) => new Layer(o),
          ctor: Layer,
          determineShadowIndex: getLayerIndex,
        },
      );
      originalLayer[moduleIdSymbol] = 'base';
      layerCollection.add(originalLayer);
    });

    afterEach(() => {
      layerCollection.destroy();
      if (!originalLayer.isDestroyed) originalLayer.destroy();
      overrideLayer.destroy();
    });

    describe('on override', () => {
      it('positions an override by z index without counting the outgoing layer', () => {
        originalLayer.zIndex = 1;
        const higher = new Layer({ name: 'higher', zIndex: 3 });
        layerCollection.add(higher);
        overrideLayer.zIndex = 2;
        layerCollection.override(overrideLayer);
        expect([...layerCollection]).to.have.ordered.members([
          overrideLayer,
          higher,
        ]);
        layerCollection.remove(higher);
        higher.destroy();
      });

      it('should remove originalLayer from the ExclusiveManager', () => {
        layerCollection.override(overrideLayer);
        expect(
          layerCollection.exclusiveManager.layers
            .get('test')!
            .has(originalLayer),
        ).to.be.false;
      });
    });
  });

  describe('locale handling', () => {
    let layerCollection: LayerCollection;

    beforeEach(() => {
      layerCollection = new LayerCollection();
      layerCollection.locale = 'fr';
    });

    afterEach(() => {
      layerCollection.destroy();
    });

    it('should set the collection locale to the layer on add', () => {
      layerCollection.add(layer1);
      expect(layer1.locale).to.be.equal('fr');
    });

    it('should synchronize the layerCollection locale on the layers', () => {
      layerCollection.add(layer1);
      expect(layer1.locale).to.be.equal('fr');
      layerCollection.locale = 'de';
      expect(layer1.locale).to.be.equal('de');
    });
  });

  describe('setup before the first observer', () => {
    let layerCollection: LayerCollection;
    let clusterGroup: VectorClusterGroup;
    let layer: VectorLayer;

    beforeEach(() => {
      layerCollection = new LayerCollection();
      layerCollection.locale = 'de';
      clusterGroup = new VectorClusterGroup({ name: 'cluster' });
      layerCollection.vectorClusterGroups.add(clusterGroup);
      layer = new VectorLayer({
        name: 'observed',
        zIndex: 3,
        exclusiveGroups: ['group'],
        vectorClusterGroup: 'cluster',
      });
    });

    afterEach(() => {
      layerCollection.destroy();
      layer.destroy();
      clusterGroup.destroy();
    });

    it('uses the current module when retrying a failed direct addition', async () => {
      let owner = 'first';
      const layers = makeOverrideCollection<Layer, LayerCollection>(
        layerCollection,
        { getDynamicModuleId: () => owner },
      );
      layer.hiddenObjectIds = ['building'];
      await layer.activate();
      const stop = layers.globalHider.changed.addEventListener(() => {
        stop();
        throw new Error('setup failed');
      });
      expect(() => layers.add(layer)).to.throw('setup failed');
      expect(layer[moduleIdSymbol]).to.be.undefined;
      expect(layers.globalHider.hiddenObjects).to.be.empty;
      owner = 'second';
      layers.add(layer);
      expect(layer[moduleIdSymbol]).to.equal('second');
      expect(layers.serializeModule('first')).to.be.empty;
      expect(layers.serializeModule('second')).to.have.length(1);
    });

    it('preserves explicit ownership when setup fails', () => {
      const layers = makeOverrideCollection<Layer, LayerCollection>(
        layerCollection,
        { getDynamicModuleId: () => 'dynamic' },
      );
      layer[moduleIdSymbol] = 'explicit';
      sandbox.stub(layers.exclusiveManager, 'registerLayer').throws('setup');
      expect(() => layers.add(layer)).to.throw();
      expect(layer[moduleIdSymbol]).to.equal('explicit');
    });

    function observeSetup(): Record<string, unknown> {
      const addLayer = sandbox.spy(clusterGroup, 'addLayer');
      const observed: Record<string, unknown> = {};
      layerCollection.added.addEventListener((l) => {
        observed.globalHider = l.globalHider;
        observed.locale = l.locale;
        observed.localZIndex = getLocalZIndex(layerCollection, l);
        observed.exclusive = layerCollection.exclusiveManager.layers
          .get('group')
          ?.has(l);
        observed.cluster = addLayer.calledWith(l as VectorLayer);
      });
      return observed;
    }

    it('should have set up the layer, when the first added listener is called', () => {
      const observed = observeSetup();
      layerCollection.add(layer);
      expect(observed).to.deep.equal({
        globalHider: layerCollection.globalHider,
        locale: 'de',
        localZIndex: 3,
        exclusive: true,
        cluster: true,
      });
    });

    it('should set up the layer and call later listeners, if the first added listener throws', () => {
      const logError = sandbox.stub(getLogger('VcsEvent'), 'error');
      layerCollection.added.addEventListener(() => {
        throw new Error('first');
      });
      const observed = observeSetup();
      expect(layerCollection.add(layer)).to.equal(0);
      expect(observed.exclusive).to.be.true;
      expect(layer.globalHider).to.equal(layerCollection.globalHider);
      expect(logError).to.have.been.calledOnce;
    });

    it('should have set up the replacement of replaceConfig, when the first added listener is called', () => {
      const overrideCollection = makeOverrideCollection<Layer, LayerCollection>(
        layerCollection,
        {
          getDynamicModuleId: () => 'dynamicModuleId',
          serializeItem: (l: Layer) => l.toJSON(),
          deserializeItem: (o: LayerOptions) => new VectorLayer(o),
          ctor: Layer,
          determineShadowIndex: getLayerIndex,
        },
      );
      layer[moduleIdSymbol] = 'dynamicModuleId';
      overrideCollection.add(layer);
      const observed = observeSetup();
      let owner: string | undefined;
      overrideCollection.added.addEventListener((l) => {
        owner = l[moduleIdSymbol];
      });
      const replacement = overrideCollection.replaceConfig(layer, {
        ...layer.toJSON(),
        type: VectorLayer.className,
      });
      expect(observed).to.deep.equal({
        globalHider: layerCollection.globalHider,
        locale: 'de',
        localZIndex: 3,
        exclusive: true,
        cluster: true,
      });
      expect(owner).to.equal('dynamicModuleId');
      expect(layerCollection.exclusiveManager.layers.get('group')!.has(layer))
        .to.be.false;
      expect(layer.globalHider).to.be.undefined;
      replacement.destroy();
    });

    it('should have set up the replacement of renameItem, when the first added listener is called', () => {
      const overrideCollection = makeOverrideCollection<Layer, LayerCollection>(
        layerCollection,
        {
          getDynamicModuleId: () => 'dynamicModuleId',
          serializeItem: (l: Layer) => ({
            ...l.toJSON(),
            type: VectorLayer.className,
          }),
          deserializeItem: (o: LayerOptions) => new VectorLayer(o),
          ctor: Layer,
          determineShadowIndex: getLayerIndex,
        },
      );
      layer[moduleIdSymbol] = 'dynamicModuleId';
      overrideCollection.add(layer);
      const observed = observeSetup();
      const renamed = overrideCollection.renameItem(layer, 'renamed');
      expect(observed).to.deep.equal({
        globalHider: layerCollection.globalHider,
        locale: 'de',
        localZIndex: 3,
        exclusive: true,
        cluster: true,
      });
      expect(layerCollection.getByKey('renamed')).to.equal(renamed);
      expect(layerCollection.hasKey('observed')).to.be.false;
      renamed.destroy();
    });
  });

  describe('removing a stale layer with the name of a member', () => {
    let layerCollection: LayerCollection;
    let member: Layer;
    let stale: Layer;

    beforeEach(() => {
      layerCollection = new LayerCollection();
      member = new Layer({ name: 'same', exclusiveGroups: ['group'] });
      stale = new Layer({ name: 'same', exclusiveGroups: ['group'] });
      layerCollection.add(member);
    });

    afterEach(() => {
      layerCollection.destroy();
      member.destroy();
      stale.destroy();
    });

    it('should not disconnect the member', async () => {
      expect(layerCollection.remove(stale)).to.be.false;
      const spy = getVcsEventSpy(layerCollection.stateChanged, sandbox);
      await member.activate();
      expect(spy).to.have.been.calledWith(member);
      expect(member.globalHider).to.equal(layerCollection.globalHider);
      expect(layerCollection.exclusiveManager.layers.get('group')!.has(member))
        .to.be.true;
    });
  });

  describe('clearing', () => {
    let layerCollection: LayerCollection;
    let clusterGroup: VectorClusterGroup;
    let layer: VectorLayer;

    beforeEach(() => {
      layerCollection = new LayerCollection();
      clusterGroup = new VectorClusterGroup({ name: 'cluster' });
      layerCollection.vectorClusterGroups.add(clusterGroup);
      layer = new VectorLayer({
        name: 'cleared',
        exclusiveGroups: ['group'],
        vectorClusterGroup: 'cluster',
      });
      layerCollection.add(layer);
    });

    afterEach(() => {
      layerCollection.destroy();
      layer.destroy();
      clusterGroup.destroy();
    });

    it('should tear down each layer as removing it does', async () => {
      const removeLayer = sandbox.spy(clusterGroup, 'removeLayer');
      let globalHiderInListener: GlobalHider | undefined;
      layerCollection.removed.addEventListener((l) => {
        globalHiderInListener = l.globalHider;
      });
      layerCollection.clear();
      expect(globalHiderInListener).to.be.undefined;
      expect(getLocalZIndex(layerCollection, layer)).to.be.undefined;
      expect(removeLayer).to.have.been.calledOnceWith(layer);
      expect(layerCollection.exclusiveManager.layers.get('group')!.has(layer))
        .to.be.false;
      const spy = getVcsEventSpy(layerCollection.stateChanged, sandbox);
      await layer.activate();
      expect(spy).to.not.have.been.called;
    });

    it('should connect a new layer after clear', () => {
      const added = new Layer({ name: 'added' });
      layerCollection.clear();
      layerCollection.add(added);
      expect([...layerCollection]).to.have.ordered.members([added]);
      expect(added.globalHider).to.equal(layerCollection.globalHider);
      added.destroy();
    });
  });
});
