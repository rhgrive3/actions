// Shooter / Dualies / Splatling ink. Retail-photo-guided shapes, NOT recovered
// Nintendo stencil textures; see reference/ink-spatter-shapes-2026-12-26.md.
//   ink-spray: a grazing impact. Round near side, bent strands torn off ahead.
//   ink-drip:  a steep impact, a feet drop or a drop in flight. Uneven fingers.
// Four shapes each. The recorded seed picks the shape and its mirror, so the
// wire carries only the kind. Every shape covers 94-104 % of the ink-shot
// outline it replaces, so sustained fire keeps its coverage; only thin strands
// and loose dots pass WidthHalf / DepthScale, up to INK_MASK_REACH.
export const SPATTER_FOOTPRINT = 'ink-spatter';
// Splatling volleys pile many small stamps on each other, so the uneven outline
// gains more turf there than for the other two. The slightly smaller stamp
// brings the volley back to the coverage of the ink-shot outline.
export const SPATTER_VOLLEY_FOOTPRINT = 'ink-spatter-volley';
export const SPATTER_VOLLEY_SCALE = .97;
export const INK_SPRAY_KIND = 20, INK_DRIP_KIND = 21;
export const INK_MASK_REACH = 1.22;
export const INK_MASK_ALONG = 128, INK_MASK_ACROSS = 64, INK_MASK_SHAPES = 8;
// Depth extension from which an impact counts as grazing.
export const INK_SPRAY_STRETCH = .6;
export function spatterInkKind(sourceKind, stretchAmt) {
  return sourceKind === 'source-shot' && stretchAmt >= INK_SPRAY_STRETCH ? 'ink-spray' : 'ink-drip';
}

