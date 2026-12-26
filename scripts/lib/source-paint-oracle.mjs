// Independent flat-floor scoring oracle for the existing sphere/half-ellipse
// contract and the reviewed main-body profiles. This scans every cell and
// samples a pinned byte fixture; it imports no production mask, profile
// generator, paint raster, culling or geometry functions.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';

const referenceBytes=fs.readFileSync(new URL('../fixtures/main-ink-profile-edges-20261017.json', import.meta.url));
assert.equal(createHash('sha256').update(referenceBytes).digest('hex'),'f529e104eb5587cab43a7f35793dcb743030c7d314206c418766e586152bda20','immutable reviewed profile fixture');
const reference=JSON.parse(referenceBytes);
const profileKinds = Object.keys(reference.profiles);
assert.equal(reference.columns,128);
const bytes=new Uint8Array(128*8*4);
profileKinds.forEach((kind,row)=>reference.profiles[kind].forEach(([left,right],column)=>{
  const i=(row*128+column)*4;bytes[i]=left;bytes[i+1]=right;bytes[i+3]=255;
}));
assert.equal(createHash('sha256').update(bytes).digest('hex'),reference.rgbaSha256,'frozen oracle edge bytes');
export const profileBytesHash = reference.rgbaSha256;

// Pin the separately reviewed Charger-only extension without rewriting the
// prior 5-profile archive. This oracle never imports runtime profiles.
const chargerReferenceBytes=fs.readFileSync(new URL('../fixtures/charger-organic-20261018.json', import.meta.url));
assert.equal(createHash('sha256').update(chargerReferenceBytes).digest('hex'),'ebd6827b0d5a40759f78368be25aaadd9dcfd30e188760f302c8636e1df079d0','immutable Charger silhouette fixture');
const chargerReference=JSON.parse(chargerReferenceBytes);
assert.equal(chargerReference.columns,128);
const chargerProfileKinds=Object.keys(chargerReference.profiles);
assert.deepEqual(chargerProfileKinds,['ink-charger-a','ink-charger-b','ink-charger-c']);
const chargerBytes=new Uint8Array(128*3*4);
chargerProfileKinds.forEach((kind,row)=>{
  const points=chargerReference.profiles[kind];
  assert.equal(points.length,128,kind+' profile width');
  points.forEach(([left,right],column)=>{
    assert.ok(Number.isInteger(left)&&left>=0&&left<=255&&Number.isInteger(right)&&right>=0&&right<=255,kind+' RGBA8 endpoints');
    const i=(row*128+column)*4;
    chargerBytes[i]=left;chargerBytes[i+1]=right;chargerBytes[i+3]=255;
  });
});
assert.equal(createHash('sha256').update(chargerBytes).digest('hex'),chargerReference.rgbaSha256,'Charger immutable RGBA8 edges');
// Keep the original five-profile and Charger receipts immutable. The reviewed
// burst masks and later contact calibration live in a separate frozen table;
// the scalar oracle still reads no production generator, texture or raster.
const extensionReferenceBytes=fs.readFileSync(new URL('../fixtures/main-ink-profile-extensions-20261018.json', import.meta.url));
assert.equal(createHash('sha256').update(extensionReferenceBytes).digest('hex'),'a701ea6a3865091eb149b067998ddc35e0dce69fbc4cce0e820df1eb3ff1f399','immutable burst/contact silhouette fixture');
const extensionReference=JSON.parse(extensionReferenceBytes);
assert.equal(extensionReference.columns,128);
const extensionProfileKinds=Object.keys(extensionReference.profiles);
assert.deepEqual(extensionProfileKinds,['ink-contact','ink-blast','ink-blast-rectified']);
const extensionBytes=new Uint8Array(128*extensionProfileKinds.length*4);
extensionProfileKinds.forEach((kind,row)=>{
  const points=extensionReference.profiles[kind];
  assert.equal(points.length,128,kind+' profile width');
  points.forEach(([left,right],column)=>{
    assert.ok(Number.isInteger(left)&&left>=0&&left<=255&&Number.isInteger(right)&&right>=0&&right<=255,kind+' RGBA8 endpoints');
    const i=(row*128+column)*4;
    extensionBytes[i]=left;extensionBytes[i+1]=right;extensionBytes[i+3]=255;
  });
});
assert.equal(createHash('sha256').update(extensionBytes).digest('hex'),extensionReference.rgbaSha256,'burst/contact immutable RGBA8 edges');
// Trimmed Slosher and Brush/Splatana footprints live in a separate frozen table,
// keeping the prior 2026-10-17/18 fixtures byte-for-byte immutable.
const trimmedReferenceBytes=fs.readFileSync(new URL('../fixtures/main-ink-profile-trimmed-20261127.json', import.meta.url));
assert.equal(createHash('sha256').update(trimmedReferenceBytes).digest('hex'),'2c8c85b7c107f615b70df3d5e0fcf01e1df5b4f86112a915cd86b18779ded573','immutable trimmed slosh/brush silhouette fixture');
const trimmedReference=JSON.parse(trimmedReferenceBytes);
assert.equal(trimmedReference.columns,128);
const trimmedProfileKinds=Object.keys(trimmedReference.profiles);
assert.deepEqual(trimmedProfileKinds,['ink-slosh','ink-brush']);
const trimmedBytes=new Uint8Array(128*trimmedProfileKinds.length*4);
trimmedProfileKinds.forEach((kind,row)=>{
  const points=trimmedReference.profiles[kind];
  assert.equal(points.length,128,kind+' profile width');
  points.forEach(([left,right],column)=>{
    assert.ok(Number.isInteger(left)&&left>=0&&left<=255&&Number.isInteger(right)&&right>=0&&right<=255,kind+' RGBA8 endpoints');
    const i=(row*128+column)*4;
    trimmedBytes[i]=left;trimmedBytes[i+1]=right;trimmedBytes[i+3]=255;
  });
});
assert.equal(createHash('sha256').update(trimmedBytes).digest('hex'),trimmedReference.rgbaSha256,'trimmed slosh/brush immutable RGBA8 edges');
// Shooter / Dualies / Splatling spatter masks: eight frozen 128 x 64 grids
// (along x across). The box half-size, volley scale, grazing threshold and
// shape order are pinned here as well, so a runtime drift cannot bless itself.
const spatterReferenceBytes=fs.readFileSync(new URL('../fixtures/ink-spatter-masks-20261226.json', import.meta.url));
assert.equal(createHash('sha256').update(spatterReferenceBytes).digest('hex'),'4444c8720254288a867b9d51aa34345a94ed276143cdcd03b9a6ce3dcd5d1181','immutable spatter mask fixture');
const spatterReference=JSON.parse(spatterReferenceBytes);
assert.deepEqual(spatterReference.kinds,['ink-spray','ink-drip']);
const spatterValues=inflateRawSync(Buffer.from(spatterReference.deflatedValues,'base64'));
assert.equal(spatterValues.length,128*64*8);
assert.equal(createHash('sha256').update(spatterValues).digest('hex'),spatterReference.valuesSha256,'frozen spatter values');
const allProfiles=Object.freeze({...reference.profiles,...chargerReference.profiles,...extensionReference.profiles,...trimmedReference.profiles});
const allProfileKinds=Object.keys(allProfiles);

