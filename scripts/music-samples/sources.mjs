/**
 * The recordings behind the "recorded" song instruments: which notes are taken from which file.
 *
 * Both libraries are CC0 1.0 (public domain), checked at the source on 2026-12-21:
 *   VCSL       github.com/sgossner/VCSL        Versilian Community Sample Library
 *   VSCO 2 CE  github.com/sgossner/VSCO-2-CE   Versilian Studios Chamber Orchestra 2, Community Edition
 *
 * `octave` corrects file names that count octaves from another C (found by looking at the partials).
 * `tuned`: the note is the pitch that is heard, not one a measurement would find (bells, timpani).
 *
 * kind: 'held' (bowed, blown: gets a loop) or 'struck' (rings out by itself). `mono`: one player, kept in
 * one channel. `even`: seconds over which a wavering tone is evened out. `seconds` is the longest note kept, `high` the same for the highest notes.
 */
const VCSL = 'VCSL'
const VSCO = 'VSCO-2-CE'

const notes = (text) => text.split(' ')
/** One zone per note and level; `file` makes the file name. Levels: 0..1, the loudness it was played at. */
const zones = (repo, folder, names, levels, file, more = {}) =>
  notes(names).flatMap((note) => Object.entries(levels).flatMap(([tag, level]) => (more.takes ?? ['']).map((take) => ({ repo, path: `${folder}/${file(note, tag, take)}.wav`, note, level, ...more }))))

const SOFT_LOUD = (soft, loud) => ({ [soft]: 0.45, [loud]: 0.9 })
/** Hz under which a drum has only rumble. */
const FLOORS = {
  snare: 90, 'snare-roll': 90, rim: 200, 'closed-hat': 250, 'pedal-hat': 250, 'open-hat': 250, crash: 150, ride: 150, 'ride-bell': 200, 'cymbal-swell': 120, gong: 40, chimes: 800,
  'conga-high': 100, 'conga-slap': 250, 'cajon-high': 160, 'bongo-high': 120, 'bongo-low': 100, shaker: 900, tambourine: 500, claves: 500, claps: 200, woodblock: 300, triangle: 500, 'sleigh-bells': 600,
}
const hits = (repo, folder, list) => Object.entries(list).flatMap(([piece, files]) => files.map(([name, level, more]) => ({ repo, path: `${folder}/${name}.wav`, piece, level, floor: FLOORS[piece] ?? 30, ...more })))

const STR = 'Strings'
const WOOD = 'Woodwinds'
const BRASS = 'Brass'
const AERO = 'Aerophones'
const IDIO = 'Idiophones/Struck Idiophones'
const MEMB = 'Membranophones/Struck Membranophones'

const cello = (style, prefix, names, levels, takes) => zones(VSCO, `${STR}/Cello Section/${style}`, names, levels, (n, l, t) => `${prefix}_${n}_${l}_${t}`, { octave: 1, takes })
const violins = (style, prefix, names, levels, takes) => zones(VSCO, `${STR}/Violin Section/${style}`, names, levels, (n, l, t) => `VlnEns_${prefix}_${n}_${l}${t}`, { octave: 1, takes })

