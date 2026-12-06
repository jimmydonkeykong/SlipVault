/* Melee game data tables: characters, stages, moves, action states. Shared by page + workers. */
(function (root) {
  const CHARACTERS = [
    // external id order
    { id: 0, name: 'Captain Falcon', short: 'Falcon', color: '#3b55c4', h: 18 },
    { id: 1, name: 'Donkey Kong', short: 'DK', color: '#8b5a2b', h: 20 },
    { id: 2, name: 'Fox', short: 'Fox', color: '#e08a2e', h: 13 },
    { id: 3, name: 'Mr. Game & Watch', short: 'G&W', color: '#2b2b2b', h: 14 },
    { id: 4, name: 'Kirby', short: 'Kirby', color: '#f29bc0', h: 9 },
    { id: 5, name: 'Bowser', short: 'Bowser', color: '#4f8a2f', h: 21 },
    { id: 6, name: 'Link', short: 'Link', color: '#3e9a3e', h: 17 },
    { id: 7, name: 'Luigi', short: 'Luigi', color: '#2fa84f', h: 15 },
    { id: 8, name: 'Mario', short: 'Mario', color: '#d8322f', h: 14 },
    { id: 9, name: 'Marth', short: 'Marth', color: '#3a63c9', h: 18 },
    { id: 10, name: 'Mewtwo', short: 'Mewtwo', color: '#9a7fc0', h: 20 },
    { id: 11, name: 'Ness', short: 'Ness', color: '#c8373a', h: 12 },
    { id: 12, name: 'Peach', short: 'Peach', color: '#f07fb5', h: 17 },
    { id: 13, name: 'Pikachu', short: 'Pika', color: '#f2cc1f', h: 9 },
    { id: 14, name: 'Ice Climbers', short: 'ICs', color: '#7a6fd6', h: 11 },
    { id: 15, name: 'Jigglypuff', short: 'Puff', color: '#f6a8cf', h: 10 },
    { id: 16, name: 'Samus', short: 'Samus', color: '#e2701e', h: 18 },
    { id: 17, name: 'Yoshi', short: 'Yoshi', color: '#55c04a', h: 15 },
    { id: 18, name: 'Zelda', short: 'Zelda', color: '#d7a6d8', h: 18 },
    { id: 19, name: 'Sheik', short: 'Sheik', color: '#4b5ea8', h: 16 },
    { id: 20, name: 'Falco', short: 'Falco', color: '#3f6fd8', h: 14 },
    { id: 21, name: 'Young Link', short: 'YLink', color: '#5ab84a', h: 13 },
    { id: 22, name: 'Dr. Mario', short: 'Doc', color: '#e8e8e8', h: 14 },
    { id: 23, name: 'Roy', short: 'Roy', color: '#c43a3a', h: 17 },
    { id: 24, name: 'Pichu', short: 'Pichu', color: '#f5d94a', h: 8 },
    { id: 25, name: 'Ganondorf', short: 'Ganon', color: '#6b4a8a', h: 20 },
    { id: 26, name: 'Master Hand', short: 'MH', color: '#ddd', h: 20 },
    { id: 27, name: 'Wireframe (M)', short: 'Wire', color: '#ccc', h: 16 },
    { id: 28, name: 'Wireframe (F)', short: 'Wire', color: '#ccc', h: 16 },
    { id: 29, name: 'Giga Bowser', short: 'Giga', color: '#4f8a2f', h: 28 },
    { id: 30, name: 'Crazy Hand', short: 'CH', color: '#ddd', h: 20 },
    { id: 31, name: 'Sandbag', short: 'Bag', color: '#c9b48a', h: 14 },
    { id: 32, name: 'Popo', short: 'Popo', color: '#7a6fd6', h: 11 },
  ];
  // internal id -> external id
  const INTERNAL_TO_EXTERNAL = [8, 2, 0, 1, 4, 5, 6, 19, 11, 12, 14, 14, 13, 16, 17, 15, 10, 7, 9, 18, 21, 22, 20, 24, 3, 25, 23, 26, 30, 27, 28, 29, 31];

  const STAGES = {
    2: { name: 'Fountain of Dreams', short: 'FoD', legal: true, edge: 63.35, blast: [-198.75, 198.75, 202.5, -146.25],
      plats: [[-49.5, -21, 16.125, 'L'], [21, 49.5, 16.125, 'R'], [-14.25, 14.25, 42.75]], under: 'fod' },
    3: { name: 'Pokémon Stadium', short: 'PS', legal: true, edge: 87.75, blast: [-230, 230, 180, -111],
      plats: [[-55, -25, 25], [25, 55, 25]], under: 'ps' },
    4: { name: "Princess Peach's Castle", short: 'PPC' },
    5: { name: 'Kongo Jungle', short: 'KJ' },
    6: { name: 'Brinstar', short: 'Brin' },
    7: { name: 'Corneria', short: 'Corn' },
    8: { name: "Yoshi's Story", short: 'YS', legal: true, edge: 56, blast: [-175.7, 173.6, 168, -91],
      plats: [[-59.5, -28, 23.45], [28, 59.5, 23.45], [-15.75, 15.75, 42]], under: 'ys' },
    9: { name: 'Onett', short: 'Onett' },
    10: { name: 'Mute City', short: 'Mute' },
    11: { name: 'Rainbow Cruise', short: 'RC' },
    12: { name: 'Jungle Japes', short: 'JJ' },
    13: { name: 'Great Bay', short: 'GB' },
    14: { name: 'Hyrule Temple', short: 'HT' },
    15: { name: 'Brinstar Depths', short: 'BD' },
    16: { name: "Yoshi's Island", short: 'YI' },
    17: { name: 'Green Greens', short: 'GG' },
    18: { name: 'Fourside', short: '4side' },
    19: { name: 'Mushroom Kingdom I', short: 'MK1' },
    20: { name: 'Mushroom Kingdom II', short: 'MK2' },
    22: { name: 'Venom', short: 'Venom' },
    23: { name: 'Poké Floats', short: 'PF' },
    24: { name: 'Big Blue', short: 'BB' },
    25: { name: 'Icicle Mountain', short: 'IM' },
    26: { name: 'Icetop', short: 'Ice' },
    27: { name: 'Flat Zone', short: 'FZ' },
    28: { name: 'Dream Land N64', short: 'DL', legal: true, edge: 77.27, blast: [-255, 255, 250, -123],
      plats: [[-61.393, -31.725, 30.142], [31.704, 63.075, 30.243], [-19.018, 19.017, 51.425]], under: 'dl' },
    29: { name: "Yoshi's Island N64", short: 'YI64' },
    30: { name: 'Kongo Jungle N64', short: 'KJ64' },
    31: { name: 'Battlefield', short: 'BF', legal: true, edge: 68.4, blast: [-224, 224, 200, -108.8],
      plats: [[-57.6, -20, 27.2], [20, 57.6, 27.2], [-18.8, 18.8, 54.4]], under: 'bf' },
    32: { name: 'Final Destination', short: 'FD', legal: true, edge: 85.5657, blast: [-246, 246, 188, -140],
      plats: [], under: 'fd' },
  };

  const MOVES = {
    1: 'Misc', 2: 'Jab 1', 3: 'Jab 2', 4: 'Jab 3', 5: 'Rapid Jab', 6: 'Dash Attack', 7: 'F-tilt', 8: 'U-tilt', 9: 'D-tilt',
    10: 'F-smash', 11: 'U-smash', 12: 'D-smash', 13: 'Nair', 14: 'Fair', 15: 'Bair', 16: 'Uair', 17: 'Dair',
    18: 'Neutral B', 19: 'Side B', 20: 'Up B', 21: 'Down B', 50: 'Getup Atk (slow)', 51: 'Getup Attack', 52: 'Pummel',
    53: 'F-throw', 54: 'B-throw', 55: 'U-throw', 56: 'D-throw', 57: 'Cargo F-throw', 58: 'Cargo B-throw',
    59: 'Cargo U-throw', 60: 'Cargo D-throw', 61: 'Ledge Atk (slow)', 62: 'Ledge Attack',
  };

  const ACTIONS = ['DeadDown', 'DeadLeft', 'DeadRight', 'DeadUp', 'DeadUpStar', 'DeadUpStarIce', 'DeadUpFall', 'DeadUpFallHitCamera',
    'DeadUpFallHitCameraFlat', 'DeadUpFallIce', 'DeadUpFallHitCameraIce', 'Sleep', 'Rebirth', 'RebirthWait', 'Wait', 'WalkSlow',
    'WalkMiddle', 'WalkFast', 'Turn', 'TurnRun', 'Dash', 'Run', 'RunDirect', 'RunBrake', 'KneeBend', 'JumpF', 'JumpB',
    'JumpAerialF', 'JumpAerialB', 'Fall', 'FallF', 'FallB', 'FallAerial', 'FallAerialF', 'FallAerialB', 'FallSpecial',
    'FallSpecialF', 'FallSpecialB', 'DamageFall', 'Squat', 'SquatWait', 'SquatRv', 'Landing', 'LandingFallSpecial',
    'Attack11', 'Attack12', 'Attack13', 'Attack100Start', 'Attack100Loop', 'Attack100End', 'AttackDash', 'AttackS3Hi',
    'AttackS3HiS', 'AttackS3S', 'AttackS3LwS', 'AttackS3Lw', 'AttackHi3', 'AttackLw3', 'AttackS4Hi', 'AttackS4HiS',
    'AttackS4S', 'AttackS4LwS', 'AttackS4Lw', 'AttackHi4', 'AttackLw4', 'AttackAirN', 'AttackAirF', 'AttackAirB',
    'AttackAirHi', 'AttackAirLw', 'LandingAirN', 'LandingAirF', 'LandingAirB', 'LandingAirHi', 'LandingAirLw',
    'DamageHi1', 'DamageHi2', 'DamageHi3', 'DamageN1', 'DamageN2', 'DamageN3', 'DamageLw1', 'DamageLw2', 'DamageLw3',
    'DamageAir1', 'DamageAir2', 'DamageAir3', 'DamageFlyHi', 'DamageFlyN', 'DamageFlyLw', 'DamageFlyTop', 'DamageFlyRoll'];
  const ACTIONS_EXTRA = {
    178: 'GuardOn', 179: 'Guard', 180: 'GuardOff', 181: 'GuardSetOff', 182: 'GuardReflect', 183: 'DownBoundU', 184: 'DownWaitU',
    185: 'DownDamageU', 186: 'DownStandU', 187: 'DownAttackU', 188: 'DownFowardU', 189: 'DownBackU', 190: 'DownSpotU',
    191: 'DownBoundD', 192: 'DownWaitD', 193: 'DownDamageD', 194: 'DownStandD', 195: 'DownAttackD', 196: 'DownFowardD',
    197: 'DownBackD', 198: 'DownSpotD', 199: 'Passive (Tech)', 200: 'PassiveStandF (Tech roll)', 201: 'PassiveStandB (Tech roll)',
    202: 'PassiveWall', 203: 'PassiveWallJump', 204: 'PassiveCeil', 205: 'ShieldBreakFly', 206: 'ShieldBreakFall',
    207: 'ShieldBreakDownU', 208: 'ShieldBreakDownD', 209: 'ShieldBreakStandU', 210: 'ShieldBreakStandD', 211: 'FuraFura (Dizzy)',
    212: 'Catch', 213: 'CatchPull', 214: 'CatchDash', 215: 'CatchDashPull', 216: 'CatchWait', 217: 'CatchAttack', 218: 'CatchCut',
    219: 'ThrowF', 220: 'ThrowB', 221: 'ThrowHi', 222: 'ThrowLw', 223: 'CapturePulledHi', 224: 'CaptureWaitHi',
    225: 'CaptureDamageHi', 226: 'CapturePulledLw', 227: 'CaptureWaitLw', 228: 'CaptureDamageLw', 229: 'CaptureCut',
    230: 'CaptureJump', 231: 'CaptureNeck', 232: 'CaptureFoot', 233: 'EscapeF (Roll)', 234: 'EscapeB (Roll)', 235: 'Escape (Spotdodge)',
    236: 'EscapeAir (Airdodge)', 252: 'CliffCatch', 253: 'CliffWait', 254: 'CliffClimbSlow', 255: 'CliffClimbQuick',
    256: 'CliffAttackSlow', 257: 'CliffAttackQuick', 258: 'CliffEscapeSlow', 259: 'CliffEscapeQuick', 260: 'CliffJumpSlow1',
    261: 'CliffJumpSlow2', 262: 'CliffJumpQuick1', 263: 'CliffJumpQuick2', 322: 'Entry', 323: 'EntryStart', 324: 'EntryEnd',
  };
  function actionName(id) {
    if (id < ACTIONS.length) return ACTIONS[id];
    if (ACTIONS_EXTRA[id]) return ACTIONS_EXTRA[id];
    if (id >= 341) return 'Special #' + id;
    return 'Action #' + id;
  }

  const PORT_COLORS = ['#f15959', '#6565fe', '#fdd75b', '#4ce44c'];

  // Action-state helpers
  const A = {
    isDead: (a) => a <= 10,
    isDamaged: (a) => (a >= 75 && a <= 91) || a === 38 || a === 185 || a === 193,
    isGrabbed: (a) => a >= 223 && a <= 232,
    isCommandGrabbed: (a) => ((a >= 266 && a <= 304) || (a >= 327 && a <= 338)) && a !== 293,
    isInControl: (a) => (a >= 14 && a <= 24) || (a >= 39 && a <= 41) || (a >= 44 && a <= 64) || a === 212,
    isShielding: (a) => a >= 178 && a <= 182,
    isDown: (a) => a >= 183 && a <= 198,
    isTech: (a) => a >= 199 && a <= 204,
    isLedge: (a) => a >= 252 && a <= 263,
    isCrouch: (a) => a >= 39 && a <= 41,
    isAirdodge: (a) => a === 236,
    isOffscreenDeath: (a) => a <= 10,
  };

  function charName(id) { return (CHARACTERS[id] || { name: 'Unknown' }).name; }
  function charShort(id) { return (CHARACTERS[id] || { short: '?' }).short; }
  function stageName(id) { return (STAGES[id] || { name: 'Stage ' + id }).name; }
  function moveName(id) { return MOVES[id] || ('Move ' + id); }

  root.Melee = { CHARACTERS, INTERNAL_TO_EXTERNAL, STAGES, MOVES, PORT_COLORS, A, actionName, charName, charShort, stageName, moveName };
})(typeof self !== 'undefined' ? self : this);