// 256 x 128 one-bit shapes (along x across), run lengths starting with an empty
// run, base-32 varints. Written by tools/inkwave-ink-spatter/generate_masks.py.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
const RUNS = [
  'dw31z35x35w37v38u38t3As3Br3Do3Hl3Jj3Ji3Lg3Me3Oc3Qc3Rb3Rb3R-216Ry245Rw273Tm2H1Ul2n1k2o1j2q1i2q1h2r1h2s1g2t1f2u1e2x1_115x1-134y1z134z1y125z1y125-1w125W2'
  + 'u134X2t143Y2s152a2r1h2r1i2q1i2q1i2q1i2q1i2q1i2q1i2p1j2p1j2o1l2n1l2n1l2n1m2m1m2m1m2m1m2l1n2j1p2i1q2i1r2i112n2m1p2j1q2i1r2g1t2f1t2c1w2b1x2b1w2c1w2c1w2c1'
  + 'w2c1w2c1w2c1w2c1w2d1v2d1v2d1v2d1v2d1v2d1v2d1v2d1v2d1v2e1u2e1u2e1t2g1s2g1s2g1s2g1s2g1s2g1s2b122t2a1y2a1y2Z1-2Y1-2Y1-2a1y2b1w2d1v2d1u2e1u2e1u2e1u2e1u2e1'
  + 'u2e1v2e1u2e1v2e1v2d1w2c1x2b1z2a1x2b1w2c1v2d1u2e1s2g1p2j1n2l1m2n1l2n1k2o1j2q1h2A2f1H4s194e1G6r185f1F6r176e1F8q167e1F8q167e1F8q149d1G9p139e1G9p12Ad1HA-1'
  + 'd1GBz1b1JCJ4b1Y1LDH7Z1Y1MDG9X1Z1MEF9X1Z1MEEAW1Z1MFEAVZ1NFDBUa1MGDBUZ1NGCCTa1MGCDTa1LHCDTa1LHBESa1LHBFSa1LHBFSa1KIBFRb1JICFRb1IJCFRb1IJCFRb1HJDFRa1IJEE'
  + 'Ra1IJEEQb1IJEEQb1JIEEQb1JIEEPc1JIEDQc1JIEDPd1JIEDPd1JIEENe1JIEFMe1IKDFMe1IKEFKf1JJEFKf1JJFEKf1KJEEKf1KJFDKf1LIFDKf1LIGCLe1MIFDKe1MIGDJe1MIHCJe1MJGDIe1'
  + 'MJGDIe1MJHDHe1LKHDHe1KLICId1HOIDHd1ERIDHe1AU54ACHe18W1469CId17X1298DHd16k17DHe13m17DHe11o17DIw26EIw26EIw26FIv25HHw23IHl3Il3Hl3Hl3Ik3Il3Hl3Ik3Hm3Go3553',
  'Yw22z34x36w37v38m3439k3Ij3Kg3Lg3Me3Od3Pc3Qc3Ra3VX3W1_2Z1z2a1y2c1v2g1s2h1q2k1m2n1k2r1g2t1d2w1a2z1_1X2-1Z2y1a2x1c2w1c2v1d2v1e2u1f2t1g2s1h2r1i2p1k2o1k2o1'
  + 'k2o1l2n1l2n1m2m1m2m1m2l1n2l1n2l1n2l1n2k1p2j1p2i1q2h1s2g1s2g1s2f1u2e1v2d1w2b1x2a1y2a1y2Z1z2Y1-2Y1-2X1-2X1_2X1W3W1W3W1W3W1W3W1W3W1W3X1_2X1W3W1W3X1_2X1W3'
  + 'X1_2Y1_2X1_2Y1-2Y1_2X1_2Y1-2Y1-2Y1-2Y1-2Y1z2a1x2b1x2b1w2b1x2b1x2b1w2c1w2c1w2b1y2a1y2Z1-2X1W3VY3TZ3Ta3Rb3Rb3Rc3Qc3Qc3Qc3Qc3Qc3Qc3Pd3Pd3Oe3Od3Pd3Pc3Ra3S'
  + 'a3TZ3TZ3VW3Y1z2a1w2d1t2g1r2i1q2j1o2l1n2m1l2n1j2q1g2s1e2i139c2l138c2l148a2m157a2m167Z2n157Z2n157Y2p156Y2p157W2r156_1s157z1t157y1u148y1u139y1v129y1v129x'
  + '1w11Ax1w11Aa13KP2h1Z13KO3g1b11KQ2U2Aw1Q2T3AQ7PP4S49NAOQ4S58MCNP5R77LELP6R86KFLP6R86JGKQ6R95JGKQ5SA4JGKP6SA3JHKP6SW1IJP6SVJJP5TVJ71BP5SVK72AP5SVK72AF28'
  + '4TUL829E474TUL838D573TVK858C581UUL858B6d1UL94997c1D4EM85987c1B7CN85987b1B9BN77878b1AAAO77878b1AAAO77878b19B9P77878b19B9Q67869c18AAQ67869c18A9R66969d16'
  + 'B9R66959v18S57869v16U57869w14V5785Aw13X13885Ay11X13885Af376Af3769g3778g3688g3688g3598g3598n25K4A8n25J5A7n27I4B7n27I4B7n27I3C7n27I2D7n27Y16n27Y15o26a13'
  + 'p26w35x35x34y34x34y34y33z33z32-31',
  'qz24B252d369Bc377Cb396Da3A4FY3VX3W1_2Y1-2Z1y2b1x2b1x2b1x2b1x2c1w2c1w2c1v2e1t2l1m2n1k2p1j2p1Z253s1X2_1W2X2z1Z2x1b2w1d2u1f2t1g2s1h2q1j2p1k2o1l2n1m2m1n2k'
  + '1q2i1q2i1r2h1r2g1s2g1s2g1r2g1s2g1s2g1s2g1s2g1s2g1s2g1r2h1r2h1r2h1r2h1r2i1q2i1q2i1q2j1q2i1q2i1q2j1q2i1r2h1s2g1t2e1v2d1v2c1x2a1y2a1y2Z1z2Y1-2Y1-2X1_2X1W'
  + '3W1W3W1_2X1_2X1_2X1_2X1_2X1-2Y1-2Y1-2Y1-2Y1_2X1_2X1_2X1_2X1_2X1W3W1W3W1W3W1W3W1W3W1W3W1_2X1_2X1_2X1-2X1_2W1W3VY3TZ3TZ3TZ3Ta3Rb3Rb3Qc3Qc3Qc3Qd3Pd3Pd3Qc'
  + '3Qc3Qd3Pd3Pd3Pd3Qc3Qb3Sa3TZ3VX3W1_2X1_2X1_2X1_2X1_2Y1_2X1_2Y1_2X1_2Y1-2Y1z2Z1z2a1x2b1v2d1t2f1q2i1q2i1L5v1k1J9s1k1JAp1m1HCl1q1GCl1r1GCl1r1FCl1r1GBm1r1G'
  + '9k1v1F9k1w1F7l1x1E8k1y1E8j1z1D9j1z1D9j1z1D9i1-1D9i1-1E8i1-1E8i1-1E8D8M_1F7BBL_1F89CKX2E89CKX2E97DJY2F87DJY2F87DIZ2F87DIZ2F87DIZ2G77DIa2F95EHa2FB2FHa2F'
  + 'SHa2FTGa2FTGa2FTGa2FUFb2EUFb2EVFa2EW1Ea2EW1Ea2EX1Da2EX1EZ2EY1DZ2EZ1CZ2EZ1DY2Eb1BY2Ec1AY2De1AX2Df19X2Dg18X2Di16X2Dj15X2Cn12X2Cr3Br3Br3At39t38w36x34z32',
  'zX4224t3Gl3Jj3Ke3Ob3SY3TX3V_2X1y2a1w2c1v2e1t2g1r2j1n2v1c2x1a2z1Y2_1W2W2_1X2-1Y2y1a2v1d2v1d2u1f2t1j2p1k2o1k2n1l2n1l2n1l2m1m2m1m2l1o2k1o2k1o2k1o2k1o2k1p'
  + '2j1p2j1q2i1r2h1t2e1v2d1x2b1y2a1y2a1z2Z1-2Y1-2Y1z2a1y2a1y2a1x2b1x2b1x2c1w2c1w2c1x2b1x2b1x2b1y2a1y2Z1z2Z1z2Y1-2UX3VX3VW3W1W3W1_2X1_2Y1-2Y1-2Y1-2Y1_2X1_2'
  + 'X1_2X1-2X1_2X1_2X1_2W1W3VX3VX3VX3UY3UY3UZ3TZ3UY3UZ3TZ3TZ3UZ3TZ3UY3W1X3W1W3W1W3W1W3VW3VX3UY3TY3UZ3Sb3Rc3Qc3Qc3Qc3Qc3Qc3Ra3SW3W1-2Y1y2a1x2b1w2c1w2c1v2f1'
  + 's2i1q2j1p2l1o2l1n2n1n2m1o2k1q2i1s2g1v2d1w2d1g25Ad1f26Af1d27Af1b28Ag1a299g1a299g1Z2B8g1Z2B8h1X2D7i1W2D8j1-1D8l1y1E7m1x1E7m1x1F6n1I3b1G5n1H5a1G5o1F7a1G4'
  + 'o1F8Z1H2q1E8Z1H2q1E9Z1c2EAY1c2EAZ1b2EBY1b2EDX1a2EFVa2FFUa2FGUZ2FHTZ2FISZ2FISZ2EJSY2FKSX2ELSX2ELSX2ELSX2ELK17X2ELK26W2FKL34X2EL948e2EL957e2EL885e2EM7A2'
  + 'f2EM7q2FM7q2FM7q2FM7q2GK8q2FL8q2FM7q2FM7q2FN6q2FN5r2EP4r2EQ2s2Eo3Ep3Dp3Dq3Cr3Br3Bw12w1Aw13v1Ax13u1Ax13v19w15v18w16u18x15v18w15v18w15w17x14w17x14x16x14'
  + 'x16x35y33',
  'jT5v38u38t3As3Ar3Cq3CJ2_2CJ3z2EI3z2EH4z2FG4y2GG5x2GG5x2GF6x2HE6w2IE6w2ID7N4_1JC7N5-1JB8N5-1KA8M7y1LA8M7y1M98M7y1M89M7y1N79M7y1N79N5y1P5AO3z1Q4AP1z1S1D'
  + 's2g1r2h1r2h1q2i1q2j1p2j1o2k1o2l1n2l1n2m1l2n1l2n1l2o1j2p1j2q1i2r1h2s1g2u1e2v1e2v1d2v1c2w1c2x1b2x1b2x1b2x1b2y1a2y1Z2z1Z2z1Z2z1Z2-1Y2-1X2W2W2W2W2X2_1g2s1'
  + 'h2r1i2p1k2o1k2o1k2o1k2o1k2o1k2o1k2o1j2p1j2o1k2l1m2l1n2k1o2j1o2k1o2j1p2k1o2k1o2l1n2l1n2n1l2o1k2o1k2p1j2p1j2p1j2p1j2p1j2p1j2o1k2o1k2n1l2m1m2l1n2k1o2j1p2'
  + 'i1q2h1s2g1s2f1u2d1v2d1w2c1w2c1x2c1x2b1x2h1r2i1r2i1q2i1q2i1p2j1p2k1n2l1n2l1l2n1i2p1i2q1i2q1h2q1i2q1i2q1i2q1i2q1i2q1i2p1k2o1l2n1l2n1m2l1n2l1n2l1n2l1n2k1'
  + 'n2l1m2m1l2n1k2n1l2n1k2o1k2o1k2o1k2o1k2o1k2o1k2o1k2p1j2r1g2t1f2t1f2v1d2w1c2x1b2x1b2x1b2y1Z2z1Z2z1Y2-1Y2-1Y2z1Z2z1Z2z1a2y1a2x1c2w1c2w1c2w1c2v1d2v1e2u1e2'
  + 'u1e2t1f2t1g2s1g2r1x13Dr1E3f1A7r1C6d1C6q1BAb1D6p1ACZ1F5p19DZ1G4p18EY1H4o19FX1I3o18GX1J2o17HX1d27HX1d26IW1e25KVX3VX3UY3UX3VX3VX3VX3VX3VW3W1R2Z2W1Q4Y284J'
  + 'Q6X278448Q6X25I8Q6X25J7Q6X24L6Q6Y22M6Q6x24R6y23S4-21T3kL3y35x35w36w36w36w36w36w36w36x35x34y34',
  'zi11J2f33G5e34E6d36D7c36D8k13q18B8j14q18B9i14q199Ai14q199Bh14p1B8Bh14p1C7Ch13p1C7Ci11q1D6CX3E4EW3F3F_2F3F_2G1H-2Y1-2Z1z2Z1z2Z1-2Z1z2Z1z2a1y2a1y2a1C2k2'
  + 'b1A4k2a196j2q1i2q1i2r1h2r1h2s1h2t1f2u1e2v1C2v1w1A4u1w186v1w167v1d2v1d2v1e2u1d2v1d2v1d2w1c2w1c2w1c2x1b2x1b2x1b2x1b2x1a2z1Z2z1Z2z1Z2z1Z2z1Y2-1Y2-1Y2-1Y2'
  + '-1Y2-1X2_1X2_1X2_1X2_1X2_1X2-1Y2-1Y2-1Y2-1Y2-1Y2-1Z2z1Z2y1a2y1a2y1a2y1a2y1a2y1Z2y1a2y1a2x1c2w1c2v1d2v1e2t1f2s1g2s1g2r1i2q1i2q1j2o1k2o1k2o1l2n1l2n1m2m1'
  + 'm2l1o2k1o2k1o2k1o2k1o2k1o2k1o2k1n2l1n2m1l2n1l2n1l2o1k2o1k2o1k2o1k2o1k2p1j2p1j2o1k2o1l2n1l2n1l2n1l2m1m2m1m2l1n2l1n2k1o2k1n2k1o2k1o2j1p2h1r2h1r2f1t2e1u2'
  + 'd1w2b1x2b1x2b1x2b1x2b1x2b1x2b1x2c1w2d1v2f1t2h1r2j1p2l1n2l1m2n1l2m1l2n1l2m1l2n1k2n1l2m1l2n1l2m1l2n1l2m1m2m1m2m1l2m1m2m1j2p1h2q1h2r1h2r1g2r1h2r1h2r1g2s1'
  + 'G1u1t1E4s1v189r1w16Cq1x13Eq1i2q1j2p1j2p1j2p1k2o1l2n1m2m1o2k1o2k1o2k1o2k1p2j1p2k1p2j1q2i1q2i1s2V47v2Q68y2L87-2IA6_2GB6X3EC5X3DF3X3Dq3Br37w35x35x34z33z3'
  + '3z33-32-33z33z33-32-32',
  'YP3y35w37v37v37v37v37v37w35x35y33-31xK2z34y34y34x35x36w36w36w36w36w36w36w36w36w37u38u38u38t3As3AT3s2BQ5r2CP6r2CMAp2EKB81g2EJC64e2GHD48b2IGD49Z2KED59Y2'
  + 'N9G59X2P7H59X2Q4I68X2m178X2m186X2m1m2m1l2m1l2n1k2o1k2o1j2p1i2q1h2r1h2r1g2s1g2s1f2t1e2u1e2u1d2v1d2v1c2x1a2y1Z2z1W2W2W2X2_1X2-1Z2z1Z2z1a2y1a2y1a2y1a2y1b'
  + '2x1b2x1b2x1b2x1a2y1a2y1a2y1a2x1b2x1b2x1b2w1d2v1e2u1f2s1h2r1j2p1j2p1k2o1k2o1k2o1k2n1l2n1l2n1l2n1k2n1l2n1l2n1l2m1m2m1l2n1l2n1k2o1k2n1l2n1k2n1l2m1l2m1m2l'
  + '1n2k1o2k1n2j1p2i1r2g1s2e1u2Z1z2X1W3VX3VX3UZ3TZ3TZ3TZ3TZ3TZ3UX3VX3W1W3X1_2Y1z2d1v2e1u2f1u2f1t2f1t2f1u2e1u2d1w2c1w2c1x2b1x2b1x2b1x2c1w2d1w2d1u2e1u2e1u2e'
  + '1u2e1u2f1t2f1t2f1t2g1r2h1r2h1q2j1n2l1l2n1l2o1f2t1f2u1d2v1d2v1d2w1c2w1c2w1c2w1b2x1b2x1a2y1a2z1Y2-1X2_1X2W2_1X2_1X2_1Y2z1Z2z1a2z1a2y1c2w1r11Iu1p15Jr1o17'
  + 'Jr1n18Kp1m19Mn1m19Nn1l19Nn1l19Nn1l19Om1l19Om1m18OV2Gm16QU2Gn13ST4Fn2S4Fn2S5Ep2Q5Eq2P6Eq2E278Dq2D468Dq2D45ACq2C63CCp2CLCp2BNCo2BOBo2BOBo2AQBn2ARAn2ARAn'
  + '2AS9n29U8n29U9m29V8m29W17n28W17n27Y16n27Z15n27Z15n26c12o26w35x35w36w35x35x35y33z33z33z32',
  'yK8u38t3As3As3Br3Br3Br3Br3Bs3As3At38u38w35y32Wz23y34p3446n3Mf3Ov23CPt25AQs285Tr2h1C2d2i1A4c2j185c2j176c2k157c2l138c2m118d2v1d2v1d2v1d2v1d2w1c2w1c2w1c2'
  + 'x1y144y1x1b2w1d2v1d2u1f2r1i2m1q2h1t2f1w2c1x2c1w2c1x2c1w2c1v2e1u2f1t2g1r2h1r2i1p2j1o2k1o2l1m2m1m2m1l2n1l2n1l2n1k2p1j2p1j2p1i2q1i2r1h2r1h2r1h2r1h2r1h2r1'
  + 'h2r1h2r1h2r1h2r1h2r1h2r1h2r1h2r1h2r1i2q1i2q1i2q1i2q1i2q1j2p1j2p1j2p1j2p1j2p1j2p1j2p1k2o1k2o1k2o1k2n1l2n1l2n1l2n1l2n1l2n1l2n1l2n1k2o1k2o1k2o1k2o1k2o1k2'
  + 'o1k2o1k2o1k2p1k2p1j2p1j2q1i2q1j2p1j2p1j2p1j2p1j2o1k2o1k2o1k2n1l2m1m2m1n2l1n2k1o2k1o2l1n2l1n2l1n2m1n2n1l2q1i2r1i2q1i2p1i2q1i2q1i2p1i2q1g2s1f2t1d2v1d2u1'
  + 'd2v1d2v1d2v1d2u1f2t1f2t1f2t1f2s1h2r1h2r1g2s1g2s1g2r1g2s1f2t1f2t1f2t1e2u1e2u1e2t1e2u1e2u1d2v1c2p134X2u142X2u161X2u1T4c1v1R6b1w1Q8X1z1P9D49a2P9C68a2OBA8'
  + '6b2NCAA3d2MCAq2MCAr2KDAt2IDAt2IDAt2IE8u2HF8u2HF8u2HF8u2GG8t2HG8t2HG7u2GI6u2GI6u2GI6u2FJ6u2EK6v2DK6v2CL5w2CL5x2AM5x2AM5x29O3z28O3z27Q1a13t17-15s16_16s1'
  + '5-17s13W28u38u38u38v37w36w35y34',
];
const HI_ALONG = INK_MASK_ALONG * 2, HI_ACROSS = INK_MASK_ACROSS * 2, NEAR = 16;

