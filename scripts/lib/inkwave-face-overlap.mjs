// Offline, world-space display triangles. Count unordered pairs, never adjacency.
// A candidate alone is not proof that the two layers can both win a depth test.
const GAP = 0.002, PLANE = 1e-5;
function gap(p, n, a, b) {
  const x = n[a], y = n[a+1], z = n[a+2], d = n[a+3];
  let max = 0;
  for (let k = b; k < b+9; k += 3) max = Math.max(max, Math.abs(p[k]*x+p[k+1]*y+p[k+2]*z-d));
  return max;
}
function equalTriangle(p, a, b) {
  for (let k = a; k < a+9; k += 3) {
    let matched = false;
    for (let l = b; l < b+9; l += 3) {
      if (p[k] === p[l] && p[k+1] === p[l+1] && p[k+2] === p[l+2]) { matched = true; break; }
    }
    if (!matched) return false;
  }
  return true;
}
// Clip in the dominant projection, then recover world area. Translate before
// summing products so distant scenery sharing one edge does not look like a hit.
function clipArea(p, a, b, axis, normal, src, dst, center) {
  const x = (axis+1)%3, y = (axis+2)%3;
  const sign = Math.sign(normal);
  for (let k = 0; k < 3; k++) {
    src[k*2] = p[a+3*k+x];
    src[k*2+1] = p[a+3*k+y];
  }
  let count = 6;
  for (let k = 0; k < 3; k++) {
    const start = b+3*k, end = b+3*((k+1)%3);
    const ax = p[start+x], ay = p[start+y], dx = p[end+x]-ax, dy = p[end+y]-ay;
    let w = 0, u = src[count-2], v = src[count-1], last = sign*(dx*(v-ay)-dy*(u-ax));
    for (let l = 0; l < count; l += 2) {
      const px = src[l], py = src[l+1], d = sign*(dx*(py-ay)-dy*(px-ax));
      if ((last < 0) !== (d < 0)) {
        const t = last/(last-d);
        dst[w++] = u+(px-u)*t;
        dst[w++] = v+(py-v)*t;
      }
      if (d >= 0) { dst[w++] = px; dst[w++] = py; }
      u = px; v = py; last = d;
    }
    if (w < 6) return 0;
    count = w;
    const tmp = src; src = dst; dst = tmp;
  }
  let area = 0;
  for (let i = 4; i < count; i += 2)
    area += (src[i-2]-src[0])*(src[i+1]-src[1]) - (src[i-1]-src[1])*(src[i]-src[0]);
  if(center){
    center[x]=center[y]=0;
    for(let i=0;i<count;i+=2){center[x]+=src[i];center[y]+=src[i+1];}
    center[x]/=count/2;center[y]/=count/2;
  }
  return Math.abs(area/(2*normal));
}
// Signed separation over the shared interior, not at a corner outside
// the other triangle. The sign picks a stable winner for crossing slivers.
export function interiorOrder(l,i,r,j,p,q) {
  const v=new Float64Array(18);
  for(const [g,t,base] of [[l,i,0],[r,j,9]])for(let k=0;k<3;k++){
    const a=g.i[t*3+k]*8;
    for(let c=0;c<3;c++)v[base+3*k+c]=g.v[a+c];
  }
  let axis=Math.abs(q[0])>Math.abs(q[1])?0:1;
  if(Math.abs(q[2])>Math.abs(q[axis]))axis=2;
  const c=[0,0,0];
  if(!clipArea(v,0,9,axis,q[axis],new Float64Array(20),new Float64Array(20),c))return 0;
  const at=n=>((n[3]-c[0])*n[0]+(n[4]-c[1])*n[1]+(n[5]-c[2])*n[2])/n[axis];
  return Math.sign((at(q)-at(p))*p[axis]);
}

