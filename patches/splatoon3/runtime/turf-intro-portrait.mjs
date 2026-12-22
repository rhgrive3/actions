// Original INKWAVE portrait choreography. Only the timing landmarks below
// are observations from the 60 Hz nawabari_pc.mp4 (zero-based); silhouettes,
// poses, launch-pad choreography and liquid arcs are local design choices.
// Columns are screen-left -> right. The first cap of ink is not a resolved
// creature in every view. Show our own swim rig during that interval.
const ENTRY_HEIGHT = [.51,.69,.43,.57];
const TURN = [-.22,.30,-.31,.14];
const BANK = [.14,.04,.11,.08];
const LEAN = [.12,.06,.08,.14];
const LAND = [3,0,2,5];
const CAPS = [[64, 60, 50, 44], [253, 260, 270, 278]];
const clamp = x => Math.max(0, Math.min(1, x));
function ease(a, b, x) { const t = clamp((x-a)/(b-a)); return t*t*(3-2*t); }
function beat(a, b, c, x) { return ease(a,b,x)*(1-ease(b,c,x)); }

// Absolute sampling: no particle simulation clock, no calls to gameplay RNG.
// This also makes a repeated paused render and a jump across a cut idempotent.
export function samplePortrait(frame, slot, away, kind, p = {}) {
  const side = away ? 1 : 0, age = frame - CAPS[side][slot];
  const rank = away ? slot : 3 - slot, sign = slot % 2 ? -1 : 1;
  const heavy = kind === 'roller' || kind === 'splatling';
  const forward = kind === 'charger' || kind === 'stringer';
  const sweep = kind === 'slosher' || kind === 'brush' || heavy;
  const contact = 51 + LAND[slot] + (heavy ? 4 : 0);
  const arrival = ease(-41, -3, age);
  const rise = ease(0, 16, age), descent = ease(25, contact, age);
  const fold = beat(contact-10, contact+2, contact+18, age);
  const lift = beat(contact+6, contact+17, contact+36, age);
  const turn = beat(15, 31, contact+9, age);
  const opening = ease(29, 50, age);
  const settle = ease(contact+5, contact+30, age);
  const arc = 1-arrival;
  // Different holds, not the same idle with time offsets: a rolling deck,
  // a two-beat kick, a low planted brace, and a floating shoulder check.
  const sway = slot === 0 ? .049*Math.sin(age*.043)
    : slot === 1 ? .028*Math.cos(age*.076) + .019*Math.cos(age*.152)
    : slot === 2 ? .009*Math.sin(age*.028)
    : .070*Math.sin(age*.054) + .026*Math.cos(age*.033);
  const check = beat(contact+31,contact+42,contact+64,age);
  const brace = slot===2 ? settle : 0;
  const look = slot===3 ? check : 0;
  const pop = slot===1 ? beat(contact+21,contact+30,contact+42,age) : 0;
  p.age = age;
  p.pod = age > -41;
  p.x = (slot-1.5)*1.405 + (slot < 2 ? -1 : 1)*arc*2.2;
  p.y = ENTRY_HEIGHT[slot] + sway
    + (rank%2 ? -3.75 : 3.5)*arc - .105*fold + .035*lift;
  p.z = .98 + (away ? 1 : -1)*(slot-1.5)*.32 - 1.6*arc;
  p.bank = sign*(arc*2.35 + .09*turn + sway*.61 + BANK[slot]);
  p.pitch = sway*.85 - .17*fold - arc*1.4;
  p.yaw = sign*(arc*3.35 + .18) + sway*.9;
  p.ink = age >= 0 && age < contact+16;
  p.squid = age >= 0 && age < 49;
  p.kid = age > 29;
  p.open = opening;
  p.squidHeight = .14 + rise*1.12 - .22*descent + .07*Math.sin(age*.19);
  p.squidScale = (.72+.72*ease(0,7,age))*(1-ease(34,49,age));
  p.squidStretch = .48+.6*ease(0,5,age)+.34*beat(3,10,17,age);
  p.kidLift = (1-ease(29,contact,age))*(1.08-.6*opening) + .055*lift;
  p.turn = sign*(.36*turn+.09*lift) + TURN[slot] + (forward ? .19 : 0)
    + (kind==='roller' ? sign*.51*settle : 0);
  p.compression = .045*fold + .026*(1-settle);
  p.drop = .09*fold + .145*brace + .052*settle*(slot===0);
  p.bow = .43*fold - (sweep ? .35 : .18)*lift + (heavy ? .08 : 0)
    + (slot===0 ? .16-.12*check : slot===1 ? -.14-.11*pop : slot===2 ? .16+.15*brace : -.07+.14*look);
  p.twist = sign*(.42*turn - (sweep ? .55 : .26)*lift + .15) + (forward ? -.20 : 0);
  p.lean = sign*(.21*turn - .16*fold + .12*lift + LEAN[slot]);
  p.chin = .26*fold + .18 + .11*pop;
  p.glance = .27*look - .13*pop;
  // Rotate the chest and both grips as one unit. Heavy two-handed carries
  // wind low before coming onto the shoulder; long barrels sweep sideways.
  p.shoulder = (heavy ? -.27 : forward ? .13 : -.12)*turn
    + (slot === 1 ? -.17 : slot === 2 ? .12 : 0)*settle + .19*fold - .26*lift;
  p.reach = forward ? -.26*lift + .22*turn : sign*.12*lift;
  return p;
}