function selectedSpatter(stamp) {
  if(spatterReference.kinds.includes(stamp.kind))return stamp.kind;
  if(!['source-shot','source-splash'].includes(stamp.kind)||!['ink-spatter','ink-spatter-volley'].includes(stamp.footprint))return null;
  return stamp.kind==='source-shot'&&stamp.stretchAmt>=spatterReference.sprayStretch?'ink-spray':'ink-drip';
}
function selectedProfile(stamp) {
  if(allProfileKinds.includes(stamp.kind))return stamp.kind;
  if(['source-shot','source-splash'].includes(stamp.kind)&&stamp.footprint==='ink-charger'){
    // Same seed-row selection as the network event, with independently pinned
    // reference widths. Leave the Float32 mirror bit computation below intact.
    const seed=Number.isFinite(stamp.seed)?Math.max(0,Math.min(1-Number.EPSILON,stamp.seed)):0;
    return chargerProfileKinds[Math.min(2,Math.floor(seed*3))];
  }
  return ['source-shot','source-splash'].includes(stamp.kind)&&allProfileKinds.includes(stamp.footprint)
    ?stamp.footprint:null;
}
export function isSourcedStamp(stamp) {
  return stamp.kind==='source-shot'||stamp.kind==='source-splash'||selectedSpatter(stamp)!==null||selectedProfile(stamp)!==null;
}
const vector=v=>Array.isArray(v)?v:[v.x,v.y,v.z];

