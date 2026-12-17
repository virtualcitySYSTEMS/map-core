import { expect } from 'chai';
import KeptConfigStore from '../../../src/util/keptConfigs.js';

describe('KeptConfigStore', () => {
  type Config = { name: string };
  let store: KeptConfigStore<Config>;

  beforeEach(() => {
    store = new KeptConfigStore<Config>(({ name }) => name);
  });

  afterEach(() => {
    store.destroy();
  });

  describe('merging kept configs into serialized configs', () => {
    const a = { name: 'a' };
    const c = { name: 'c' };

    it('returns a new array without kept configs', () => {
      const configs = [a, c];
      const merged = store.mergeInto('module', configs);
      expect(merged).to.eql([a, c]);
      expect(merged).to.not.equal(configs);
    });

    it('inserts an unresolved config at its position and leaves the passed array unchanged', () => {
      store.append('module', {
        config: { name: 'b' },
        index: 1,
        reason: 'unresolved',
      });
      const configs = [a, c];
      expect(store.mergeInto('module', configs)).to.eql([a, { name: 'b' }, c]);
      expect(configs).to.eql([a, c]);
    });

    it('places a duplicate after its owner and leaves the passed array unchanged', () => {
      store.append('module', {
        config: { name: 'c' },
        index: 0,
        reason: 'duplicate',
      });
      const configs = [a, c];
      expect(store.mergeInto('module', configs)).to.eql([a, c, { name: 'c' }]);
      expect(configs).to.eql([a, c]);
    });
  });

  it('finds the key NaN, but not for another value', () => {
    const numbers = new KeptConfigStore<{ id: number }>(({ id }) => id);
    numbers.append('module', {
      config: { id: NaN },
      index: 0,
      reason: 'unresolved',
    });
    expect(numbers.hasKey('module', NaN)).to.be.true;
    expect(numbers.hasKey('module', 'NaN')).to.be.false;
    expect(numbers.hasKey('module', 0)).to.be.false;
    numbers.destroy();
  });
});
