import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './source-fixture.mjs';

const f = await fixture({
  productionComposition: true, fullRuntime: true, includeCharacter: true, realProjectiles: true,
  vmMathRandom: () => 0.5,
  extraExports: "export {applySplatanaCombat} from './patches/splatoon3/runtime/bot-ai-splatana.mjs'; export {botWeakWeaponCombat} from './patches/splatoon3/runtime/bot-weak-weapon-combat.mjs';",
});

function setup() {
  const a = new f.Actor({team: 0, weapon: 's3-saber-lite', isLocal: false, name: 'combo-test', CharacterClass: f.Character, style: {hair: 0, skin: 2, outfit: 0, eyes: 0}});
  assert.equal(a.weapon.id, 's3-saber-lite');
  assert.equal(a.weapon.catalogRecord.sourceActor, 'WeaponSaberLite');
  f.G.actors = [a];
  f.G.time = 0;
  f.G.projectiles.clear();
  a.form = 'kid';
  a.kidT = 10;
  a.grounded = a.ground.hit = true;
  a.groundTeam = 1;
  a.lastDamage = 20;
  const b = {react: 0, bombCd: 10};
  return {
    a, b, wr: a.weaponRunner,
    ai(dt, overrides = {}) {
      const d = 9.6;
      f.applySplatanaCombat(b, f.G, a, dt, new f.THREE.Vector3(), {
        dist: d, range: 13, dx: 0, dz: d, enemyVisible: true,
        aimed: true, off: 0, inkFrac: a.ink / 100, idealYaw: 0, wantYaw: 0, wantPitch: 0,
        ...overrides,
      });
    },
    tick(dt) {
      const fire = a.intent.fire;
      f.G.time += dt;
      a.weaponRunner.update(dt, {fire, sub: a.intent.sub, firePressed: fire && !a._prevIntent.fire});
      a._prevIntent.fire = fire;
    },
    dispose() { f.G.projectiles.clear(); f.G.actors = []; a.character?.dispose(); },
  };
}

for (const hz of [30,60,120]) {
  const dt = 1 / hz;
  test(`Drive counts both real reserved horizontal swings and leaves combo on time at ${hz}Hz`, () => {
    const s = setup();
    try {
      let replays = 0;
      for (let i = 0; i < hz * 2; ++i) {
        s.ai(dt);
        const state = s.wr.catalogState;
        const serial = state?.saberSwing?.serial ?? 0;
        const reserved = !!state?.saberReserve && !s.wr.charging && !s.a.intent.fire;
        s.tick(dt);
        const swing = state?.saberSwing;
        if (reserved && swing?.serial > serial && swing.key === 'saber-horizontal') replays++;
        if (swing?.serial === 3) break;
      }
      const swing = s.wr.catalogState?.saberSwing;
      assert.equal(replays, 2, 'both horizontal swings are production buffered replays');
      assert.equal(swing?.serial, 3);
      assert.equal(swing.key, 'saber-horizontal');
      s.ai(dt);
      assert.equal(s.b._splatanaAI.comboSlashesLeft, 0, 'two accepted follow-ups exhaust the budget');
      assert.equal(s.b._splatanaAI.comboFollowupT, 0);
      assert.equal(s.b._splatanaAI.plan, 'charge_slash', 'outside horizontal comfort range, return to vertical');
      let fourth;
      for (let i = 0; i < hz; ++i) {
        s.ai(dt);
        s.tick(dt);
        fourth = s.wr.catalogState?.saberSwing;
        if (fourth?.serial === 4) break;
      }
      assert.equal(fourth?.serial, 4);
      assert.equal(fourth.key, 'saber-vertical', 'do not buffer a third horizontal follow-up');
    } finally { s.dispose(); }
  });

  test(`Sub-cancelled full charge does not create a ghost combo at ${hz}Hz`, () => {
    const s = setup();
    try {
      for (let i = 0; i < hz; ++i) {
        s.ai(dt);
        s.tick(dt);
        if (s.wr.charge >= 1) break;
      }
      assert.ok(s.wr.charge >= 1, 'production runner has reached a full charge');
      s.ai(dt);
      assert.equal(s.a.intent.fire, false);
      s.a.intent.sub = true;
      s.tick(dt);
      assert.equal(s.wr.charging, false);
      assert.equal(s.wr.catalogState.saberSwing, undefined, 'cancel emits no swing');
      s.a.intent.sub = false;
      s.ai(dt);
      assert.equal(s.b._splatanaAI.comboFollowupT, 0);
      assert.equal(s.b._splatanaAI.plan, 'charge_slash');
    } finally { s.dispose(); }
  });
}

