// Retail-image-guided silhouettes, NOT recovered Nintendo stencil textures.
// See reference/main-ink-footprints-2026-10-16.md for images/conditions and
// limitations. WidthHalf/DepthScale, pellet layout and flight stay with their
// existing source owners. These profiles only replace the circular body.
// A 128 x 16 RGBA8 strip (8 KiB) stores left/right edges. One GPU lookup,
// two CPU edge reads; no per-cell trigonometry, extra stamps or simulation.
import { INK_MASK_GLSL, SPATTER_FOOTPRINT, SPATTER_VOLLEY_FOOTPRINT, inkMaskContains } from './ink-spatter-masks.mjs';
export const CHARGER_FOOTPRINT = 'ink-charger';
export const INK_FOOTPRINT_KINDS = Object.freeze(['ink-shot', 'ink-slosh', 'ink-brush', 'ink-flick', 'ink-contact',
  'ink-charger-a', 'ink-charger-b', 'ink-charger-c', 'ink-blast', 'ink-blast-rectified', 'ink-spray', 'ink-drip']);
export const INK_MASK_FIRST_KIND = 20;
// Three precomputed variants retain the old seeded organic Charger character
// without the original per-pixel/per-cell trig, satellite ink or extra turf.
// Existing Charger row indices and bytes remain stable in the expanded strip.
export function chargerInkProfileKind(seed) {
  const n=Number.isFinite(seed)?Math.max(0,Math.min(1-Number.EPSILON,seed)):0;
  return INK_FOOTPRINT_KINDS[5+Math.min(2,Math.floor(n*3))];
}
export const INK_PROFILE_SIZE = 128;
export const INK_PROFILE_HEIGHT = 16;
export const LEGACY_BLAST_KIND = 18;
export const RECTIFIED_BLAST_KIND = 19;
// Wall drips have their own simulation; the floor-only camera calibration
// must not deform a wall stamp or change older recorded paint events.
export function inkProfileSurfaceKind(kind, wall) {
  return kind === RECTIFIED_BLAST_KIND && wall ? LEGACY_BLAST_KIND : kind;
}
export const INK_PROFILE_LAST_KIND = 10 + INK_FOOTPRINT_KINDS.length - 1;

