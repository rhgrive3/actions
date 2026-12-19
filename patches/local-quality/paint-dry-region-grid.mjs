// Bounded, renderer-independent bookkeeping. Never changes gameplay paint.
const MAX_AXIS=64,MAX_RECTS=256,COARSE_RECTS=48;
// Fine mode (2026-12-19): the same 32 px tiles, up to 1024 rectangles before
// merging into 64 px blocks (128/256 px only for the finer measurement grids
// of options.axis), one bit per live tile and a per-row
// earliest expiry. Measured on mincemeat after 60 s of an 8-player match: 1.3 %
// of the atlas was wet, but the grid had to merge its >48 fragments into 64/128
// px blocks and dried the whole atlas in 913 of 986 passes (95 % of baseline
// pixels). Drying a dry pixel is a no-op (reverse-subtract on a zero channel),
// so a tighter conservative cover gives the same atlas bytes with less fill.
// Replaying the recorded mark/expire/rebuild sequence, this mode also costs
// less CPU than the original grid (16 px tiles dried less but cost more CPU).
const FINE_AXIS=64,FINE_RECTS=1024,FINE_BLOCKS=Object.freeze([2,4,8]),COARSE_BLOCKS=Object.freeze([2,4]);
/** Pure conservative wet-region bookkeeper; one bounded grid per atlas. */
export class PaintDryRegions {
  constructor(size, top = 1, options = {}) {
    if (!Number.isInteger(size) || size < 1 || !Number.isFinite(top)) throw new RangeError('Invalid paint atlas');
    const fine = options?.fine === true;
    this.fine = fine;
    this.maxRects = fine ? FINE_RECTS : MAX_RECTS;
    this.coarseRects = fine ? FINE_RECTS : COARSE_RECTS;
    this.blocks = fine ? FINE_BLOCKS : COARSE_BLOCKS;
    this.size = size;
    // options.axis: other fine tile sizes, for measurement only.
    this.axis = Math.min(fine ? (options.axis ?? FINE_AXIS) : MAX_AXIS, size);
    this.tile = size / this.axis;
    this.top = Math.max(-1, Math.min(1, top));
    this.expiry = new Float64Array(this.axis * this.axis);
    this.rects = new Int16Array(this.axis * this.axis * 4);
    this.previous = new Int16Array((this.axis + 1) * (this.axis + 1)).fill(-1);
    this.previousKeys = new Uint16Array(this.maxRects);
    this._rebuildSerial = 0; this._coveredFor = -1; this._covered = 0;
    this.previousCount = 0;
    this.credit = 0;
    this.dirty = true;
    this.full = false;
    this.count = 0;
    this.live = 0;
    this.nextExpiry = Infinity;
    // Fine mode keeps one bit per live tile, so expiry and rebuilds visit live
    // tiles and 32-tile words instead of all axis*axis tiles: the finer cover
    // costs no more main-thread time than the 32 px grid it replaces.
    this.words = Math.ceil(this.axis / 32);
    this.mask = fine ? new Uint32Array(this.axis * this.words) : null;
    this.maskLive = 0;
    // Fine mode: a lower bound of each row's earliest expiry, so expire()
    // visits only rows with a tile due (same expiry credit as a full scan).
    this.rowMin = fine ? new Float64Array(this.axis).fill(Infinity) : null;
  }
  reset() {
    this.expiry.fill(0); this.credit = 0; this.dirty = true;
    this.live = 0; this.full = false; this.count = 0; this.nextExpiry = Infinity;
    if (this.mask) { this.mask.fill(0); this.maskLive = 0; this.rowMin.fill(Infinity); }
    this._rebuildSerial = (this._rebuildSerial || 0) + 1;
  }
  // Direct writes to expiry/live (tests, a non-finite fill) leave the bit set
  // stale; the live count tells, and the bits are then rebuilt from expiry.
  _syncMask() {
    const mask = this.mask;
    if (!mask || this.maskLive === this.live) return;
    mask.fill(0);
    const n = this.axis, W = this.words, exp = this.expiry;
    let live = 0;
    for (let y = 0; y < n; y++) {
      let min = Infinity;
      for (let x = 0; x < n; x++) { const e = exp[y * n + x]; if (e) { mask[y * W + (x >>> 5)] |= 1 << (x & 31); live++; if (e < min) min = e; } }
      this.rowMin[y] = min;
    }
    this.live = this.maskLive = live;
  }
  expire() {
    // Marks can refresh a tile before its old deadline. A stale earlier
    // deadline only causes an extra scan; it can never expire ink too early.
    if (!this.live || this.credit < this.nextExpiry) return;
    let removed = false, next = Infinity;
    if (this.mask) {
      this._syncMask();
      const mask = this.mask, W = this.words, n = this.axis, exp = this.expiry, credit = this.credit, rowMin = this.rowMin;
      for (let y = 0; y < n; y++) {
        if (rowMin[y] > credit) { if (rowMin[y] < next) next = rowMin[y]; continue; }
        let min = Infinity;
        for (let w = y * W, end = w + W, base = y * n; w < end; w++, base += 32) {
          let bits = mask[w];
          while (bits) {
            const low = bits & -bits; bits ^= low;
            const k = base + 31 - Math.clz32(low), expiry = exp[k];
            if (expiry <= credit) { exp[k] = 0; mask[w] &= ~low; this.live--; this.maskLive--; removed = true; }
            else if (expiry < min) min = expiry;
          }
        }
        rowMin[y] = min;
        if (min < next) next = min;
      }
      this.nextExpiry = next;
      if (removed) this.dirty = true;
      return;
    }
    for (let i=0; i<this.expiry.length; i++) {
      const expiry = this.expiry[i];
      if (expiry && expiry <= this.credit) {
        this.expiry[i] = 0; this.live--; removed = true;
      } else if (expiry && expiry < next) next = expiry;
    }
    this.nextExpiry = next;
    if (removed) this.dirty = true;
  }
  markPositions(positions, quads, nextCredit) {
    const n=this.axis, nMax=n-1, N=this.size, tile=this.tile, expiry=nextCredit+256, exp=this.expiry, mask=this.mask, W=this.words;
    if (quads > 0 && expiry < this.nextExpiry) this.nextExpiry = expiry;
    let added=0;
    for(let i=0;i<quads;i++) {
      const at=i*8;
      const ax=positions[at], bx=positions[at+2], ay=positions[at+1], by=positions[at+5];
      if (!Number.isFinite(ax)||!Number.isFinite(bx)||!Number.isFinite(ay)||!Number.isFinite(by)) {
        exp.fill(expiry);this.live=n*n;this.dirty=true;if(mask)this.maskLive=-1;return;
      }
      // A two-texel guard covers clipping/raster subpixel precision. We use
      // submitted Float32 clip coordinates, not rounded gameplay extents.
      const minX=ax<=bx?ax:bx, maxX=ax>=bx?ax:bx;
      const minY=ay<=by?ay:by, maxY=ay>=by?ay:by;
      let x0=Math.floor(((minX+1)*.5*N-2)/tile); if(x0<0)x0=0; else if(x0>nMax)x0=nMax;
      let x1=Math.floor(((maxX+1)*.5*N+2)/tile); if(x1<0)x1=0; else if(x1>nMax)x1=nMax;
      let y0=Math.floor(((minY+1)*.5*N-2)/tile); if(y0<0)y0=0; else if(y0>nMax)y0=nMax;
      let y1=Math.floor(((maxY+1)*.5*N+2)/tile); if(y1<0)y1=0; else if(y1>nMax)y1=nMax;
      if(mask)added+=this._markFine(x0,x1,y0,y1,expiry);
      else for(let y=y0;y<=y1;y++) {
        const row=y*n;
        for(let x=x0;x<=x1;x++) {
          const k=row+x;
          if(!exp[k]){this.live++;this.dirty=true;}
          exp[k]=expiry;
        }
      }
    }
    if(added){this.live+=added;this.maskLive+=added;this.dirty=true;}
  }
  // Fine-mode mark of tiles [x0..x1]x[y0..y1]; returns the newly live count.
  _markFine(x0,x1,y0,y1,expiry) {
    const n=this.axis, exp=this.expiry, mask=this.mask, W=this.words, rowMin=this.rowMin;
    let added=0;
    for(let y=y0;y<=y1;y++) {
      const row=y*n, bitRow=y*W;
      let rowAdded=0;
      for(let x=x0;x<=x1;x++) {
        const k=row+x;
        if(!exp[k]){mask[bitRow+(x>>>5)]|=1<<(x&31);rowAdded++;}
        exp[k]=expiry;
      }
      if(rowAdded){added+=rowAdded;if(expiry<rowMin[y])rowMin[y]=expiry;}
    }
    return added;
  }
  // Rectangles come from the canonical profile shader support bounds. They
  // already include antialias and raster guards; retain another two texels.
  markPixelRects(rectangles, count, nextCredit) {
    const n=this.axis, nMax=n-1, tile=this.tile, expiry=nextCredit+256, exp=this.expiry, mask=this.mask, W=this.words;
    if (count > 0 && expiry < this.nextExpiry) this.nextExpiry = expiry;
    let added=0;
    for(let i=0;i<count;i++) {
      const k=i*4,x=rectangles[k],y=rectangles[k+1],w=rectangles[k+2],h=rectangles[k+3];
      if(w<=0||h<=0)continue;
      let x0=Math.floor((x-2)/tile); if(x0<0)x0=0; else if(x0>nMax)x0=nMax;
      let x1=Math.floor((x+w+2)/tile); if(x1<0)x1=0; else if(x1>nMax)x1=nMax;
      let y0=Math.floor((y-2)/tile); if(y0<0)y0=0; else if(y0>nMax)y0=nMax;
      let y1=Math.floor((y+h+2)/tile); if(y1<0)y1=0; else if(y1>nMax)y1=nMax;
      if(mask)added+=this._markFine(x0,x1,y0,y1,expiry);
      else for(let row=y0;row<=y1;row++){
        const r=row*n;
        for(let col=x0;col<=x1;col++) {
          const at=r+col;
          if(!exp[at]){this.live++;this.dirty=true;}
          exp[at]=expiry;
        }
      }
    }
    if(added){this.live+=added;this.maskLive+=added;this.dirty=true;}
  }
  _rebuildCoarse(block, n, rows) {
    for(let i=0;i<this.previousCount;i++)this.previous[this.previousKeys[i]]=-1;
    this.previousCount=0;
    this.count=0;
    const exp=this.expiry;
    for(let by=0;by<rows;by+=block) {
      const y1=Math.min(rows,by+block);
      for(let bx=0;bx<n;) {
        let wet=false;
        const cx1=Math.min(n,bx+block);
        for(let y=by;y<y1&&!wet;y++){
          const row=y*n;
          for(let x=bx;x<cx1;x++)if(exp[row+x]){wet=true;break;}
        }
        if(!wet){bx+=block;continue;}
        const x0=bx;
        bx+=block;
        while(bx<n){
          const nx1=Math.min(n,bx+block);
          let nextWet=false;
          for(let y=by;y<y1&&!nextWet;y++){
            const row=y*n;
            for(let x=bx;x<nx1;x++)if(exp[row+x]){nextWet=true;break;}
          }
          if(!nextWet)break;
          bx+=block;
        }
        const x1=Math.min(n,bx),key=x0*(n+1)+x1,prev=this.previous[key];
        if(prev>=0&&this.rects[prev*4+3]===by){this.rects[prev*4+3]=y1;continue;}
        if(this.count>=this.maxRects)return false;
        const at=this.count++*4;
        if(prev<0)this.previousKeys[this.previousCount++]=key;
        this.previous[key]=at/4;
        this.rects[at]=x0;this.rects[at+1]=by;this.rects[at+2]=x1;this.rects[at+3]=y1;
      }
    }
    return true;
  }
  // Fine-mode row runs from the live-tile bits (same rectangles, in the same
  // order, as the tile-by-tile scan). false: more than coarseRects runs.
  _rebuildFineRuns(n, rows) {
    const mask=this.mask, W=this.words, rects=this.rects, previous=this.previous, keys=this.previousKeys, limit=this.coarseRects, n1=n+1;
    let count=0, pc=0;
    for(let y=0;y<rows;y++) {
      const base=y*W;
      for(let x=0;;) {
        let w=x>>>5;
        if(w>=W)break;
        let bits=mask[base+w]&(-1<<(x&31));
        while(!bits&&++w<W)bits=mask[base+w];
        if(!bits)break;
        const x0=(w<<5)+31-Math.clz32(bits&-bits);
        if(x0>=n)break;
        let clear=~mask[base+w]&(-1<<(x0&31));
        while(!clear&&++w<W)clear=~mask[base+w];
        let x1=clear?(w<<5)+31-Math.clz32(clear&-clear):n;
        if(x1>n)x1=n;
        x=x1;
        const key=x0*n1+x1, prev=previous[key];
        if(prev>=0&&rects[prev*4+3]===y){rects[prev*4+3]=y+1;continue;}
        if(count>=limit){this.count=count;this.previousCount=pc;return false;}
        const at=count*4;
        if(prev<0)keys[pc++]=key;
        previous[key]=count++;
        rects[at]=x0;rects[at+1]=y;rects[at+2]=x1;rects[at+3]=y+1;
      }
    }
    this.count=count;this.previousCount=pc;
    return true;
  }
  /** Atlas pixels covered by the current rectangles (cached per rebuild). */
  coveredPixels() {
    if(this._coveredFor===this._rebuildSerial)return this._covered;
    let covered=0;
    if(this.full)covered=this.size*this.size*(this.top+1)*.5;
    else{
      const r=this.rects,t=this.tile,limit=(this.top+1)*.5*this.size;
      for(let i=0;i<this.count;i++){const k=i*4;covered+=(r[k+2]-r[k])*t*Math.max(0,Math.min(limit,r[k+3]*t)-r[k+1]*t);}
    }
    this._coveredFor=this._rebuildSerial;this._covered=covered;
    return covered;
  }
  _mergeOrFull(n, rows, totalArea) {
    let merged=false;
    for(let b=0;b<this.blocks.length&&!merged;b++)merged=this._rebuildCoarse(this.blocks[b],n,rows);
    if(merged){
      const covered=this._coarseCoveredTiles();
      if(covered>=totalArea*.60||(this.count>32&&covered>=totalArea*.55)){
        this.full=true;this.count=0;
      }
      return true;
    }
    this.full=true;this.count=0;return true;
  }
  _coarseCoveredTiles() {
    let covered=0;
    const r=this.rects;
    for(let i=0;i<this.count;i++){
      const a=i*4;
      covered+=(r[a+2]-r[a])*(r[a+3]-r[a+1]);
    }
    return covered;
  }
  rebuild() {
    if(!this.dirty)return false;
    this._rebuildSerial=(this._rebuildSerial||0)+1;
    this.dirty=false;this.count=0;this.full=false;
    // Only keys written by the preceding sparse rebuild need resetting.
    // Clear them even when this rebuild chooses the dense/full fallback.
    for(let i=0;i<this.previousCount;i++)this.previous[this.previousKeys[i]]=-1;
    this.previousCount=0;
    this._syncMask();
    const n=this.axis, rows=Math.min(n,Math.ceil((this.top+1)*.5*n)), totalArea=n*rows, mask=this.mask;
    // Dense ink (>= 65% coverage) uses the unchanged original single quad.
    if(this.live>=totalArea*.65){this.full=true;return true;}
    if(mask)return this._rebuildFineRuns(n,rows)||this._mergeOrFull(n,rows,totalArea);
    for(let y=0;y<rows;y++) {
      for(let x=0;x<n;) {
        if(!this.expiry[y*n+x]){x++;continue;}
        const x0=x;while(x<n&&this.expiry[y*n+x])x++;
        const x1=x,key=x0*(n+1)+x1, prev=this.previous[key];
        if(prev>=0&&this.rects[prev*4+3]===y){this.rects[prev*4+3]=y+1;continue;}
        if(this.count>=this.coarseRects)return this._mergeOrFull(n,rows,totalArea);
        const at=this.count++*4;
        if(prev<0)this.previousKeys[this.previousCount++]=key;
        this.previous[key]=at/4;
        this.rects[at]=x0;this.rects[at+1]=y;this.rects[at+2]=x1;this.rects[at+3]=y+1;
      }
    }
    return true;
  }
}