for (const hz of [30,60,120]) {
  test(`A newly requested Torpedo cannot steal a funded visible Drive vertical at ${hz}Hz`, () => {
    const dt = 1 / hz;
    for (const outcome of ['new request', 'already aiming', 'unconfirmed target']) {
      const s = setup();
      try {
        for (let i = 0; i < hz && s.wr.charge < 1; i++) {
          s.ai(dt);
          s.tick(dt);
        }
        assert.ok(s.wr.charging && s.wr.charge >= 1 && s.wr.catalogState.paid > 0);
        s.wr.aimingSub = outcome === 'already aiming';
        s.a.intent.fire = false;
        s.a.intent.sub = s.b._bombAim = true;
        f.botWeakWeaponCombat(s.b, f.G, s.a, dt, new f.THREE.Vector3(), {
          family: 'splatana', dist: 9.6, range: 13, dx: 0, dy: 0, dz: 9.6,
          enemyVisible: outcome !== 'unconfirmed target', aimed: true, off: 0,
          inkFrac: s.a.ink / 100, idealYaw: 0, wantYaw: 0, wantPitch: 0,
        });
        assert.equal(s.a.intent.sub, outcome !== 'new request', outcome);
        assert.equal(s.b._bombAim, outcome !== 'new request', outcome);
        if (outcome === 'new request') {
          s.tick(dt);
          assert.equal(s.wr.catalogState.saberSwing?.key, 'saber-vertical');
        }
      } finally { s.dispose(); }
    }
  });
}
for (const hz of [30, 60, 120]) {
  test(`Drive holds new slashes at a remembered position, resumes on sight at ${hz}Hz`, () => {
    const dt=1/hz, s=setup();
    try {
      s.b.target={};
      s.b.seeTimer=.8;
      for (let i=0;i<6;i++) {
        s.ai(dt,{dist:6,dz:6,dy:0});
        assert.equal(s.a.intent.fire,false);
        assert.equal(s.a.intent.squid,true);
        s.tick(dt);
      }
      assert.equal(s.wr.catalogState.saberSwing,undefined);
      assert.equal(s.a.ink,100);
      s.b.seeTimer=1.2;
      for (let i=0;i<8;i++) {s.ai(dt,{dist:6,dz:6,dy:0});s.tick(dt);}
      assert.equal(s.wr.catalogState.saberSwing?.key,'saber-horizontal');
    } finally {s.dispose();}
  });
}

for (const hz of [30, 60, 120]) {
  test(`Drive does not swim before an accepted swing or buffered shot at ${hz}Hz`, () => {
    for (const op of ['pending','melee','saberReserve','cooler','none']) {
      const dt=1/hz,s=setup();
      try {
        s.b.target={};
        s.b.seeTimer=.8;
        s.a.intent.squid=true; // previous native distance shortcut
        if (op==='cooler') s.b._coolerPickupPending=true;
        else if (op!=='none') { s.tick(dt); s.wr.catalogState[op]={}; }
        s.ai(dt,{dist:17,dz:17,dy:0,inkFrac:.9});
        assert.equal(s.a.intent.fire,false);
        assert.equal(s.a.intent.squid,op==='none',op);
        if (op!=='cooler' && op!=='none') assert.ok(s.wr.catalogState[op],op);
      } finally {s.dispose();}
    }
  });
}

