import { expect } from 'chai';
import ShadowStore from '../../../src/util/shadowStore.js';

type Config = { name: string; value: number };

function config(name: string, value: number): Config {
  return { name, value };
}

describe('ShadowStore', () => {
  let store: ShadowStore<Config>;

  beforeEach(() => {
    store = new ShadowStore<Config>();
  });

  describe('push', () => {
    it('should store a shadow at its key for its module', () => {
      store.push('x', 'a', config('x', 1));
      expect(store.has('x')).to.be.true;
      expect(store.holds('a', 'x')).to.be.true;
      expect(store.holds('b', 'x')).to.be.false;
      expect(store.has('y')).to.be.false;
    });

    it('should throw, if the module already has a shadow at the key', () => {
      store.push('x', 'a', config('x', 1));
      store.push('x', 'b', config('x', 2));
      expect(() => {
        store.push('x', 'a', config('x', 3));
      }).to.throw('already has a shadow');
      expect(
        store.getShadowedItems('a', () => undefined)[0].overriddenBy,
      ).to.eql(['b']);
    });
  });

  describe('take', () => {
    it('should hand over the shadows from the top down', () => {
      const first = config('x', 1);
      const second = config('x', 2);
      store.push('x', 'a', first);
      store.push('x', 'b', second);
      expect(store.take('x')).to.eql({ moduleId: 'b', config: second });
      expect(store.take('x')?.config).to.equal(first);
      expect(store.take('x')).to.be.undefined;
    });

    it('should drop a key without shadows', () => {
      store.push('x', 'a', config('x', 1));
      store.take('x');
      expect(store.has('x')).to.be.false;
      expect(store.holds('a', 'x')).to.be.false;
    });

    it('should leave other keys alone', () => {
      store.push('x', 'a', config('x', 1));
      store.push('y', 'a', config('y', 2));
      store.take('x');
      expect(store.holds('a', 'y')).to.be.true;
    });
  });

  describe('configsOf', () => {
    it('should return copies of the configs of a module by key, in the order the keys were shadowed', () => {
      const y = config('y', 2);
      store.push('y', 'a', y);
      store.push('x', 'b', config('x', 1));
      store.push('x', 'a', config('x', 3));
      const configs = store.configsOf('a');
      expect([...configs.keys()]).to.eql(['y', 'x']);
      expect(configs.get('y')).to.eql(y);
      expect(configs.get('y')).to.not.equal(y);
      configs.get('y')!.value = 5;
      expect(store.configsOf('a').get('y')!.value).to.equal(2);
    });

    it('should return an empty map for a module without shadows', () => {
      store.push('x', 'a', config('x', 1));
      expect(store.configsOf('b').size).to.equal(0);
    });
  });

  describe('getShadowedItems', () => {
    beforeEach(() => {
      store.push('x', 'base', config('x', 1));
      store.push('x', 'a', config('x', 2));
      store.push('x', 'b', config('x', 3));
    });

    it('should list the live owner first, then the shadows above from the top down', () => {
      expect(store.getShadowedItems('base', () => 'live')).to.eql([
        { key: 'x', moduleId: 'base', overriddenBy: ['live', 'b', 'a'] },
      ]);
      expect(store.getShadowedItems('b', () => 'live')).to.eql([
        { key: 'x', moduleId: 'b', overriddenBy: ['live'] },
      ]);
    });

    it('should leave out a missing live owner', () => {
      expect(
        store.getShadowedItems('a', () => undefined)[0].overriddenBy,
      ).to.eql(['b']);
    });

    it('should return nothing for a module without shadows', () => {
      expect(store.getShadowedItems('c', () => 'live')).to.be.empty;
    });
  });

  describe('removeModule', () => {
    it('should drop the shadows of the module at every key, keeping the order of the others', () => {
      store.push('x', 'base', config('x', 1));
      store.push('x', 'a', config('x', 2));
      store.push('x', 'b', config('x', 3));
      store.push('y', 'a', config('y', 4));
      expect(store.removeModule('a')).to.be.true;
      expect(store.holds('a', 'x')).to.be.false;
      expect(store.has('y')).to.be.false;
      expect(store.take('x')?.moduleId).to.equal('b');
      expect(store.take('x')?.moduleId).to.equal('base');
    });

    it('should return false, if the module has no shadows', () => {
      store.push('x', 'a', config('x', 1));
      expect(store.removeModule('b')).to.be.false;
      expect(store.has('x')).to.be.true;
    });
  });

  describe('clear', () => {
    it('should drop every shadow and return whether there was one', () => {
      store.push('x', 'a', config('x', 1));
      expect(store.clear()).to.be.true;
      expect(store.has('x')).to.be.false;
      expect(store.clear()).to.be.false;
    });
  });
});