export const SETS = {
  'grand-piano': { kind: 'struck', seconds: 6.5, high: 3, zones: zones(VCSL, 'Chordophones/Zithers/Grand Piano, Steinway B/Sus', 'D1 G#1 D2 F#2 A#2 D3 F#3 A#3 D4 F#4 A#4 D5 G#5 D6 A#6', SOFT_LOUD('vl2', 'vl4'), (n, l) => `JHPiano_Sus_Close_${n}_${l}_rr1`) },
  harpsichord: { kind: 'struck', seconds: 3.2, high: 1.8, zones: zones(VCSL, 'Chordophones/Zithers/Harpsichord, French/Sustains', 'G#0 D1 G#1 D2 G#2 D3 G#3 D4 G#4', { n: 0.8 }, (n) => `Harpsi2_Normal_${n}_rr1_Main`, { octave: 1 }) },
  harp: { kind: 'struck', seconds: 4.5, zones: [
    ...zones(VCSL, 'Chordophones/Composite Chordophones/Concert Harp', 'D2 A2 E3 B3 F4 A4 E5 B5 F6 B6', { mf1: 0.7 }, (n, l) => `KSHarp_${n}_${l}`),
    ...zones(VCSL, 'Chordophones/Composite Chordophones/Concert Harp', 'G1', { mp1: 0.7 }, (n, l) => `KSHarp_${n}_${l}`),
  ] },
  strings: { kind: 'held', solo: false, zones: [
    ...zones(VSCO, `${STR}/Solo Contrabass/SusVib`, 'F#0 A#0', { v3: 0.8 }, (n, l) => `BKCtbss_SusVib_${n}_${l}_rr1`, { octave: 1 }),
    ...cello('susvib', 'susvib', 'C1 E1 G1 B1 D2 F2', SOFT_LOUD('v1', 'v3'), ['1']),
    ...violins('susVib', 'susVib', 'G2 B2 D3 F#3 A3 C4 E4 G4 B4 D5', SOFT_LOUD('v1', 'v2')),
  ] },
  'strings-short': { kind: 'struck', seconds: 0.9, zones: [
    ...cello('spic', 'spic', 'C1 E1 G1 B1 D2 F2', SOFT_LOUD('v1', 'v2'), ['RR1', 'RR2']),
    ...violins('Spic', 'Spic', 'G2 B2 D3 F#3 A3 C4 E4 G4 B4 D5', SOFT_LOUD('v1', 'v2'), ['_rr1', '_rr2']),
  ] },
  'strings-plucked': { kind: 'struck', seconds: 1.6, zones: [
    ...cello('pizzT', 'pizzT', 'C1 E1 G1 B1 D2 F2', { v2: 0.8 }, ['RR1', 'RR2']),
    ...violins('Pizz', 'Pizz', 'G2 B2 D3 F#3 A3 C4 E4 G4 B4 D5', { v2: 0.8 }, ['_rr1', '_rr2']),
  ] },
  'strings-tremolo': { kind: 'held', solo: false, loopTo: 3, zones: [
    ...cello('trem', 'trem', 'C1 E1 G1 D2 F2', { v2: 0.8 }, ['1']),
    ...violins('Trem', 'Trem', 'G2 B2 D3 A3 C4 E4 G4 B4', { v2: 0.8 }),
  ] },
  violin: { kind: 'held', mono: true, zones: zones(VSCO, `${STR}/Solo Violin/Arco Vib`, 'G3 C4 E4 G4 C5 E5 G5 C6 G6', { f: 0.8 }, (n, l) => `LLVln_ArcoVib_${n}_${l}`) },
  'double-bass-plucked': { kind: 'struck', seconds: 2.4, zones: [
    ...zones(VSCO, `${STR}/Solo Contrabass/Pizz`, 'E0 G0 C1 E1', { v3: 0.8 }, (n, l, t) => `BKCtbss_Pizz_${n}_${l}_${t}`, { octave: 1, takes: ['rr1', 'rr2'] }),
    ...zones(VSCO, `${STR}/Solo Contrabass/Pizz`, 'A1 C#2 G#2', { v1: 0.8 }, (n, l, t) => `BKCtbss_Pizz_${n}_${l}_${t}`, { octave: 1, takes: ['rr1', 'rr2'] }),
  ] },
  flute: { kind: 'held', mono: true, zones: zones(VSCO, `${WOOD}/Flute/susvib`, 'C3 E3 A3 C4 E4 A4 C5 E5 A5', { v1: 0.7 }, (n, l) => `LDFlute_susvib_${n}_${l}_1`, { octave: 1 }) },
  oboe: { kind: 'held', mono: true, zones: zones(VSCO, `${WOOD}/Oboe/Vib`, 'A#2 D3 F3 A#3 D4 F4 A#4 D5', { v1: 0.7 }, (n, l) => `Oboe_Vib_${n}_${l}_Main`, { octave: 1 }) },
  clarinet: { kind: 'held', mono: true, zones: zones(VSCO, `${WOOD}/Clarinet/susLong`, 'D2 F2 A#2 D3 F3 A#3 D4 F4 A#4 D5', { v2: 0.7 }, (n, l) => `DCClar_susLong_${n}_${l}_rr1_sum`, { octave: 1 }) },
  bassoon: { kind: 'held', mono: true, zones: zones(VSCO, `${WOOD}/Bassoon/vib`, 'G1 C2 G2 C3 G3 C4', { v2: 0.7 }, (n, l) => `PSBassoon_${n}_${l}_1`, { octave: 1 }) },
  horn: { kind: 'held', mono: true, zones: [
    ...zones(VSCO, `${BRASS}/F Horn/sus`, 'C1 G1 A#1 D2 F2 A2 C3', SOFT_LOUD('v1', 'v3'), (n, l) => `MOHorn_sus_${n}_${l}_1`, { octave: 1 }),
    ...zones(VSCO, `${BRASS}/F Horn/sus`, 'F4', { v1: 0.7 }, (n, l) => `MOHorn_sus_${n}_${l}_1`, { octave: 1 }),
  ] },
  trumpet: { kind: 'held', mono: true, zones: zones(VSCO, `${BRASS}/Trumpet/sus`, 'F2 A2 C3 D#3 G3 A#3 D4 F4 A4', SOFT_LOUD('v1', 'v3'), (n, l) => `Sum_SHTrumpet_sus_${n}_${l}_rr1`, { octave: 1 }) },
  trombone: { kind: 'held', mono: true, zones: zones(VSCO, `${BRASS}/Tenor Trombone/sus`, 'D#1 F1 A#1 D2 F2 C3 F3', SOFT_LOUD('v1', 'v3'), (n, l) => `tenortbn_sus_${n}_${l}_1`, { octave: 1 }) },
  tuba: { kind: 'held', mono: true, zones: zones(VSCO, `${BRASS}/Tuba/sus`, 'A#0 D#1 F1 A#1 D2 F2', SOFT_LOUD('v1', 'v3'), (n, l) => `Tuba3_sus_${n}_${l}_rr1_Mid`, { octave: 1 }) },
  saxophone: { kind: 'held', mono: true, zones: [['A#1', 2], ['D2', 2], ['F#2', 3], ['A#2', 4], ['D3', 1], ['F#3', 2], ['A#3', 3], ['D4', 1], ['G4', 3]].map(([note, take]) => ({ repo: VCSL, path: `${AERO}/Reed Aerophones/Tenor Saxophone/Vibrato/BrettTenor_Vib_Main_${note}_var${take}.wav`, note, level: 0.7, octave: 1 })) },
  ocarina: { kind: 'held', mono: true, zones: zones(VCSL, `${AERO}/Edge-blown Aerophones/Ocarina, Typical/Sustains/SusVib`, 'A3 C4 E4 G#4 C5', { n: 0.7 }, (n) => `StdOcarina_SusVib_${n}`, { octave: 1 }) },
  recorder: { kind: 'held', mono: true, zones: zones(VCSL, `${AERO}/Edge-blown Aerophones/Baroque Alto Recorder/SusVib`, 'F3 A#3 D4 F#4 A#4 D5', { n: 0.7 }, (n) => `AltRecorder_SusVib_${n}_rr1_Main`, { octave: 1 }) },
  organ: { kind: 'held', loopTo: 2.8, zones: zones(VCSL, `${AERO}/Edge-blown Aerophones/Pipe Organ/Quiet`, 'C1 A1 D#2 A2 C3 F#3 C4 F#4 C5 F#5', { n: 0.8 }, (n) => `NT5_Man3Quiet_${n}_rr1`, { octave: 1 }) },
  'glass-harmonica': { kind: 'held', solo: false, even: 0.25, zones: [['glass1_D#4_Slow_1', 'D#4'], ['glass2_F#4_Slow_1', 'F#4'], ['glass3_A#4_Slow_1', 'A#4'], ['glass4_D5_Slow_2', 'D5']].map(([name, note]) => ({ repo: VCSL, path: `Idiophones/Friction Idiophones/Wine Glasses/Sustains/Slow/${name}_Main.wav`, note, level: 0.7, octave: 1 })) },
  glockenspiel: { kind: 'struck', seconds: 3, zones: zones(VCSL, `${IDIO}/Glockenspiel`, 'G4 C5 G5 C6 G6 C7', { medium: 0.7 }, (n, l) => `glock_${l}_${n}_01`, { octave: 1 }) },
  marimba: { kind: 'struck', seconds: 2.2, zones: zones(VCSL, `${IDIO}/Marimba`, 'F1 C2 G2 B2 F3 C4 G4 B4 F5 C6', SOFT_LOUD('soft', 'loud'), (n, l) => `Marimba_hit_Outrigger_${n}_${l}_01`, { octave: 1 }) },
  vibraphone: { kind: 'struck', seconds: 5, zones: zones(VCSL, `${IDIO}/Vibraphone/Soft Mallets`, 'F2 A2 E3 B3 F4 A4 E5', { v2: 0.7 }, (n, l) => `Vibes_soft_${n}_${l}_rr1_Main`, { octave: 1 }) },
  xylophone: { kind: 'struck', seconds: 1.4, zones: zones(VCSL, `${IDIO}/Xylophone/Medium Mallets`, 'G3 C4 G4 C5 G5 C6 G6 C7', { ff: 0.8 }, (n, l) => `Xylo_Medium_${n}_${l}_01_far`, { octave: 1 }) },
  'tubular-bells': { kind: 'struck', seconds: 5, zones: [['C3_f_rr1', 'C3'], ['E3_ff_rr2', 'E3'], ['G#3_ff_rr1', 'G#3'], ['C4_ff_rr2', 'C4'], ['E4_ff_rr2', 'E4']].map(([name, note]) => ({ repo: VCSL, path: `${IDIO}/Tubular Bells 1/chimes_${name}.wav`, note, level: 0.8, octave: 1, tuned: true })) },
  'hand-chimes': { kind: 'struck', seconds: 4.5, zones: zones(VCSL, `${IDIO}/Hand Chimes`, 'C3 F#3 C4 F#4 C5 F#5 C6', { n: 0.7 }, (n) => `sus_${n}_r01_main`, { octave: 1 }) },
  kalimba: { kind: 'struck', seconds: 2.5, zones: [['B2_k8', 'B2'], ['D#3_k6', 'D#3'], ['F#3_k10', 'F#3'], ['B3_k3', 'B3'], ['F#4_k14', 'F#4']].map(([name, note]) => ({ repo: VCSL, path: `Idiophones/Plucked Idiophones/Kalimba, Kenya/Mbira6_Normal_MainSpirit_${name}_vl3_rr2.wav`, note, level: 0.7, octave: 1 })) },
  timpani: { kind: 'struck', seconds: 3.2, zones: [41.45, 46.8, 49.45, 52.45, 54.6].flatMap((note, drum) => [['v2', 0.45], ['v4', 0.9]].map(([tag, level]) => ({ repo: VCSL, path: `${MEMB}/Timpani 1/Hit/Timpani${drum + 1}_Hit_${tag}_rr1_Sum.wav`, note, tuned: true, level }))) },
  'drum-kit': { kind: 'struck', seconds: 3, zones: [
    ...hits(VCSL, `${MEMB}/Bass Drum 1`, { kick: [['BDrumNew_hit_v5_rr1_Sum', 0.6], ['BDrumNew_hit_v5_rr2_Sum', 0.6], ['BDrumNew_hit_v7_rr1_Sum', 0.95], ['BDrumNew_hit_v7_rr2_Sum', 0.95]] }),
    ...hits(VCSL, `${MEMB}/Snare Drum, Modern 1`, { snare: [['Snare2_HitSN_v3_rr1_Mid', 0.3], ['Snare2_HitSN_v3_rr2_Mid', 0.3], ['Snare2_HitSN_v6_rr1_Mid', 0.65], ['Snare2_HitSN_v6_rr2_Mid', 0.65], ['Snare2_HitSN_v9_rr1_Mid', 0.95], ['Snare2_HitSN_v9_rr2_Mid', 0.95]], rim: [['Snare2_stick_v1_rr1_Mid', 0.7], ['Snare2_stick_v1_rr2_Mid', 0.7]] }),
    ...hits(VCSL, `${IDIO}/Hi-Hat Cymbal`, { 'closed-hat': [['HiHat_HitC_v2_rr1_Mid', 0.4], ['HiHat_HitC_v2_rr2_Mid', 0.4], ['HiHat_HitC_v4_rr1_Mid', 0.85], ['HiHat_HitC_v4_rr2_Mid', 0.85]], 'pedal-hat': [['HiHat_Close_rr1_Mid', 0.6], ['HiHat_Close_rr2_Mid', 0.6]], 'open-hat': [['HiHat_HitO_rr1_Mid', 0.7], ['HiHat_HitO_rr2_Mid', 0.7]] }),
    ...hits(VCSL, `${MEMB}/Tom 1/Stick`, { 'tom-high': [['TomH_HitS_v4_rr1_Mid', 0.8], ['TomH_HitS_v4_rr2_Mid', 0.8]] }),
    ...hits(VCSL, `${MEMB}/Tom 2/Stick`, { 'tom-low': [['TomL_HitS_v4_rr1_Mid', 0.8], ['TomL_HitS_v4_rr2_Mid', 0.8]] }),
    ...hits(VCSL, `${IDIO}/Suspended Cymbal 1`, { crash: [['susCymb1_hit_fff1', 0.9, { seconds: 3.5 }], ['susCymb1_hit_f1', 0.55, { seconds: 3 }]], ride: [['susCymb1_hit_stick_mp1', 0.5, { seconds: 2.2 }], ['susCymb1_hit_stick_f1', 0.9, { seconds: 2.2 }]], 'ride-bell': [['susCymb1_hit_bell_mf1', 0.7, { seconds: 2 }]] }),
  ] },
  'orchestra-percussion': { kind: 'struck', seconds: 3, zones: [
    ...hits(VCSL, `${MEMB}/Bass Drum 2`, { 'bass-drum': [['bassdrum_hit_mf1', 0.5], ['bassdrum_hit_ff', 0.95]] }),
    ...hits(VSCO, 'VSCO 1 Percussion/drums/other/ethnic/giant', { taiko: [['sticks/EthnicLargeSticks_hit_mf_1', 0.4], ['sticks/EthnicLargeSticks_hit_mf_2', 0.4], ['sticks/EthnicLargeSticks_hit_f_1', 0.7], ['sticks/EthnicLargeSticks_hit_f_2', 0.7], ['sticks/EthnicLargeSticks_hit_fff_1', 0.98], ['mallet/EthnicLargeMallet_hit_ff_1', 0.98]] }),
    ...hits(VCSL, `${MEMB}/Snare Drum, Modern 1`, { snare: [['Snare2_HitSN_v5_rr1_Mid', 0.45], ['Snare2_HitSN_v5_rr2_Mid', 0.45], ['Snare2_HitSN_v7_rr1_Mid', 0.85], ['Snare2_HitSN_v7_rr2_Mid', 0.85]], 'snare-roll': [['Snare2_rollSN_v4_rr1_Mid', 0.7]] }),
    ...hits(VCSL, `${IDIO}/Clash Cymbals 1`, { crash: [['cymbal_crash1_ff2', 0.9, { seconds: 3.5 }], ['cymbal_crash1_mf1', 0.5]] }),
    ...hits(VCSL, `${IDIO}/Suspended Cymbal 1`, { 'cymbal-swell': [['susCymb1_cresc_2s', 0.7, { seconds: 5 }]] }),
    ...hits(VCSL, `${IDIO}/Gong 1`, { gong: [['gong_f', 0.8, { seconds: 6 }]] }),
    ...hits(VCSL, `${IDIO}/Mark Trees/Legacy`, { chimes: [['windchimes_asc1', 0.7, { seconds: 3.5 }]] }),
  ] },
  'hand-percussion': { kind: 'struck', seconds: 1.6, zones: [
    ...hits(VCSL, `${MEMB}/Conga`, {
      'conga-low': [['Tumba_HitN_v2_rr1_Sum', 0.45], ['Tumba_HitN_v4_rr1_Sum', 0.85], ['Tumba_HitN_v4_rr2_Sum', 0.85]],
      'conga-high': [['Quinto_HitN_v1_rr1_Sum', 0.45], ['Quinto_HitN_v3_rr1_Sum', 0.85], ['Quinto_HitN_v3_rr2_Sum', 0.85]],
      'conga-slap': [['Quinto_HitFM1_v2_rr1_Sum', 0.7], ['Quinto_HitFM1_v2_rr2_Sum', 0.7]],
    }),
    ...hits(VCSL, `${MEMB}/Bongos`, { 'bongo-high': [['BongoH_Hit1_v1_rr1_Mid', 0.45], ['BongoH_Hit1_v3_rr1_Mid', 0.85], ['BongoH_Hit1_v3_rr2_Mid', 0.85]], 'bongo-low': [['BongoL_Hit1_v1_rr1_Mid', 0.45], ['BongoL_Hit1_v3_rr1_Mid', 0.85], ['BongoL_Hit1_v3_rr2_Mid', 0.85]] }),
    ...hits(VCSL, `${IDIO}/Cajon`, { 'cajon-low': [['Cajon_hit1_mp_rr1', 0.45], ['Cajon_hit1_fff_rr1', 0.85], ['Cajon_hit1_fff_rr2', 0.85]], 'cajon-high': [['Cajon_hit3_mp_rr1', 0.45], ['Cajon_hit3_f_rr1', 0.85], ['Cajon_hit3_f_rr2', 0.85]] }),
    ...hits(VCSL, `${MEMB}/Darbuka`, { 'darbuka-low': [['Darbuka_1_hit_vl2_rr1', 0.8], ['Darbuka_1_hit_vl2_rr2', 0.8]], 'darbuka-high': [['Darbuka_4_hit_vl2_rr1', 0.8], ['Darbuka_4_hit_vl2_rr2', 0.8]] }),
    ...hits(VCSL, `${MEMB}/Frame Drum`, { 'frame-drum': [['HDrumL_Hit_v2_rr1_Sum', 0.45, { seconds: 2.2 }], ['HDrumL_Hit_v3_rr1_Sum', 0.85, { seconds: 2.2 }], ['HDrumL_Hit_v3_rr2_Sum', 0.85, { seconds: 2.2 }]] }),
    ...hits(VCSL, `${IDIO}/Shaker, Small`, { shaker: [['Mid_ShakerDouble_Down_rr1', 0.7], ['Mid_ShakerDouble_Up_rr1', 0.7], ['Mid_ShakerDouble_Down_rr2', 0.7], ['Mid_ShakerDouble_Up_rr2', 0.7]] }),
    ...hits(VCSL, `${IDIO}/Tambourine 1`, { tambourine: [['Tamb1_Hit_v1_rr1_Mid', 0.45], ['Tamb1_Hit_v2_rr1_Mid', 0.85]] }),
    ...hits(VCSL, `${IDIO}/Claves/Legacy`, { claves: [['claves_mf', 0.6], ['claves_mf_2', 0.6]] }),
    ...hits(VCSL, `${IDIO}/Claps`, { claps: [['Clap_rr1', 0.7], ['Clap_rr2', 0.7], ['Clap_rr3', 0.7]] }),
    ...hits(VCSL, `${IDIO}/Woodblock`, { woodblock: [['wood_click_f_rr1', 0.7], ['wood_click_f_rr2', 0.7]] }),
    ...hits(VCSL, `${IDIO}/Triangles`, { triangle: [['Triangle3_Hit_v1_rr1_Mid', 0.6, { seconds: 2.5 }]] }),
    ...hits(VCSL, `${IDIO}/Sleigh Bells`, { 'sleigh-bells': [['Sleighbells_Hit_rr1_Mid', 0.7], ['Sleighbells_Hit_rr2_Mid', 0.7]] }),
  ] },
}