export function decodeInkMask(shape) {
  const bits = new Uint8Array(HI_ALONG * HI_ACROSS);
  let at = 0, ink = 0, run = 0, shift = 0;
  for (const digit of RUNS[shape]) {
    const value = DIGITS.indexOf(digit);
    run += (value & 31) << shift;
    if (value & 32) { shift += 5; continue; }
    if (ink) bits.fill(1, at, at + run);
    at += run; ink ^= 1; run = shift = 0;
  }
  return bits;
}

// Distance to the nearest opposite sample, in along-samples (one across-sample
// is two of them), clamped to NEAR. Integers plus one correctly rounded sqrt,
// so every peer owns the same bytes and therefore the same turf.
function distanceSampler(bits) {
  const flat = new Uint8Array(bits.length);
  for (let across = 0; across < HI_ACROSS; across++) {
    for (const step of [1, -1]) {
      let last = -1, gap = NEAR;
      for (let n = 0, i = step > 0 ? 0 : HI_ALONG - 1; n < HI_ALONG; n++, i += step) {
        const k = i * HI_ACROSS + across;
        gap = bits[k] === last ? Math.min(NEAR, gap + 1) : last < 0 ? NEAR : 1;
        last = bits[k];
        if (step > 0 || gap < flat[k]) flat[k] = gap;
      }
    }
  }
  return (i, j) => {
    const k = i * HI_ACROSS + j, ink = bits[k];
    let best = flat[k] * flat[k];
    for (let d = 1; d <= NEAR / 2 && 4 * d * d < best; d++) for (const side of [-d, d]) {
      const row = j + side;
      if (row < 0 || row >= HI_ACROSS) continue;
      const other = i * HI_ACROSS + row, across = bits[other] === ink ? flat[other] : 0;
      best = Math.min(best, 4 * d * d + across * across);
    }
    const distance = Math.min(NEAR, Math.sqrt(best) - .5);
    return Math.round(127.5 + (ink ? 1 : -1) * distance * 127.5 / NEAR);
  };
}