// Longitudinal coordinate, left half-width, right half-width. These control
// sections describe the visible body, excluding detached drops (already real
// paint events). Small lateral asymmetries mirror with the recorded seed.
// They are calibrated outlines; perspective screenshots cannot supply exact
// source-unit dimensions or the engine's stencil sampling law.
export const INK_PROFILE_SECTIONS = Object.freeze([
  // Blaster / Stringer / Brella and discrete Slosher drops: blunt pool and broken shoulders, narrow trailing neck.
  [[-1,0,0],[-.94,.13,.08],[-.84,.21,.29],[-.72,.19,.22],[-.59,.46,.38],[-.47,.43,.54],[-.33,.72,.62],[-.20,.68,.76],[-.08,.92,.88],[.06,.86,.94],[.19,1,.88],[.33,.93,1],[.48,.89,.84],[.61,.70,.81],[.74,.71,.59],[.85,.43,.48],[.94,.26,.20],[1,0,0]],
  // Slosher: lobed puddle trimmed to realistic coverage (~2.25 R^2) instead of
  // a near-square block; the nine-unit volley still builds the tapered stripe.
  [[-1,0,0],[-.92,.14,.10],[-.82,.34,.28],[-.70,.42,.52],[-.57,.62,.54],[-.43,.64,.76],[-.29,.84,.72],[-.15,.76,.92],[0,.92,.84],[.15,1,.88],[.30,.82,.74],[.45,.78,.82],[.59,.62,.66],[.72,.54,.44],[.83,.34,.38],[.92,.16,.20],[1,0,0]],
  // Brush / Splatana flick: leaner scalloped ribbon (~2.28 R^2) instead of an
  // oversized >circle rectangle; sourced pellet/slash widths set total fan size.
  [[-1,0,0],[-.93,.18,.14],[-.82,.42,.38],[-.69,.54,.60],[-.56,.68,.60],[-.42,.66,.76],[-.28,.82,.72],[-.14,.76,.84],[0,.86,.78],[.15,.78,.90],[.29,.92,.80],[.43,.76,.96],[.57,.90,.78],[.70,.68,.72],[.82,.46,.48],[.93,.20,.24],[1,0,0]],
  // Roller flick: uneven broad head and tapered connecting fingers. The
  // horizontal/vertical unit distributions remain separate source volleys.
  [[-1,0,0],[-.93,.12,.09],[-.82,.21,.25],[-.69,.18,.16],[-.56,.38,.30],[-.42,.51,.60],[-.29,.47,.50],[-.16,.78,.73],[-.02,.86,.91],[.12,.81,.85],[.26,1,.93],[.40,.90,1],[.54,.91,.82],[.68,.72,.84],[.80,.61,.55],[.92,.31,.36],[1,0,0]],
  // Contact: irregular bitten edges, short rounded ends. Half-length .58 is bounded
  // by the existing .52R contact-sampling interval, so neighboring stamps
  // overlap without drawing a disk at every sample. Literal lateral width R.
  [[-1,0,0],[-.60,0,0],[-.58,.72,.80],[-.53,.94,.87],[-.45,1,.96],[-.36,.87,1],[-.27,.97,.83],[-.17,.84,.96],[-.06,1,.88],[.04,.86,1],[.15,.98,.85],[.25,.83,.97],[.36,1,.86],[.45,.89,1],[.53,.94,.88],[.58,.76,.81],[.60,0,0],[1,0,0]],
  // Charger: old pre-#1443 blobWobble contour sampled at three fixed seeds
  // (.13/.47/.83), with both axes bounded by the pinned source WidthHalf
  // and DepthHalf envelope. These are silhouette approximations, not retail
  // Nintendo ink-mask textures. Source splat number/timing/radius stay intact.
  [[-1,0,0],[-.94,0,.56],[-.84,.10,.76],[-.72,.61,.91],[-.59,.62,1],[-.47,.64,.97],[-.33,.75,.88],[-.20,.81,.81],[-.08,.91,.82],[.06,.98,.86],[.19,1,.90],[.33,.92,.88],[.48,.46,.85],[.61,.40,.58],[.74,.35,.54],[.85,.24,.46],[.94,.18,.37],[1,0,0]],
  [[-1,0,0],[-.94,.74,0],[-.84,.78,0],[-.72,.80,.47],[-.59,.79,.83],[-.47,.75,.93],[-.33,.74,.96],[-.20,.85,.95],[-.08,.85,.96],[.06,.91,1],[.19,.98,.95],[.33,1,.95],[.48,.94,.87],[.61,.77,.35],[.74,.70,.30],[.85,.37,.17],[.94,.21,.09],[1,0,0]],
  [[-1,0,0],[-.94,.13,.65],[-.84,.38,.75],[-.72,.51,.77],[-.59,.54,.75],[-.47,.55,.72],[-.33,.73,.72],[-.20,.76,.71],[-.08,.81,.89],[.06,.88,.99],[.19,.98,1],[.33,.98,.96],[.48,.87,.92],[.61,.35,.89],[.74,.29,.47],[.85,.27,.17],[.94,.23,0],[1,0,0]],
  // Connected blast body measured from grizzblast.webp (image-space only).
  // See reference/added-ink-contours-20261018.json; not a Nintendo stencil.
  [
    [-1,0,0],[-0.98802395,0.13268608,0.0],[-0.9760479,0.15857605,0.0],
    [-0.96407186,0.18446602,0.0420712],[-0.95209581,0.19093851,0.05501618],[-0.94011976,0.2038835,0.07443366],
    [-0.92814371,0.21035599,0.08090615],[-0.91616766,0.21682848,0.08737864],[-0.90419162,0.22977346,0.09385113],
    [-0.89221557,0.25566343,0.10679612],[-0.88023952,0.27508091,0.11326861],[-0.86826347,0.28802589,0.1197411],
    [-0.85628743,0.28802589,0.13268608],[-0.84431138,0.29449838,0.15210356],[-0.83233533,0.30097087,0.16504854],
    [-0.82035928,0.30097087,0.197411],[-0.80838323,0.30097087,0.36569579],[-0.79640719,0.30097087,0.37864078],
    [-0.78443114,0.30097087,0.39158576],[-0.77245509,0.30744337,0.39805825],[-0.76047904,0.31391586,0.40453074],
    [-0.74850299,0.32686084,0.41100324],[-0.73652695,0.33333333,0.41747573],[-0.7245509,0.33980583,0.42394822],
    [-0.71257485,0.33980583,0.43042071],[-0.7005988,0.34627832,0.44983819],[-0.68862275,0.35275081,0.45631068],
    [-0.67664671,0.3592233,0.46278317],[-0.66467066,0.36569579,0.46278317],[-0.65269461,0.37864078,0.46925566],
    [-0.64071856,0.47572816,0.47572816],[-0.62874251,0.49514563,0.48220065],[-0.61676647,0.50161812,0.48220065],
    [-0.60479042,0.50809061,0.49514563],[-0.59281437,0.51456311,0.50161812],[-0.58083832,0.5210356,0.51456311],
    [-0.56886228,0.5210356,0.53398058],[-0.55688623,0.5210356,0.55987055],[-0.54491018,0.51456311,0.55987055],
    [-0.53293413,0.49514563,0.53398058],[-0.52095808,0.49514563,0.51456311],[-0.50898204,0.50161812,0.51456311],
    [-0.49700599,0.52750809,0.5987055],[-0.48502994,0.53398058,0.60517799],[-0.47305389,0.54045307,0.61165049],
    [-0.46107784,0.54692557,0.61165049],[-0.4491018,0.55339806,0.61812298],[-0.43712575,0.56634304,0.61812298],
    [-0.4251497,0.57928803,0.62459547],[-0.41317365,0.60517799,0.63106796],[-0.4011976,0.63106796,0.63106796],
    [-0.38922156,0.65048544,0.63106796],[-0.37724551,0.66343042,0.63754045],[-0.36526946,0.6828479,0.63754045],
    [-0.35329341,0.69579288,0.64401294],[-0.34131737,0.70226537,0.65695793],[-0.32934132,0.70226537,0.66990291],
    [-0.31736527,0.71521036,0.70226537],[-0.30538922,0.72815534,0.72168285],[-0.29341317,0.9223301,0.77993528],
    [-0.28143713,0.92880259,0.79935275],[-0.26946108,0.92880259,0.81877023],[-0.25748503,0.92880259,0.82524272],
    [-0.24550898,0.9223301,0.8381877],[-0.23353293,0.91585761,0.84466019],[-0.22155689,0.90938511,0.84466019],
    [-0.20958084,0.90291262,0.84466019],[-0.19760479,0.88996764,0.84466019],[-0.18562874,0.88349515,0.84466019],
    [-0.17365269,0.87702265,0.8381877],[-0.16167665,0.87055016,0.83171521],[-0.1497006,0.86407767,0.82524272],
    [-0.13772455,0.86407767,0.81877023],[-0.1257485,0.85760518,0.80582524],[-0.11377246,0.85113269,0.80582524],
    [-0.10179641,0.85113269,0.80582524],[-0.08982036,0.84466019,0.81229773],[-0.07784431,0.84466019,0.81877023],
    [-0.06586826,0.84466019,0.82524272],[-0.05389222,0.84466019,0.83171521],[-0.04191617,0.84466019,0.8381877],
    [-0.02994012,0.84466019,0.84466019],[-0.01796407,0.84466019,0.85113269],[-0.00598802,0.85113269,0.85760518],
    [0.00598802,0.85760518,0.85760518],[0.01796407,0.86407767,0.86407767],[0.02994012,0.87055016,0.86407767],
    [0.04191617,0.87702265,0.86407767],[0.05389222,0.88349515,0.85760518],[0.06586826,0.88996764,0.85760518],
    [0.07784431,0.96116505,0.85113269],[0.08982036,0.98705502,0.85113269],[0.10179641,0.99352751,0.85113269],
    [0.11377246,1.0,0.85113269],[0.1257485,1.0,0.85113269],[0.13772455,1.0,0.85113269],
    [0.1497006,0.99352751,0.85113269],[0.16167665,0.99352751,0.85113269],[0.17365269,0.98705502,0.85113269],
    [0.18562874,0.97411003,0.85113269],[0.19760479,0.95469256,0.84466019],[0.20958084,0.91585761,0.85113269],
    [0.22155689,0.89644013,0.85113269],[0.23353293,0.86407767,0.85113269],[0.24550898,0.85113269,0.85760518],
    [0.25748503,0.81877023,0.88349515],[0.26946108,0.81229773,0.89644013],[0.28143713,0.81229773,0.91585761],
    [0.29341317,0.80582524,0.94174757],[0.30538922,0.80582524,0.96763754],[0.31736527,0.80582524,0.98058252],
    [0.32934132,0.79935275,0.99352751],[0.34131737,0.79288026,1.0],[0.35329341,0.78640777,1.0],
    [0.36526946,0.77993528,1.0],[0.37724551,0.77346278,1.0],[0.38922156,0.7605178,0.99352751],
    [0.4011976,0.75404531,0.98058252],[0.41317365,0.74110032,0.96116505],[0.4251497,0.72815534,0.94174757],
    [0.43712575,0.72168285,0.91585761],[0.4491018,0.68932039,0.88349515],[0.46107784,0.6763754,0.87055016],
    [0.47305389,0.65695793,0.87055016],[0.48502994,0.64401294,0.86407767],[0.49700599,0.63106796,0.85760518],
    [0.50898204,0.62459547,0.85760518],[0.52095808,0.61165049,0.85113269],[0.53293413,0.60517799,0.8381877],
    [0.54491018,0.59223301,0.80582524],[0.55688623,0.58576052,0.78640777],[0.56886228,0.57281553,0.76699029],
    [0.58083832,0.55987055,0.75404531],[0.59281437,0.54045307,0.74110032],[0.60479042,0.51456311,0.74110032],
    [0.61676647,0.49514563,0.73462783],[0.62874251,0.48867314,0.72815534],[0.64071856,0.47572816,0.69579288],
    [0.65269461,0.46925566,0.6828479],[0.66467066,0.46925566,0.64401294],[0.67664671,0.46925566,0.62459547],
    [0.68862275,0.46925566,0.60517799],[0.7005988,0.46278317,0.60517799],[0.71257485,0.45631068,0.5987055],
    [0.7245509,0.44983819,0.5987055],[0.73652695,0.4368932,0.60517799],[0.74850299,0.43042071,0.60517799],
    [0.76047904,0.41747573,0.60517799],[0.77245509,0.39805825,0.61165049],[0.78443114,0.38511327,0.61812298],
    [0.79640719,0.36569579,0.61812298],[0.80838323,0.34627832,0.61812298],[0.82035928,0.33333333,0.60517799],
    [0.83233533,0.32038835,0.50161812],[0.84431138,0.32038835,0.49514563],[0.85628743,0.33980583,0.48867314],
    [0.86826347,0.34627832,0.46925566],[0.88023952,0.35275081,0.0],[0.89221557,0.35275081,0.0],
    [0.90419162,0.35275081,0.0],[0.91616766,0.34627832,0.0],[0.92814371,0.33980583,0.0],
    [0.94011976,0.33333333,0.0],[0.95209581,0.32038835,0.0],[0.96407186,0.31391586,0.0],
    [0.9760479,0.29449838,0.0],[0.98802395,0.2815534,0.0],[1,0,0],
  ],
  // Same connected retail body, with floor perspective removed using five
  // equally spaced range guides. Calibration/uncertainty are recorded in
  // reference/rectified-blast-contour-20261018.json. Legacy row 18 stays intact.
  [
    [-1,0,0],[-0.99212954,0.10496434,0.0],[-0.98422651,0.12579723,0.0],
    [-0.9762907,0.14671653,0.03234385],[-0.96832191,0.15234284,0.04246956],[-0.96031994,0.1631299,0.05777475],
    [-0.95228456,0.16881394,0.06284775],[-0.94421558,0.17452175,0.06794196],[-0.93611279,0.1854231,0.07305752],
    [-0.92797596,0.20673116,0.08337504],[-0.9198049,0.22293754,0.08854461],[-0.91159937,0.23400994,0.09373597],
    [-0.90335916,0.23470252,0.10416259],[-0.89508405,0.24062239,0.11985772],[-0.88677382,0.24656738,0.13038403],
    [-0.87842824,0.24729108,0.15669482],[-0.8700471,0.24801787,0.29353053],[-0.86163015,0.24874777,0.3044952],
    [-0.85317717,0.24948079,0.3155068],[-0.84468793,0.25550853,0.32127406],[-0.8361622,0.26156219,0.32706611],
    [-0.82759973,0.27295632,0.33288312],[-0.8190003,0.27907378,0.33872524],[-0.81036365,0.28521771,0.34459264],
    [-0.80168956,0.28603934,0.35048548],[-0.79297777,0.29222511,0.36712507],[-0.78422804,0.29843782,0.37309265],
    [-0.77544012,0.30467764,0.37908627],[-0.76661376,0.31094476,0.37971036],[-0.7577487,0.32264692,0.38574476],
    [-0.7488447,0.40485334,0.39180567],[-0.73990149,0.42224515,0.39789327],[-0.73091882,0.42882699,0.39856437],
    [-0.72189642,0.43543793,0.41014924],[-0.71283403,0.44207817,0.41631796],[-0.70373138,0.44874792,0.42799372],
    [-0.69458821,0.44995552,0.4452133],[-0.68540424,0.45116851,0.4680138],[-0.6761792,0.44687053,0.46885069],
    [-0.66691281,0.43149578,0.44757632],[-0.65760479,0.43267549,0.43174754],[-0.64825487,0.43941415,0.43250845],
    [-0.63886276,0.46288175,0.50563309],[-0.62942817,0.46971919,0.51214328],[-0.61995081,0.47658763,0.51868297],
    [-0.6104304,0.48348727,0.51964827],[-0.60086664,0.49041833,0.52623484],[-0.59125923,0.50301071,0.52722177],
    [-0.58160787,0.51566069,0.53385578],[-0.57191226,0.53967966,0.54052021],[-0.5621721,0.563809,0.54154678],
    [-0.55238708,0.58236794,0.54257807],[-0.54255688,0.59531789,0.54930878],[-0.53268119,0.61403561,0.5503628],
    [-0.52275971,0.62711906,0.55714278],[-0.5127921,0.63452897,0.56968865],[-0.50277804,0.63622567,0.58229298],
    [-0.49271721,0.6494526,0.61223963],[-0.48260929,0.66274145,0.6307772],[-0.47245394,0.83816185,0.68413087],
    [-0.46225082,0.84615519,0.70292469],[-0.4519996,0.84837075,0.72180712],[-0.44169993,0.85059678,0.72912036],
    [-0.43135148,0.84699033,0.74231125],[-0.42095389,0.84336675,0.74970788],[-0.41050682,0.83972593,0.75126889],
    [-0.4000099,0.83606775,0.75283735],[-0.38946279,0.82649316,0.7544133],[-0.37886512,0.82278572,0.75599681],
    [-0.36821653,0.81906046,0.75166068],[-0.35751664,0.81531726,0.74730366],[-0.3467651,0.81155599,0.74292561],
    [-0.33596151,0.8137468,0.73852636],[-0.32510551,0.80996347,0.72812101],[-0.31419671,0.80616174,0.72966369],
    [-0.30323473,0.80835541,0.73121389],[-0.29221917,0.80453117,0.7388003],[-0.28114965,0.8067316,0.74642388],
    [-0.27002576,0.80894284,0.7540849],[-0.2588471,0.81116496,0.76178365],[-0.24761326,0.81339805,0.76952038],
    [-0.23632385,0.81564219,0.7772954],[-0.22497844,0.81789746,0.78510898],[-0.21357662,0.8262975,0.79296142],
    [-0.20211796,0.83473942,0.79470415],[-0.19060204,0.84322352,0.8026198],[-0.17902842,0.85175012,0.80439546],
    [-0.16739669,0.86031955,0.80618003],[-0.15570638,0.86893212,0.80176283],[-0.14395707,0.87758816,0.80354977],
    [-0.1321483,0.94870992,0.79910356],[-0.12027963,0.97638633,0.80089282],[-0.10835058,0.98538168,0.80269117],
    [-0.09636071,0.99442289,0.8044987],[-0.08430955,0.99720432,0.80631547],[-0.07219661,1.0,0.80814155],
    [-0.06002144,0.99647163,0.80997702],[-0.04778355,0.99927983,0.81182194],[-0.03548244,0.99573137,0.81367638],
    [-0.02311764,0.98577689,0.81554044],[-0.01068864,0.9693665,0.81100993],[0.00180505,0.93360799,0.81929765],
    [0.01436395,0.91697582,0.82119096],[0.02698856,0.88734763,0.82309418],[0.03967941,0.87697828,0.83147881],
    [0.05243701,0.84708905,0.85937289],[0.06526189,0.84306442,0.87440297],[0.07815459,0.84554126,0.89603528],
    [0.09111565,0.84149119,0.92432233],[0.1041456,0.84397702,0.95275976],[0.11724501,0.84647609,0.96819895],
    [0.13041443,0.84239605,0.98372065],[0.14365441,0.83829414,0.99271538],[0.15696554,0.83417019,0.99513054],
    [0.17034838,0.83002403,0.99755871],[0.18380352,0.82585546,1.0],[0.19733154,0.81498256,0.99577276],
    [0.21093304,0.81075051,0.98482266],[0.22460862,0.79977726,0.96709478],[0.23835888,0.78874409,0.94927008],
    [0.25218444,0.78440543,0.92459284],[0.26608591,0.75294902,0.89300661],[0.28006393,0.7416958,0.88162285],
    [0.29411913,0.72356956,0.88379799],[0.30825215,0.71217269,0.87915544],[0.32246364,0.70071255,0.87448711],
    [0.33675425,0.69605636,0.87666055],[0.35112465,0.68448725,0.8719592],[0.3655755,0.67975957,0.86032531],
    [0.38010749,0.66807975,0.82784931],[0.3947213,0.66327927,0.80908065],[0.40941762,0.65148698,0.79020603],
    [0.42419715,0.63962792,0.77820894],[0.4390606,0.62069728,0.76614374],[0.45400869,0.59463464,0.76805821],
    [0.46904214,0.57546742,0.76293937],[0.48416169,0.57031927,0.75779122],[0.49936808,0.55805684,0.72427467],
    [0.51466206,0.55282889,0.7118804],[0.53004438,0.55469636,0.67091201],[0.54551582,0.55657466,0.65114509],
    [0.56107715,0.55846387,0.63126332],[0.57672916,0.55317618,0.63282944],[0.59247264,0.54785758,0.62719579],
    [0.6083084,0.54250781,0.62875916],[0.62423725,0.5298753,0.63758302],[0.64026001,0.52444098,0.63918623],
    [0.65637751,0.51168035,0.64079892],[0.67259061,0.49152824,0.64973698],[0.68890015,0.47859382,0.65872821],
    [0.705307,0.45822278,0.66041363],[0.72181202,0.43772984,0.66210913],[0.73841611,0.42451752,0.64900757],
    [0.75512015,0.41122566,0.53186445],[0.77192506,0.41275019,0.52573888],[0.78883175,0.4366966,0.51957621],
    [0.80584114,0.44580134,0.49838896],[0.82295418,0.45496156,0.0],[0.84017181,0.45663838,0.0],
    [0.857495,0.45832549,0.0],[0.87492472,0.45243724,0.0],[0.89246196,0.44651266,0.0],
    [0.91010771,0.44055142,0.0],[0.92786299,0.42689682,0.0],[0.94572881,0.4208374,0.0],
    [0.96370622,0.39933177,0.0],[0.98179626,0.38541972,0.0],[1,0,0],
  ],
].map(sections => Object.freeze(sections.map(section => Object.freeze(section)))));

