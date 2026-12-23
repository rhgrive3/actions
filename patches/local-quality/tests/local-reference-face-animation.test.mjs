import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const root = process.env.INKWAVE_BUILT_SITE
  ? pathToFileURL(resolve(process.env.INKWAVE_BUILT_SITE) + '/')
  : new URL('../../../inkwave-public/', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const runtime = new URL(html.match(/<base href="([^"]+)">/)?.[1] ?? './', root);
const imports = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
const resolved = Object.fromEntries(Object.entries(imports).map(([key, url]) => [key, new URL(url, runtime).href]));
register('data:text/javascript,' + encodeURIComponent(`
  const map = ${JSON.stringify(resolved)};
  export async function resolve(spec, context, next) {
    if (Object.hasOwn(map, spec)) return {url:map[spec], shortCircuit:true};
    for (const [key, url] of Object.entries(map)) if (key.endsWith('/') && spec.startsWith(key)) {
      return {url:url+spec.slice(key.length), shortCircuit:true};
    }
    return next(spec, context);
  }
`));

const THREE = await import(resolved.three);
const {G} = await import(new URL('src/core/ctx.js', runtime));
const char = await import(new URL('src/game/character.js', runtime));
const {Character} = char;
const {BONE_INDEX} = await import(new URL('src/game/character-geo.js', runtime));
const {mountInkWaveModel} = await import(new URL('local-hair/mount.mjs', runtime));
if (process.env.INKWAVE_BUILT_SITE) {
  // The production-composed Character expects the movement layer installed by boot.
  const profile = JSON.parse(readFileSync(new URL('patches/splatoon3/profile.json', runtime), 'utf8'));
  const {installWalkMotion} = await import(new URL('patches/splatoon3/runtime/walk.mjs', runtime));
  installWalkMotion({...char, THREE, G}, profile);
}

const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
const mouthName = (state, inner = false) => `Mouth${state}_Model__M_${inner ? 'TeamColor' : 'Face'}`;
const bodyName = 'Body_Model__M_Face';
const toothName = 'Tooth_Model__M_TeamColor';
const faceLayer = 'INKWAVE face and mouth exterior (batched)';
const clip = n => THREE.MathUtils.clamp(n ?? 0, 0, 1);
const stateOf = (op, sm) => op > .32 ? '02' : sm > .4 ? '01' : '00';

// Dense original arithmetic, independent of sparse indices and active mesh state.
function densePose(row, rest, op, sm) {
  const pivot = [0, 1.215, .175];
  const b = Float32Array.from(row.positions, (x, i) => {
    const j = i % 3;
    return pivot[j] + .954 * (x - pivot[j]) + (j === 1 ? .0103 : 0) - rest.getComponent(j);
  });
  const cos = Math.cos(.86 * op), sin = Math.sin(.86 * op), w = row.jaw;
  const cy = 1.166 - rest.y, cz = .116 - rest.z;
  for (let i = 0; i < b.length / 3; i++) {
    const j = 3 * i, jaw = w[2 * i], corner = w[2 * i + 1], y = b[j + 1] - cy, z = b[j + 2] - cz;
    b[j] += Math.sign(b[j]) * .007 * corner * sm;
    b[j + 1] += jaw * (y * (cos - 1) - z * sin) + .012 * corner * sm;
    b[j + 2] += jaw * (y * sin + z * (cos - 1));
  }
  return b;
}

test('reference face keeps render bytes while materializing only the active mouth, including relod and live Character posing', async () => {
  const priorSettings = G.settings, priorFetch = globalThis.fetch, priorTexture = THREE.TextureLoader.prototype.loadAsync;
  const chars = [];
  const reads = new Map();
  try {
    G.settings = {quality:'medium', shadows:false};
    globalThis.fetch = async input => {
      const url = new URL(input?.url ?? input);
      if (!url.href.startsWith(runtime.href)) return new Response(null, {status:404});
      reads.set(url.href, (reads.get(url.href) ?? 0) + 1);
      try { return new Response(readFileSync(url)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; return new Response(null, {status:404}); }
    };
    THREE.TextureLoader.prototype.loadAsync = async function(url) {
      const texture = new THREE.Texture();
      texture.name = String(url);
      return texture;
    };
    for (const [pack, species] of [['ink','inkling'],['oct','octoling']]) {
      const assetRoot = new URL(`local-hair/${pack}/`, runtime);
      const rows = new Map(JSON.parse(readFileSync(new URL('face.json', assetRoot), 'utf8')).map(m => [m.name,m]));
      for (const batch of [false,true]) {
        const actor = new Character({team:0, style:{species, hair:0, hat:0}, isLocal:true});
        chars.push(actor);
        const options = {THREE, BONE_INDEX, batch, style:species, octoling:pack==='oct', slotOverride:'000', packedHair:true, assetRoot};
        const model = await mountInkWaveModel(actor, options);
        const part = name => model.group.getObjectByName(name);
        const compare = (mesh, namedRows, op, sm) => {
          assert.ok(mesh.visible, mesh.name);
          assert.equal(mesh.geometry.index, null, mesh.name);
          const {position, normal, uv} = mesh.geometry.attributes;
          let off = 0;
          for (const name of namedRows) {
            const row = rows.get(name), expected = densePose(row, actor.rest.head, op, sm);
            assert.ok(bytes(position.array.subarray(off, off+expected.length)).equals(bytes(expected)), `${species}/${batch}/${name} position`);
            assert.ok(bytes(normal.array.subarray(off, off+expected.length)).equals(bytes(Float32Array.from(row.normal))), `${name} normals`);
            const i = off / 3 * 2;
            assert.ok(bytes(uv.array.subarray(i, i+row.uv.length)).equals(bytes(Float32Array.from(row.uv))), `${name} UV`);
            off += expected.length;
          }
          if (mesh.name === faceLayer) assert.equal(mesh.geometry.drawRange.count, off / 3);
        };
        function checkNear() {
          const op=clip(actor.face.open), sm=clip(actor.face.smile), state=stateOf(op, sm);
          assert.equal(model.readState().mouth,state);
          assert.deepEqual(model.group.children.filter(m=>m.visible&&m.name.startsWith('Mouth')).map(m=>m.name),
            batch ? [mouthName(state,true)] : [mouthName(state),mouthName(state,true)]);
          compare(part(mouthName(state,true)),[mouthName(state,true)],op,sm);
          compare(part(toothName),[toothName],op,sm);
          if (batch) compare(part(faceLayer),[mouthName(state),bodyName],op,sm);
          else {
            compare(part(mouthName(state)),[mouthName(state)],op,sm);
            compare(part(bodyName),[bodyName],op,sm);
          }
        }
        for (const state of ['03','04']) {
          assert.equal(part(mouthName(state)),undefined);
          assert.equal(part(mouthName(state,true)),undefined);
        }
        actor.setLod('game');
        for (const [open,smile,blinkL,blinkR] of [
          [.32,.4,0,0],[.2,.7,.9,0],[.9,.3,0,.9],[.99,.3,.9,.9],
          [NaN,.2,.5,.5],[.15,.1,.2,.2],[.6,.95,0,0],[0,.9,0,0],[0,0,0,0],
        ]) {
          const active=stateOf(clip(open),clip(smile)), inactive=part(mouthName(active==='02'?'01':'02',true));
          const untouched=inactive.geometry.attributes.position.version;
          Object.assign(actor.face,{open,smile,blinkL,blinkR});
          model.update();
          checkNear();
          assert.equal(inactive.geometry.attributes.position.version,untouched,'inactive mouth did not upload position');
          const lid=blinkL>.78&&blinkR>.78?3:blinkL>.78?5:blinkR>.78?4:Math.max(blinkL,blinkR)>.45?2:Math.max(blinkL,blinkR)>.12?1:0;
          assert.equal(model.readState().lid,lid);
        }
        Object.assign(actor.face,{open:.95,smile:.7,blinkL:1,blinkR:1});
        model.update();
        actor.setLod('far');
        assert.equal(model.readState().mouth,'00');
        assert.equal(model.readState().lid,0);
        assert.equal(part(toothName).visible,false);
        actor.setLod('game');
        checkNear();
        actor.setWeapon('shooter');
        for (const dt of [1/30,1/60,1/120]) {
          actor.trigger('shoot');
          actor.update(dt,{firing:true,form:'kid'});
          checkNear();
        }
        model.unmount();
        actor.dispose();
        chars.pop();
      }
      assert.equal(reads.get(new URL('face.json',assetRoot).href),2,'last mount released this pack; remount did not retain stale vertex state');
    }
  } finally {
    for (const actor of chars) actor.dispose();
    THREE.TextureLoader.prototype.loadAsync = priorTexture;
    globalThis.fetch = priorFetch;
    G.settings = priorSettings;
  }
});

test('game pack attaches the current expression, coalesces requests, and does not attach a disposed actor', async () => {
  const priorSettings = G.settings, priorFetch = globalThis.fetch, priorTexture = THREE.TextureLoader.prototype.loadAsync;
  const {installGameModelPack} = await import(new URL('local-hair/game-models.mjs', runtime));
  let unblock, requested, reads = 0;
  const waiting = new Promise(r => { requested = r; });
  const held = new Promise(r => { unblock = r; });
  const actors = [];
  try {
    G.settings = {quality:'medium', shadows:false};
    globalThis.fetch = async input => {
      const url = new URL(input?.url ?? input);
      if (!url.href.startsWith(runtime.href)) return new Response(null, {status:404});
      if (url.pathname.endsWith('/oct/face.json')) {
        ++reads;
        requested();
        await held;
      }
      try { return new Response(readFileSync(url)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; return new Response(null, {status:404}); }
    };
    THREE.TextureLoader.prototype.loadAsync = async () => new THREE.Texture();
    installGameModelPack();
    const style = {species:'octoling', hair:0, hat:0, referenceHairSpecies:'octoling', referenceHair:'000'};
    const make = () => new Character({team:0,style,isLocal:true});
    const a = make(), abandoned = make();
    actors.push(a,abandoned);
    await waiting;
    // Game loading has not yet resolved; update the face and retire a concurrent mount.
    Object.assign(a.face,{open:.95,smile:.55,blinkL:.95});
    abandoned.dispose();
    actors.pop();
    unblock();
    const [model,retired] = await Promise.all([a._localOctolingHeadReady, abandoned._localOctolingHeadReady]);
    assert.equal(retired,null);
    assert.equal(reads,1);
    assert.equal(model.head,a.bones.head);
    assert.equal(model.readState().mouth,'02');
    assert.equal(model.readState().lid,5);
    const active=model.group.getObjectByName(mouthName('02',true));
    const pack=new URL('local-hair/oct/face.json',runtime);
    const row=JSON.parse(readFileSync(pack,'utf8')).find(m=>m.name===active.name);
    assert.ok(active.visible&&bytes(active.geometry.attributes.position.array).equals(bytes(densePose(row,a.rest.head,.95,.55))));
  } finally {
    unblock();
    for (const actor of actors) actor.dispose();
    THREE.TextureLoader.prototype.loadAsync = priorTexture;
    globalThis.fetch = priorFetch;
    G.settings = priorSettings;
  }
});