export function scanOverlap(p, visit = () => {}) {
  const triangles = p.length/9;
  if (!Number.isInteger(triangles)) throw Error('Expected 9 coordinates per triangle');
  const result = { triangles, degenerate: 0, exact: 0, coplanar: 0, near: 0 };
  const n = new Float64Array(4*triangles), box = new Float64Array(6*triangles);
  const ids = new Uint32Array(triangles), src = new Float64Array(20), dst = new Float64Array(20);
  let count = 0;
  for (let i = 0; i < triangles; i++) {
    const a = i*9;
    const u = p[a+3]-p[a], v = p[a+4]-p[a+1], w = p[a+5]-p[a+2];
    const r = p[a+6]-p[a], s = p[a+7]-p[a+1], t = p[a+8]-p[a+2];
    const x = v*t-w*s, y = w*r-u*t, z = u*s-v*r, len = Math.hypot(x,y,z);
    if (!Number.isFinite(len)) throw Error('Invalid triangle '+i);
    if (len <= 1e-12) { result.degenerate++; continue; }
    n[4*i] = x/len; n[4*i+1] = y/len; n[4*i+2] = z/len;
    n[4*i+3] = (x*p[a]+y*p[a+1]+z*p[a+2])/len;
    for (let k = 0; k < 3; k++) {
      box[6*i+k] = Math.min(p[a+k],p[a+3+k],p[a+6+k]);
      box[6*i+k+3] = Math.max(p[a+k],p[a+3+k],p[a+6+k]);
    }
    ids[count++] = i;
  }
  function test(i, j) {
    const a = 4*i, b = 4*j;
    const dot = n[a]*n[b]+n[a+1]*n[b+1]+n[a+2]*n[b+2];
    if (Math.abs(dot) < 0.9999) return;
    const d = Math.max(gap(p,n,a,j*9),gap(p,n,b,i*9));
    if (d > GAP) return;
    let axis = Math.abs(n[b]) > Math.abs(n[b+1]) ? 0 : 1;
    if (Math.abs(n[b+2]) > Math.abs(n[b+axis])) axis = 2;
    const area = clipArea(p,9*i,9*j,axis,n[b+axis],src,dst);
    if (area <= 1e-10) return;
    const kind = d > PLANE ? 'near' : equalTriangle(p,9*i,9*j) ? 'exact' : 'coplanar';
    result[kind]++;
    visit(i, j, kind, area, dot < 0, d);
  }
  // Split by centroids. Query full bounds, including triangles across a split.
  function tree(lo, hi, depth) {
    let x = Infinity, y = Infinity, z = Infinity, X = -Infinity, Y = -Infinity, Z = -Infinity;
    for (let i = lo; i < hi; i++) {
      const b = ids[i]*6;
      x = Math.min(x,box[b]); y = Math.min(y,box[b+1]); z = Math.min(z,box[b+2]);
      X = Math.max(X,box[b+3]); Y = Math.max(Y,box[b+4]); Z = Math.max(Z,box[b+5]);
    }
    const node = {lo,hi,x,y,z,X,Y,Z,left:null,right:null};
    if (hi-lo > 12) {
      const axis = X-x >= Y-y && X-x >= Z-z ? 0 : Y-y >= Z-z ? 1 : 2;
      const cut = axis === 0 ? x+X : axis === 1 ? y+Y : z+Z;
      let mid = lo;
      for (let i = lo; i < hi; i++) {
        const id = ids[i], b = id*6+axis;
        if (box[b]+box[b+3] < cut) { ids[i] = ids[mid]; ids[mid++] = id; }
      }
      if (mid === lo || mid === hi || depth > 32) mid = (lo+hi)>>>1;
      node.left = tree(lo,mid,depth+1); node.right = tree(mid,hi,depth+1);
    }
    return node;
  }
  function search(node,i,x,y,z,X,Y,Z) {
    if (node.X<x || node.Y<y || node.Z<z || node.x>X || node.y>Y || node.z>Z) return;
    if (node.left) {
      search(node.left,i,x,y,z,X,Y,Z); search(node.right,i,x,y,z,X,Y,Z);
    } else for (let k = node.lo; k < node.hi; k++) {
      const j = ids[k], b = 6*j;
      if (j>i && box[b]<=X && box[b+1]<=Y && box[b+2]<=Z && box[b+3]>=x && box[b+4]>=y && box[b+5]>=z) test(i,j);
    }
  }
  const root = tree(0,count,0);
  for (let k = 0; k < count; k++) {
    const i = ids[k], b = i*6;
    search(root,i,box[b]-GAP,box[b+1]-GAP,box[b+2]-GAP,box[b+3]+GAP,box[b+4]+GAP,box[b+5]+GAP);
  }
  return result;
}
