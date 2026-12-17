// Octolings use the exact same movement/form state; only the rendered creature changes.
import * as T from 'three';
import { configuredLocalOctopusDirectory } from './octoling-local-model.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const fallbackByTier = new Map();
let localAsset = null;
let localAssetLoad = null;
let retryAt = 0, retryDelay = 1200;
class RetryableOctopusAssetError extends Error {}
export function localOctopusAssetRetryAt() { return retryAt || Infinity; }
// Waiting never starts network work. Only a visible Octoling can call again.
export function requestLocalOctopusAsset() {
  const directory = configuredLocalOctopusDirectory();
  if (!directory || performance.now() < retryAt) return null;
  return localAssetLoad ??= loadLocalOctopusAsset(directory).catch(error => {
    if (error instanceof RetryableOctopusAssetError) {
      if (!retryAt) console.warn('[inkwave] using native octopus until the pack is available', error);
      retryAt = performance.now() + retryDelay;
      retryDelay = Math.min(30000, 2 * retryDelay);
    } else {
      retryAt = Infinity;
      console.warn('[inkwave] using native octopus', error);
    }
    localAssetLoad = null;
    return null;
  });
}
const noBand = new T.BufferGeometry();
noBand.setAttribute('position', new T.Float32BufferAttribute([], 3));
const localURL = (url, base) => {
  const u = new URL(url, base);
  if (u.origin !== base.origin || !['http:', 'https:', 'file:'].includes(u.protocol)) {
    throw new TypeError('Octopus assets must be same-origin local files');
  }
  return u;
};