const SPATTER_FAMILIES = Object.freeze(['shooter','dualies']);
const SHOT_FAMILIES = Object.freeze(['blaster','stringer','brella']);
const BURST_FAMILIES = Object.freeze(['blaster','stringer','splatana','slosher']);

export function mainInkFootprint(weapon, contact = false) {
  const kind = typeof weapon === 'string' ? weapon : weapon?.catalogRecord?.family ?? weapon?.family ?? weapon?.kind;
  if (contact) return kind === 'brush' || kind === 'roller' ? 'ink-contact' : null;
  if (kind === 'charger') return CHARGER_FOOTPRINT;
  if (SPATTER_FAMILIES.includes(kind)) return SPATTER_FOOTPRINT;
  if (kind === 'splatling') return SPATTER_VOLLEY_FOOTPRINT;
  if (SHOT_FAMILIES.includes(kind)) return 'ink-shot';
  // Individual Saber drops form a scalloped ribbon; the source drop schedule
  // and depth, rather than a single giant stamp, make the complete slash.
  if (kind === 'splatana') return 'ink-brush';
  if (kind === 'brush') return 'ink-brush';
  if (kind === 'roller') return 'ink-flick';
  if (kind === 'slosher') {
    // Screw and bouncing Bloblobber projectiles do not form Bucket's sheet.
    const actor = weapon?.sourceActor ?? weapon?.catalogRecord?.sourceActor;
    return actor === 'WeaponSlosherLauncher' || actor === 'WeaponSlosherBathtub' ? 'ink-shot' : 'ink-slosh';
  }
  return null;
}