const owners = new WeakMap();
export function presentIntroRoster(G, match, shot, camera, center) {
  owners.get(G)?.show(match, shot, camera, center);
}

// One instance batch per visible fountain. A string of overlapping beads
// connects the swim form to the pad; the crown separates into flying drops
// as the feet come down. No global FX pool, callbacks or replay events.
function paintInk(fx, p, slot, tmp) {
  fx.visible = p.ink;
  if (!p.ink) return;
  let count = 0;
  function bead(x,y,z,r,h,roll,width=r,turn=0) {
    if (r < .001) return;
    tmp.position.set(x,y,z); tmp.scale.set(width,h,r);
    tmp.rotation.set(0,turn,roll,'YXZ');
    tmp.updateMatrix(); fx.setMatrixAt(count++,tmp.matrix);
  }
  const age = p.age, pull = ease(0,11,age)*(1-ease(35,52,age));
  const height = p.squidHeight*(1-ease(35,54,age));
  for (let i=0; i<8; i++) {
    const t = i/8, r = pull*(.055+.35*(t-.34)**2+.085*ease(.3,.9,t));
    bead(.105*pull*Math.sin(6*t+slot+age*.13),height*t,0,r,height*.18+.035,.28*Math.cos(age*.13+t*6));
  }
  // Spreading skirts and torn rims break the silhouette of the rising jet.
  const cap = (1-ease(0,6,age));
  bead(0,.07,0,.22*cap,.16*cap,0,.28*cap);
  for (let i=0; i<7; i++) {
    const a = i*2.4+slot*1.24+age*.026;
    const spread = beat(0,8+i,32+i,age) + .75*beat(30,39+i,62,age);
    const d = spread*(.19+.046*(i%4));
    const y = height*(.53+i%3*.092)+.10+spread*.13;
    bead(d*Math.cos(a),y,-d*Math.sin(a),.043*spread,
      (.265+(i%3)*.062)*spread,-.88-.44*Math.sin(i+age*.15),.083*spread,a);
  }
  for (let i=0; i<16; i++) {
    const phase = (i*7+slot*3)%16;
    const t = clamp((age - (i%2 ? 32 : 2) - phase*.56)/31);
    const a = i*2.4+slot*1.24, d = (.34 + phase*.033)*Math.sqrt(t);
    const r = (.033+.021*(i%3))*Math.sin(Math.PI*t)**.6;
    bead(Math.cos(a)*d, .05+(i%2 ? .94 : .51)*(1-t)+4*t*(1-t)*(1.12+phase*.044),
      Math.sin(a)*d, r, r*(1.72+Math.abs(.5-t)*2), Math.cos(a)*(t-.47)*2.5);
  }
  fx.count = count;
  fx.instanceMatrix.needsUpdate = true;
}