function buffer(part) {
  const { position, normal, uv } = part ?? {};
  if (!Array.isArray(position) || !position.length || position.length % 9 || position.length > 90000 ||
      !Array.isArray(normal) || normal.length !== position.length || !Array.isArray(uv) ||
      uv.length * 3 !== position.length * 2 || ![position, normal, uv].every(a => a.every(Number.isFinite))) {
    throw new TypeError('Invalid Octopus mesh');
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  geometry.computeBoundingSphere();
  return geometry;
}

/** Load a user-supplied asset set before creating Character instances. No external requests by default. */
export async function loadLocalOctopusAsset(directory) {
  const base = new URL(directory, window.location.href);
  if (!base.pathname.endsWith('/') || base.origin !== window.location.origin) throw new TypeError('Expected local asset directory');
  if (localAsset) return localAsset;
  const modelURL = localURL('swim-octo.json', base);
  const fetchAsset = await fetch(modelURL).catch(error => {
    throw new RetryableOctopusAssetError('Local Octopus mesh request failed', {cause:error});
  });
  if (!fetchAsset.ok) {
    const message = 'Local Octopus mesh could not be read: ' + fetchAsset.status;
    if (fetchAsset.status === 408 || fetchAsset.status === 429 || fetchAsset.status >= 500) {
      throw new RetryableOctopusAssetError(message);
    }
    throw new Error(message);
  }
  // Fetch resolves at headers. A dropped body is recoverable, unlike
  // a fully received document that fails to parse or validate.
  const bodyText = await fetchAsset.text().catch(error => {
    throw new RetryableOctopusAssetError('Local Octopus mesh response interrupted', {cause:error});
  });
  const data = JSON.parse(bodyText);
  const body = buffer(data.body);
  let eyes;
  try { eyes = buffer(data.eyes); } catch (error) { body.dispose(); throw error; }
  const loader = new T.TextureLoader();
  const textures = await Promise.allSettled(['base.png', 'team.png', 'normal.png', 'rough.png', 'eyes.png'].map(n => loader.loadAsync(localURL(n, base).href)));
  const failed = textures.find(result => result.status === 'rejected');
  if (failed) {
    body.dispose(); eyes.dispose();
    for (const result of textures) if (result.status === 'fulfilled') result.value.dispose();
    throw new RetryableOctopusAssetError('Local Octopus texture request failed', {cause:failed.reason});
  }
  const files = textures.map(result => result.value);
  const [map, team, normalMap, roughnessMap, eyeMap] = files;
  map.colorSpace = eyeMap.colorSpace = T.SRGBColorSpace;
  team.colorSpace = normalMap.colorSpace = roughnessMap.colorSpace = T.NoColorSpace;
  localAsset = { body, eyes, dark: noBand, map, team, normalMap, roughnessMap, eyeMap, kind: 'octopus-archive' };
  return localAsset;
}

function ellipsoid(x,y,z, a,b,c, segments) {
  return new T.SphereGeometry(1,segments,Math.max(6,segments>>1)).scale(a,b,c).translate(x,y,z);
}
function mergeAndDispose(items) {
  const geo = mergeGeometries(items);
  for (const g of items) g.dispose();
  return geo;
}
function procedural(tier) {
  if (fallbackByTier.has(tier)) return fallbackByTier.get(tier);
  const seg=tier==='far'?10:tier==='game'?14:20;
  const body=[ellipsoid(0,.175,-.014,.167,.21,.12,seg),ellipsoid(0,.04,.027,.145,.09,.113,seg)];
  for(let i=0;i<8;i++){
    const a=(i+.35)*Math.PI/4,c=Math.cos(a),s=Math.sin(a);
    const curve=new T.CatmullRomCurve3([
      new T.Vector3(.083*c,.022,.065*s),
      new T.Vector3(.119*c,-.075,.093*s),
      new T.Vector3(.159*c,-.126,.127*s),
      new T.Vector3(.187*c,-.133,.149*s)
    ]);
    // Tubes taper to rounded arms: explicit section radii, no fins.
    const tube=new T.TubeGeometry(curve,seg,.027,Math.max(6,seg>>1),false);
    const position=tube.attributes.position,columns=Math.max(6,seg>>1)+1;
    for(let j=0;j<=seg;j++){
      const p=curve.getPointAt(j/seg), taper=.21+.79*(1-j/seg);
      for(let k=0;k<columns;k++){const ix=j*columns+k;position.setXYZ(ix,
        p.x+(position.getX(ix)-p.x)*taper,p.y+(position.getY(ix)-p.y)*taper,p.z+(position.getZ(ix)-p.z)*taper);}
    }
    tube.computeVertexNormals();
    body.push(tube,ellipsoid(.187*c,-.133,.149*s,.006,.006,.006,seg));
  }
  const whites=[], pupils=[];
  for(const sign of [-1,1]){
    whites.push(ellipsoid(sign*.057,.087,.126,.042,.052,.017,seg));
    pupils.push(ellipsoid(sign*.056,.086,.141,.021,.032,.009,seg));
  }
  const result={body:mergeAndDispose(body),eyes:mergeAndDispose(whites),dark:mergeAndDispose(pupils),kind:'octopus-original'};
  fallbackByTier.set(tier,result);
  return result;
}
export function octopusGeometry(tier='hero', asset=localAsset) { return asset ?? procedural(tier); }
export function createOctopusSwimMaterials(teamColor, asset) {
  const body = new T.MeshPhysicalMaterial(asset?.map
    ? {map:asset.map, normalMap:asset.normalMap, roughnessMap:asset.roughnessMap, roughness:1, clearcoat:.20}
    : {roughness:.39, clearcoat:.24});
  if (asset?.map) {
    body.onBeforeCompile=shader=>{
      shader.uniforms.uOctopusTeam={value:teamColor};
      shader.uniforms.uOctopusTeamMask={value:asset.team};
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 uOctopusTeam; uniform sampler2D uOctopusTeamMask;')
        .replace('#include <map_fragment>', '#include <map_fragment>\nfloat octoInk=texture2D(uOctopusTeamMask,vMapUv).r;\ndiffuseColor.rgb=mix(diffuseColor.rgb,uOctopusTeam*(.80+.20*diffuseColor.r),octoInk);');
    };
    body.customProgramCacheKey=()=>'inkwave-local-octopus-v1';
  } else body.color=teamColor;
  const eyes=new T.MeshStandardMaterial(asset?.eyeMap?{map:asset.eyeMap,roughness:.48}:{color:0xf4ede3,roughness:.63});
  const dark=new T.MeshStandardMaterial({color:0x201b23,roughness:.52});
  const ghost=new T.MeshBasicMaterial({transparent:true,opacity:.23,depthWrite:false});ghost.color=teamColor;
  return {body,eyes,dark,ghost};
}