// A detonation is a rounded lobed pool, distinct from its flight drops.
// Keep phase selection explicit; do not infer from the owner's current weapon.
export function mainInkBurstFootprint(weapon) {
  const family=typeof weapon==='string'?weapon:weapon?.catalogRecord?.family??weapon?.family??weapon?.kind;
  return BURST_FAMILIES.includes(family)?'ink-blast-rectified':null;
}

// Pure data, created once, shared by every paint world. RG hold positive
// left/right widths. Explicit linear sampling also works with WebGL1 RGBA8.
export const INK_PROFILE_BYTES = new Uint8Array(INK_PROFILE_SIZE * INK_PROFILE_HEIGHT * 4);
for (let row = 0; row < INK_PROFILE_SECTIONS.length; row++) {
  const sections = INK_PROFILE_SECTIONS[row]; let segment = 0;
  for (let i = 0; i < INK_PROFILE_SIZE; i++) {
    const along = 2 * i / (INK_PROFILE_SIZE - 1) - 1;
    while (segment < sections.length - 2 && sections[segment + 1][0] < along) segment++;
    const a = sections[segment], b = sections[segment + 1], t = (along - a[0]) / (b[0] - a[0]);
    const offset = (row * INK_PROFILE_SIZE + i) * 4;
    // Contact keeps angular nicks; airborne pools retain rounded shoulders.
    const ease = row === 4 ? t : t * t * (3 - 2 * t);
    for (let channel = 0; channel < 2; channel++) {
      const av = a[channel + 1], bv = b[channel + 1];
      // Round a closing cap instead of making each puddle a pointed polygon.
      const width = av === 0 ? bv * Math.sqrt(t) : bv === 0 ? av * Math.sqrt(1 - t) : av + (bv - av) * ease;
      INK_PROFILE_BYTES[offset + channel] = Math.round(width * 255);
    }
  }
}
// Each RGBA texel contains this section's left/right widths (RG) and the
// *next* section's widths (BA). A single nearest fetch plus explicit mix
// uses the same 8-bit profile endpoints as the CPU and avoids driver-specific
// fixed-point interpolation on the 45-degree outline boundary.
for (let row = 0; row < INK_PROFILE_SECTIONS.length; row++) {
  for (let i = 0; i < INK_PROFILE_SIZE; i++) {
    const offset = (row * INK_PROFILE_SIZE + i) * 4;
    const next = (row * INK_PROFILE_SIZE + Math.min(i + 1, INK_PROFILE_SIZE - 1)) * 4;
    INK_PROFILE_BYTES[offset + 2] = INK_PROFILE_BYTES[next];
    INK_PROFILE_BYTES[offset + 3] = INK_PROFILE_BYTES[next + 1];
  }
}