// The presentation is a reversible layer *below* actor.root. Native carry
// and both grips move together with the chest; do not detach a weapon or
// overwrite input, animation state, form, feet, root or network transforms.
function snapshot(ch, pod) {
  const sq = ch.squid;
  const nodes = [pod,ch.model,ch.kid,ch.squidRoot,sq.pivot,ch.bones.spine,ch.bones.chest,ch.bones.head];
  const bones=ch.bones;
  if (ch.limbs?.legL && ch.limbs.legR && ch._solveLimb && ch._kidXform && ch.ikErr && bones.hips) {
    nodes.push(bones.hips);
    for (const l of [ch.limbs.legL,ch.limbs.legR]) nodes.push(l.up,l.lo,l.end);
  }
  const flash=ch.u?.uFlash?.value;
  return { ch, podEuler:pod.rotation.clone(), flash:flash?.isColor ? flash.clone() : null, pose: {}, nodes: nodes.map(o=>({o, pos:o.position.clone(), rot:o.quaternion.clone(),
    scale:o.scale.clone(), visible:o.visible})), active:false, fx:null };
}
function restore(r) {
  if (!r?.active) return;
  for (const s of r.nodes) {
    s.o.position.copy(s.pos); s.o.quaternion.copy(s.rot); s.o.scale.copy(s.scale); s.o.visible=s.visible;
  }
  // Pod sync writes only yaw. Preserve the exact Euler representation too:
  // π about Y may otherwise come back as [π, 0, π] after quaternion.copy.
  r.nodes[0].o.rotation.copy(r.podEuler);
  if (r.flash) r.ch.u.uFlash.value.copy(r.flash);
  if (r.fx) r.fx.visible=false;
  r.active=false;
}
function remember(r) {
  r.podEuler.copy(r.nodes[0].o.rotation);
  for (const s of r.nodes) {
    s.pos.copy(s.o.position); s.rot.copy(s.o.quaternion); s.scale.copy(s.o.scale); s.visible=s.o.visible;
  }
  if (r.flash) r.flash.copy(r.ch.u.uFlash.value);
  r.active=true;
}

export function bindIntroLifetime(G, match) {
  const owner = owners.get(G);
  if (owner && Array.isArray(match.unsubs)) match.unsubs.push(() => owner.dispose(match));
}