// Bytes at the sample corners the bilinear lookup needs: value(i, j) for i in
// [0, 127], j in [0, 63], ends on the outer edge of the box (always empty).
export const INK_MASK_VALUES = new Uint8Array(INK_MASK_SHAPES * INK_MASK_ALONG * INK_MASK_ACROSS);
for (let shape = 0; shape < INK_MASK_SHAPES; shape++) {
  const sample = distanceSampler(decodeInkMask(shape));
  for (let i = 0; i < INK_MASK_ALONG; i++) for (let j = 0; j < INK_MASK_ACROSS; j++) {
    const a = Math.round(i * (HI_ALONG - 1) / (INK_MASK_ALONG - 1)), c = Math.round(j * (HI_ACROSS - 1) / (INK_MASK_ACROSS - 1));
    INK_MASK_VALUES[(shape * INK_MASK_ACROSS + j) * INK_MASK_ALONG + i] = sample(a, c);
  }
}
// One RGBA texel carries all four bilinear corners. A nearest fetch plus an
// explicit highp mix then matches the CPU without driver-specific filtering.
export const INK_MASK_BYTES = new Uint8Array(INK_MASK_VALUES.length * 4);
for (let shape = 0; shape < INK_MASK_SHAPES; shape++) {
  for (let j = 0; j < INK_MASK_ACROSS; j++) for (let i = 0; i < INK_MASK_ALONG; i++) {
    const i1 = Math.min(i + 1, INK_MASK_ALONG - 1), j1 = Math.min(j + 1, INK_MASK_ACROSS - 1), row = shape * INK_MASK_ACROSS;
    INK_MASK_BYTES.set([INK_MASK_VALUES[(row + j) * INK_MASK_ALONG + i], INK_MASK_VALUES[(row + j) * INK_MASK_ALONG + i1],
      INK_MASK_VALUES[(row + j1) * INK_MASK_ALONG + i], INK_MASK_VALUES[(row + j1) * INK_MASK_ALONG + i1]],
    ((row + j) * INK_MASK_ALONG + i) * 4);
  }
}

