import { getLogger } from '@vcsuite/logger';
import type Layer from './layer/layer.js';
import type StyleItem from './style/styleItem.js';
import {
  hasShadow,
  type OverrideCollection,
} from './util/overrideCollection.js';
import FeatureLayer from './layer/featureLayer.js';
import VectorStyleItem from './style/vectorStyleItem.js';

/**
 * Layers reference the styles of the app by name, but hold the style item they resolved the name to once. Only
 * imported by the VcsApp: it imports layer classes, which import modules that use the vcsModuleHelpers.
 */

type HighlightLayer = Layer & { highlightStyle?: VectorStyleItem | null };

/**
 * Sets next on the layers using previous, as style, default style or highlight style. Without next, the layers get what
 * loading their config without the style gives them: the default style of their class and no highlight style. A layer
 * with another default style gets that one as style. The highlight style is also cleared, if next is not a vector style.
 * An error of one layer is logged and does not stop the others.
 */
function rebindStyle(
  layers: Iterable<Layer>,
  previous: StyleItem,
  next?: StyleItem,
): void {
  [...layers].forEach((layer) => {
    try {
      if (layer instanceof FeatureLayer) {
        if (layer.defaultStyle === previous) {
          layer.defaultStyle = next ?? layer.getStyleOrDefaultStyle();
        }
        if (layer.style === previous) {
          layer.setStyle(next ?? layer.defaultStyle);
        }
      }
      const highlightLayer = layer as HighlightLayer;
      if (highlightLayer.highlightStyle === previous) {
        highlightLayer.highlightStyle =
          next instanceof VectorStyleItem ? next : undefined;
      }
    } catch (error) {
      getLogger('StyleReferences').error(
        `Failed to replace the style ${previous.name} on the layer ${layer.name}`,
        error,
      );
    }
  });
}

/**
 * Keeps the layers on the style with the name they resolved: when another item takes the name of a style, the layers
 * using the previous item get it. That is a module overriding the style, the style restored once that module is
 * removed, a style replaced from its config, or a style restored at the old key of a renamed one. If no style takes the
 * name, the layers fall back to their default style. A renamed style is not followed: that would change the references
 * of layers of other modules; the editor decides what they use.
 */
export function rebindStyleByName(
  styles: OverrideCollection<StyleItem>,
  layers: Iterable<Layer>,
): () => void {
  // a removed style with shadows: the layers wait for the restored style, so they are not set to their default in between
  let pending: StyleItem | undefined;
  const listeners = [
    styles.replaced.addEventListener(({ old, new: next }) => {
      rebindStyle(layers, old, next);
    }),
    styles.removed.addEventListener((item) => {
      if (hasShadow(styles, item.name)) {
        pending = item;
      } else {
        rebindStyle(layers, item);
      }
    }),
    styles.added.addEventListener((item) => {
      if (pending && pending.name === item.name) {
        rebindStyle(layers, pending, item);
        pending = undefined;
      }
    }),
    // raised once restoring is done: a style still pending has no shadow that could be restored
    styles.shadowsChanged.addEventListener(() => {
      if (pending) {
        rebindStyle(layers, pending);
        pending = undefined;
      }
    }),
  ];
  return (): void => {
    listeners.forEach((remove) => {
      remove();
    });
  };
}