for (const hz of [30,60,120]) {
  test(`combined Drive cancels only its unseen vertical reservation at ${hz}Hz`,()=>{
    const dt=1/hz;
    for (const scenario of ['lost','lost-replaced-horizontal','reacquired','still visible','ordinary horizontal','not a bot']) {
      const s=setup();
      try {
        s.a.isBot=scenario!=='not a bot';
        s.tick(dt);
        assert.ok(s.wr.catalogState);
        s.wr.cooldown=10/60;
        if (scenario==='lost-replaced-horizontal') s.wr.catalogState.saberReserve={held:false};
        s.b.target={};s.b._perception={visible:true};s.b.seeTimer=1.2;
        const d=scenario==='ordinary horizontal'?8:13;
        const view={dist:d,dz:d,dy:0,enemyVisible:true};
        s.ai(dt,view);
        assert.equal(s.a.intent.fire,true,`initial request ${scenario}`);
        s.tick(dt);
        assert.equal(s.wr.catalogState.saberReserve?.held,true);
        if (scenario!=='still visible') {s.b._perception.visible=false;s.b.seeTimer=.8;}
        let unchangedCooldown;
        for(let n=0;n<hz;n++){
          if(scenario==='reacquired' && n===2){s.b._perception.visible=true;s.b.seeTimer=1.2;}
          unchangedCooldown=s.wr.cooldown;
          s.ai(dt,view);
          assert.equal(s.wr.cooldown,unchangedCooldown,'controller does not change native cooldown');
          s.tick(dt);
          if(s.wr.catalogState.saberSwing)break;
        }
        const swing=s.wr.catalogState?.saberSwing?.key;
        if (scenario==='lost') {
          assert.equal(swing,undefined);
          assert.equal(s.a.ink,100);
        } else if (scenario==='ordinary horizontal'||scenario==='not a bot'||scenario==='lost-replaced-horizontal'){
          assert.equal(swing,'saber-horizontal',scenario);
          assert.ok(Math.abs(s.a.ink-97)<.01);
        } else {
          assert.equal(swing,'saber-vertical',scenario);
        }
      } finally {s.dispose()}
    }
  });
}


for (const hz of [30,60,120]) test(`Drive Torpedo guard protects both paid pending swings at ${hz}Hz`,()=>{
  const dt=1/hz;
  for (const vertical of [false,true]) {
    const s=setup();
    try {
      const d=vertical?9.6:6;
      for(let i=0;i<hz && !s.wr.catalogState?.saberSwing;i++) {s.ai(dt,{dist:d,dz:d});s.tick(dt);}
      assert.equal(s.wr.catalogState.saberSwing?.key,vertical?'saber-vertical':'saber-horizontal');
      assert.ok(s.wr.catalogState.pending,'test an admitted swing before projectile emission');
      s.a.intent.sub=s.b._bombAim=true;
      f.botWeakWeaponCombat(s.b,f.G,s.a,dt,new f.THREE.Vector3(),{family:'splatana',dist:d,range:13,dx:0,dy:0,dz:d,enemyVisible:true,aimed:true,off:0,inkFrac:s.a.ink/100,idealYaw:0,wantYaw:0,wantPitch:0});
      assert.equal(s.a.intent.sub,false);
      assert.equal(s.b._bombAim,false);
      const paidInk=s.a.ink;
      const key=vertical?'saber-vertical':'saber-horizontal';
      assert.ok(!f.G.projectiles.list.some(p=>p.wid==='s3-saber-lite'&&p.catalog?.descriptor?.key===key),'bullet is still pending');
      s.a.intent.fire=false;
      for(let i=0;i<hz && !f.G.projectiles.list.some(p=>p.wid==='s3-saber-lite'&&p.catalog?.descriptor?.key===key);i++) s.tick(dt);
      assert.equal(f.G.projectiles.list.filter(p=>p.wid==='s3-saber-lite'&&p.catalog?.descriptor?.key===key).length,1,'the paid swing actually emits');
      assert.equal(s.a.ink,paidInk,'no duplicate payment');
    } finally {s.dispose();}
  }
});


test('Drive still admits an ordinary new Torpedo when no main is committed',()=>{
  const s=setup();
  try {
    s.a.intent.sub=s.b._bombAim=true;
    f.botWeakWeaponCombat(s.b,f.G,s.a,1/60,new f.THREE.Vector3(),{family:'splatana',dist:9.6,range:13,dx:0,dy:0,dz:9.6,enemyVisible:true,aimed:true,off:0,inkFrac:1,idealYaw:0,wantYaw:0,wantPitch:0});
    assert.equal(s.a.intent.sub,true);
    assert.equal(s.b._bombAim,true);
  } finally {s.dispose();}
});
