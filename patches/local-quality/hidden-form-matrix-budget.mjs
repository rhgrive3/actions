// Only skip derived world transforms for explicitly hidden Character form roots
// during the gameplay composer's scene traversal. Simulation and direct world
// queries still use native Three.js transforms. Both forms may be visible during
// a transition, and neither is skipped in that case.
const INSTALLED = Symbol.for('inkwave.local-quality.hidden-form-matrix-budget.v1');

export function installHiddenFormMatrixBudget(api, G, THREE) {
  const proto = api?.Character?.prototype, sceneProto = THREE?.Scene?.prototype;
  if (!proto || !sceneProto || Object.hasOwn(proto, INSTALLED) ||
      typeof proto.update !== 'function' || typeof proto.dispose !== 'function') return false;
  Object.defineProperty(proto, INSTALLED, { value: true });
  const records = new WeakMap();
  let activeScene = null;
  const sceneUpdate = sceneProto.updateMatrixWorld;
  // Wrap the existing composer world-matrix deduplication, not other scenes.
  sceneProto.updateMatrixWorld = function (force) {
    const previous = activeScene;
    activeScene = this === G.scene && this._iwComposerPass === true ? this : null;
    try { return sceneUpdate.call(this, force); }
    finally { activeScene = previous; }
  };

  function bind(ch, node) {
    const descriptor = Object.getOwnPropertyDescriptor(node, 'visible');
    const method = Object.getOwnPropertyDescriptor(node, 'updateMatrixWorld');
    const native = node.updateMatrixWorld;
    if (!descriptor?.configurable || !descriptor.writable || typeof native !== 'function' ||
        (method && (!method.configurable || !method.writable)) || !Object.isExtensible(node)) return null;
    let visible = node.visible, debt = false;
    const eligible = scene => !!scene && ch.root.parent === scene &&
      ch.model.parent === ch.root && node.parent === ch.model &&
      (node === ch.kid || node === ch.squidRoot);
    Object.defineProperty(node, 'visible', {
      configurable: true, enumerable: descriptor.enumerable,
      get() { return visible; },
      set(next) {
        const previous = visible;
        visible = next;
        // Another composer pass can reuse scene matrices. Refresh on reveal
        // before it can draw, including SkinnedMesh bindMatrixInverse updates.
        if (previous === false && next !== false && debt &&
            G.scene?._iwComposerPass === true && eligible(G.scene)) {
          node.parent.updateWorldMatrix(true, false);
          native.call(node, true);
          debt = false;
        }
      },
    });
    node.updateMatrixWorld = function (force) {
      if (this !== node) return native.call(this, force);
      if (visible === false && eligible(activeScene) && activeScene === G.scene) {
        debt = true;
        return;
      }
      // A non-composer traversal or a newly visible node must recover normally.
      const result = native.call(node, debt || force);
      debt = false;
      return result;
    };
    return { node, restore() {
      if (method) Object.defineProperty(node, 'updateMatrixWorld', method);
      else delete node.updateMatrixWorld;
      Object.defineProperty(node, 'visible', { ...descriptor, value: visible });
    } };
  }

  function release(ch, record) {
    if (!record) return;
    records.delete(ch);
    for (const row of record.rows) row.restore();
  }
  const update = proto.update, dispose = proto.dispose;
  proto.update = function (dt, state) {
    const record = records.get(this);
    if (!record || record.kid !== this.kid || record.squid !== this.squidRoot) {
      release(this, record);
      if (G.scene && this.root?.parent === G.scene && this.model?.parent === this.root &&
          this.kid?.parent === this.model && this.squidRoot?.parent === this.model) {
        const rows = [];
        for (const node of [this.kid, this.squidRoot]) {
          const row = bind(this, node);
          if (row) rows.push(row);
        }
        records.set(this, { kid: this.kid, squid: this.squidRoot, rows });
      }
    }
    return update.call(this, dt, state);
  };
  proto.dispose = function (...args) {
    release(this, records.get(this));
    return dispose.apply(this, args);
  };
  return true;
}