export function inkFootprintContains(along, across, kind, word) {
  if (kind >= INK_MASK_FIRST_KIND) return inkMaskContains(along, across, kind, word);
  if (along <= -1 || along >= 1 || across <= -1 || across >= 1) return false;
  if (word % 2) across = -across;
  const x = (along + 1) * .5 * (INK_PROFILE_SIZE - 1), i = x | 0, t = x - i;
  const offset = ((kind - 10) * INK_PROFILE_SIZE + i) * 4 + (across < 0 ? 0 : 1);
  const width = (INK_PROFILE_BYTES[offset] * (1 - t) + INK_PROFILE_BYTES[offset + 2] * t) / 255;
  return (across < 0 ? -across : across) < width;
}

export function createInkProfileTexture(THREE) {
  const texture = new THREE.DataTexture(INK_PROFILE_BYTES, INK_PROFILE_SIZE, INK_PROFILE_HEIGHT, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false; texture.needsUpdate = true;
  return texture;
}

export const INK_FOOTPRINT_GLSL = `
uniform highp sampler2D uMainInkProfiles;${INK_MASK_GLSL}
float mainInkDistance(vec2 p, vec2 direction, float radius, float kind, float word, float isWall) {
  vec2 d = dot(direction, direction) > 0.5 ? direction : vec2(1.0, 0.0);
  float along = dot(p, d) / radius;
  float across = dot(p, vec2(-d.y, d.x)) / radius;
  if (mod(word, 2.0) > 0.5) across = -across;
  if (kind > 19.5) return inkSpatterDistance(along, across, radius, kind, word);
  // Match the CPU coordinate and explicit blend in highp arithmetic. RG/BA
  // carry both exact RGBA8 endpoints, so one nearest fetch is sufficient.
  float x = (clamp(along, -1.0, 1.0) + 1.0) * 0.5 * 127.0;
  float i = floor(x), t = x - i;
  float profileKind = kind == ${RECTIFIED_BLAST_KIND}.0 && isWall > 0.5 ? ${LEGACY_BLAST_KIND}.0 : kind;
  vec4 packedEdges = texture2D(uMainInkProfiles,
    vec2((i + 0.5) / 128.0, (profileKind - 10.0 + 0.5) / ${INK_PROFILE_HEIGHT}.0));
  vec2 edges = packedEdges.rg * (1.0 - t) + packedEdges.ba * t;
  // A zero-width section is empty. Its centerline is not an ink boundary:
  // returning zero there would leave a half-alpha hair beyond a contact band.
  if (edges.r + edges.g <= 0.0) return radius;
  return max(abs(along) - 1.0, max(-across - edges.r, across - edges.g)) * radius;
}`;