export function compileFlatSourcedStamp(stamp) {
  assert.ok(isSourcedStamp(stamp),'oracle requires a source stamp');
  if(stamp.cosmetic)return()=>false;
  const spatter=selectedSpatter(stamp),volley=spatter&&stamp.footprint==='ink-spatter-volley';
  const center=vector(stamp.center),R=stamp.radius*(volley?spatterReference.volleyScale:1),height=center[1];
  if(height>R||height<-.12)return()=>false;
  const radiusSquared=R*R-height*height;
  if(radiusSquared<=.02*.02)return()=>false;
  const radius=Math.sqrt(radiusSquared),s=stamp.stretch?vector(stamp.stretch):null;
  const length=s?Math.hypot(s[0],s[2]):0,oriented=length>.2;
  const dx=oriented?s[0]/length:1,dz=oriented?s[2]/length:0;
  const stretch=oriented?(stamp.stretchAmt??1)*length:0,profile=selectedProfile(stamp);
  if(spatter) {
    assert.ok(Number.isFinite(stamp.seed),'spatter shape and mirror come from the recorded seed');
    const seed=Math.fround(stamp.seed),word=Math.floor((seed-Math.floor(seed))*65536);
    const grid=(spatterReference.kinds.indexOf(spatter)*4+Math.floor(word/2)%4)*64*128,box=spatterReference.boxHalfSize;
    const at=(i,j)=>spatterValues[grid+j*128+i];
    return(x,z)=>{
      const rx=x-center[0],rz=z-center[2],longitudinal=rx*dx+rz*dz;
      const along=longitudinal/(radius*(1+stretch*(longitudinal>0?1:.25)));
      const across=(-rx*dz+rz*dx)/radius*(word%2?-1:1);
      const u=(along/box+1)*63.5,v=(across/box+1)*31.5;
      if(u<=0||v<=0||u>=127||v>=63)return false;
      const i=Math.floor(u),j=Math.floor(v),s=u-i,t=v-j;
      return at(i,j)*(1-s)*(1-t)+at(i+1,j)*s*(1-t)+at(i,j+1)*(1-s)*t+at(i+1,j+1)*s*t>127.5;
    };
  }
  if(profile) {
    assert.ok(Number.isFinite(stamp.seed),'profile mirror comes from the recorded seed');
    // A Float32 seed supplies one exact low bit; no new random draw is made.
    const seed=Math.fround(stamp.seed),mirror=Math.floor((seed-Math.floor(seed))*65536)%2===1;
    const edges=allProfiles[profile];
    return(x,z)=>{
      const rx=x-center[0],rz=z-center[2],longitudinal=rx*dx+rz*dz;
      const along=longitudinal/(radius*(1+stretch*(longitudinal>0?1:.25)));
      if(along<=-1||along>=1)return false;
      const across=(-rx*dz+rz*dx)/radius*(mirror?-1:1);
      const position=(along+1)*63.5,column=Math.floor(position),fraction=position-column,side=across<0?0:1;
      const width=(edges[column][side]*(1-fraction)+edges[column+1][side]*fraction)/255;
      return Math.abs(across)<width;
    };
  }
  return(x,z)=>{
    const rx=x-center[0],rz=z-center[2];
    if(!oriented)return rx*rx+rz*rz<=radiusSquared;
    const along=rx*dx+rz*dz,across=-rx*dz+rz*dx;
    const depth=1+stretch*(along>0?1:.25);
    return (along/depth)**2+across**2<=radiusSquared;
  };
}

export function rasterFlatSourcedStamp(paint,grid,stamp) {
  const owns=compileFlatSourcedStamp(stamp);
  for(const face of paint.paintFaces) {
    assert.equal(face.origin.y,0,'flat-floor oracle');
    assert.deepEqual(Array.from(face.u.toArray()),[1,0,0]);
    assert.deepEqual(Array.from(face.v.toArray()),[0,0,1]);
    for(let j=0;j<face.nv;j++)for(let i=0;i<face.nu;i++) {
      const index=face.grid+j*face.nu+i;
      if(paint.dead?.[index])continue;
      const x=face.origin.x+(i+.5)*face.cu,z=face.origin.z+(j+.5)*face.cv;
      if(owns(x,z))grid[index]=stamp.team+1;
    }
  }
}