// Bit 0 of the seed word mirrors (as for every profile); bits 1-2 pick a shape.
export function inkMaskShape(kind, word) {
  return (kind === INK_DRIP_KIND ? 4 : 0) + (word >> 1) % 4;
}
export function inkMaskContains(along, across, kind, word) {
  if (word % 2) across = -across;
  const x = (along / INK_MASK_REACH + 1) * .5 * (INK_MASK_ALONG - 1), y = (across / INK_MASK_REACH + 1) * .5 * (INK_MASK_ACROSS - 1);
  if (!(x > 0 && y > 0 && x < INK_MASK_ALONG - 1 && y < INK_MASK_ACROSS - 1)) return false;
  const i = x | 0, j = y | 0, u = x - i, v = y - j;
  const at = (inkMaskShape(kind, word) * INK_MASK_ACROSS + j) * INK_MASK_ALONG + i;
  return (INK_MASK_VALUES[at] * (1 - u) + INK_MASK_VALUES[at + 1] * u) * (1 - v) +
    (INK_MASK_VALUES[at + INK_MASK_ALONG] * (1 - u) + INK_MASK_VALUES[at + INK_MASK_ALONG + 1] * u) * v > 127.5;
}

export function createInkMaskTexture(THREE) {
  const texture = new THREE.DataTexture(INK_MASK_BYTES, INK_MASK_ALONG, INK_MASK_ACROSS * INK_MASK_SHAPES, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false; texture.needsUpdate = true;
  return texture;
}

export const INK_MASK_GLSL = `
uniform highp sampler2D uInkSpatterMasks;
float inkSpatterDistance(float along, float across, float radius, float kind, float word) {
  float x = (along / ${INK_MASK_REACH} + 1.0) * 0.5 * ${INK_MASK_ALONG - 1}.0, y = (across / ${INK_MASK_REACH} + 1.0) * 0.5 * ${INK_MASK_ACROSS - 1}.0;
  if (x <= 0.0 || y <= 0.0 || x >= ${INK_MASK_ALONG - 1}.0 || y >= ${INK_MASK_ACROSS - 1}.0) return radius;
  float i = floor(x), j = floor(y), u = x - i, v = y - j;
  float shape = (kind > ${INK_SPRAY_KIND}.5 ? 4.0 : 0.0) + mod(floor(word * 0.5), 4.0);
  vec4 q = texture2D(uInkSpatterMasks, vec2((i + 0.5) / ${INK_MASK_ALONG}.0, (shape * ${INK_MASK_ACROSS}.0 + j + 0.5) / ${INK_MASK_ACROSS * INK_MASK_SHAPES}.0));
  return (0.5 - mix(mix(q.r, q.g, u), mix(q.b, q.a, u), v)) * ${(2 * NEAR * 2 * INK_MASK_REACH / HI_ALONG).toFixed(5)} * radius;
}`;