export function installIntroRoster(G, THREE, records, make, teamMat, drop) {
  const tmp = new THREE.Object3D(), offset = new THREE.Vector3(), q = new THREE.Quaternion();
  let geo = null, activeMatch = null, rear = false;
  // Move the pelvis, not the whole model. Reuse native two-bone IK with the
  // existing ankles as targets so the low guard keeps both feet on the deck.
  const pole=new THREE.Vector3();
  function brace(ch, amount) {
    if (!amount || !ch.limbs?.legL || !ch.limbs.legR || !ch._solveLimb || !ch._kidXform || !ch.ikErr || !ch.bones.hips) return;
    ch.bones.hips.position.y-=amount;
    for (let i=0;i<2;i++) {
      const leg=i===0 ? ch.limbs.legL : ch.limbs.legR;
      ch._kidXform(leg.end,offset,q);
      offset.y+=amount;
      pole.set(0,0,1).applyQuaternion(q);
      pole.x+=i===0 ? .21 : -.21;
      const saved=ch.ikErr[2+i];
      ch._solveLimb(leg,offset,pole,q,1,2+i);
      ch.ikErr[2+i]=saved;
    }
  }
  function release(rec) {
    const r = rec.portrait;
    if (!r) return;
    restore(r);
    if (r.fx) { r.fx.removeFromParent(); r.fx.dispose(); }
    rec.portrait = null;
  }
  function clear() {
    for (const [actor,rec] of records) if (rec.owner===activeMatch) {
      if (!activeMatch.actors.includes(actor) || actor.alive===false) drop(actor,rec);
      else release(rec);
    }
    activeMatch=null;
  }
  function show(match, shot, camera, center) {
    if (!shot && activeMatch !== match) return;
    // Keep only the display row on the way through. By the end of the
    // dolly both the real and display pods are behind the camera.
    const spawn = shot?.name === 'spawn';
    const reveal = spawn && camera && center && match.state === 'intro' &&
      shot.progress > 1e-8 && shot.progress < 1 && match.local?.alive &&
      match.local.s3?.squidSpawn?.initial && match.local.s3.squidSpawn.phase === 'aim';
    const eligible = shot && (!spawn || reveal) && (match.mode === 'turf' || match.local?.s3?.squidSpawn?.initial) && !match.opts?.range;
    if (activeMatch && (activeMatch !== match || !eligible || rear !== spawn)) clear();
    if (!eligible) return;
    activeMatch=match;
    rear=spawn;
    // A disconnect, death or replacement need not be accompanied by another
    // Actor.update. Release the old model before any eligibility early-out.
    for (const [actor,rec] of records) {
      if (!match.actors.includes(actor) || actor.alive===false) { drop(actor,rec); continue; }
      if (rec.portrait?.ch !== actor.character) release(rec);
      else restore(rec.portrait);
    }
    // Compact short-handed rosters without changing the slot's entry clock.
    const slots=match.boss ? 8 : 4;
    let occupied=0;
    for (const a of match.actors) if (a?.team===shot.team && a.alive!==false && a.slot>=0 && a.slot<slots)
      occupied |= 1 << a.slot;
    const count = bits => { let n=0; for (;bits;bits&=bits-1) n++; return n; };
    const width = count(occupied);
    const away = shot.name === 'opponent';
    // In the rear shot camera is the horizontal, pad-to-pad view axis.
    const heading = spawn ? Math.atan2(camera.x, camera.z) : Math.atan2(camera.position.x-center.x,camera.position.z-center.z);
    const c = Math.cos(heading), s = Math.sin(heading);
    for (const actor of match.actors) {
      const ch=actor?.character, state=actor?.s3?.squidSpawn;
      if (!ch?.model || !ch.root || !ch.kid || !ch.squidRoot || !ch.squid?.pivot || !ch.bones?.spine || !ch.bones?.chest || !ch.bones?.head ||
          !state?.initial || state.phase !== 'aim' || actor.alive===false ||
          !Number.isInteger(actor.slot) || actor.slot<0 || actor.slot>=slots) continue;
      if (spawn && actor.team !== shot.team) continue;
      const rec=records.get(actor) || make(actor), pod=rec.pod;
      rec.owner=match;
      const r=rec.portrait ||= snapshot(ch,pod);
      remember(r);
      if (spawn) {
        // The local pod shares the view axis. Actors, landing markers and
        // physics retain their authored positions, including on rotated maps.
        const self = match.local, localRank = Math.floor(width / 2);
        const others = occupied & ~(1 << self.slot);
        const rank = count(others & ((1 << actor.slot) - 1));
        const column = actor === self ? 0 : rank - localRank + (rank >= localRank ? 1 : 0);
        const x = 1.16 * column, z = column === -2 ? .18 : column === -1 ? -.47 : column === 1 ? .37 : 0;
        pod.position.set(center.x - c*x + s*z, center.y, center.z + s*x + c*z);
        pod.rotation.set(0,heading,0);
        pod.visible = ch.root.visible && ch.model.visible;
        offset.subVectors(pod.position,ch.root.position);
        ch.model.position.add(offset.applyQuaternion(q.copy(ch.root.quaternion).invert()));
        ch.model.quaternion.premultiply(q.multiply(pod.quaternion));
        if (actor === self) {
          const scale = 1 - ease(.10,.18,shot.progress);
          ch.model.scale.multiplyScalar(Math.max(.001,scale));
          if (!scale) ch.model.visible=false;
        }
        continue;
      }
      const slot=actor.slot%4, row=actor.slot-slot;
      const rowMask=(occupied >> row)&15, rowWidth=count(rowMask);
      const p=samplePortrait(match.stateT*60+1e-8-row,slot,away,actor.weapon?.behaviorKind || ch.weaponKind,r.pose);
      if (rowWidth<4) {
        const rank=count(rowMask & ((1<<slot)-1));
        p.x += (rank-slot+(4-rowWidth)/2)*1.405;
        if (rowWidth===1) p.z=.98;
      }
      // Eight-person Boss squad: the second four share the local poses,
      // offset into a staggered back row in presentation space only.
      if (row) { p.x+=.45; p.y+=.40; p.z-=1.55; }
      pod.visible=actor.team===shot.team && p.pod && ch.root.visible && ch.model.visible;
      ch.model.visible=pod.visible && (p.kid || p.squid);
      if (!pod.visible) continue;
      pod.position.set(center.x+c*p.x+s*p.z,center.y+p.y,center.z-s*p.x+c*p.z);
      tmp.rotation.set(p.pitch,heading+p.yaw,p.bank,'YXZ');
      pod.quaternion.copy(tmp.quaternion);
      if (!ch.model.visible) continue;
      // Root yaw belongs to the simulation, including rotated native stages.
      offset.subVectors(pod.position,ch.root.position);
      q.copy(ch.root.quaternion).invert();
      ch.model.position.copy(offset).applyQuaternion(q);
      // Turn about the *deck normal*, not world Y, so the planted soles
      // and the deck still share a plane even at the peak of the bank.
      ch.model.quaternion.copy(pod.quaternion).premultiply(q);
      ch.model.rotateY(p.turn-p.yaw);
      // The waiting actor is invulnerable, but the six-Hz white gameplay
      // flash obscures the portrait. Return its exact value on rewind.
      if (r.flash) ch.u.uFlash.value.setRGB(0,0,0);
      ch.kid.visible=p.kid;
      ch.squidRoot.visible=p.squid;
      if (p.squid) {
        ch.squidRoot.scale.setScalar(Math.max(.001,p.squidScale));
        ch.squidRoot.position.set(0,p.squidHeight,0);
        ch.squid.pivot.position.set(0,0,0);
        // Host squid meshes face the trailing camera in play. The portrait
        // looks at the actors from the opposite side.
        tmp.rotation.set(.15+.12*Math.sin(p.age*.16),Math.PI,-p.lean,'YXZ');
        ch.squid.pivot.quaternion.copy(tmp.quaternion);
        ch.squid.pivot.scale.set(1,p.squidStretch,1);
      }
      if (p.kid) {
        ch.kid.scale.multiplyScalar(Math.max(.001,p.open));
        ch.kid.scale.y*=1-p.compression;
        ch.kid.position.y+=p.kidLift;
        brace(ch,p.drop);
        const spine=ch.bones.spine, head=ch.bones.head;
        spine.rotateX(p.bow); spine.rotateY(p.twist); spine.rotateZ(p.lean);
        ch.bones.chest.rotateX(p.shoulder); ch.bones.chest.rotateY(p.reach);
        head.rotateX(p.chin-p.bow*.55-p.shoulder*.74);
        head.rotateY(p.glance-p.twist*.61-p.turn*.26-p.reach*.65);
      }
      if (p.ink) {
        if (!r.fx) {
          geo ||= new THREE.SphereGeometry(1,8,6);
          r.fx=new THREE.InstancedMesh(geo,teamMat(actor.team),32);
          r.fx.name='iwIntroInk'; r.fx.frustumCulled=false;
          pod.add(r.fx);
        }
        paintInk(r.fx,p,actor.slot,tmp);
      }
    }
  }
  function dispose(match) {
    if (activeMatch===match) clear();
    for (const [actor,rec] of records) if (rec.owner===match) drop(actor,rec);
  }
  owners.set(G,{show,dispose});
  return {release, rewind: actor => { if (activeMatch) restore(records.get(actor)?.portrait); }};
}

