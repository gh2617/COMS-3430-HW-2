console.log("script.js loaded ");

const EPS = 0.0001;
const MAX_GAIN = 1.0;

// Default-ish limits for safety
const MAX_PEAK = 0.9;

// ---------- Audio globals ----------
let audioCtx = null;
let globalGain = null;
let waveform = "sine";

// Global LFO (one oscillator shared by all voices)
let lfoOsc = null;
let lfoGain = null;

// canonicalCode -> voice object
const activeVoices = {};

// ---------- DOM ----------
const startBtn = document.getElementById("startAudio");
const waveSel = document.getElementById("waveform");
const keyboardEl = document.getElementById("keyboard");

// Controls (new)
const modeSel = document.getElementById("mode");
const headroomEl = document.getElementById("headroom");
const headroomVal = document.getElementById("headroomVal");

const atkEl = document.getElementById("atk");
const decEl = document.getElementById("dec");
const susEl = document.getElementById("sus");
const relEl = document.getElementById("rel");
const atkVal = document.getElementById("atkVal");
const decVal = document.getElementById("decVal");
const susVal = document.getElementById("susVal");
const relVal = document.getElementById("relVal");

const partialsEl = document.getElementById("partials");
const falloffEl = document.getElementById("falloff");
const partialsVal = document.getElementById("partialsVal");
const falloffVal = document.getElementById("falloffVal");

const amFreqEl = document.getElementById("amFreq");
const amDepthEl = document.getElementById("amDepth");
const amFreqVal = document.getElementById("amFreqVal");
const amDepthVal = document.getElementById("amDepthVal");

const fmRatioEl = document.getElementById("fmRatio");
const fmIndexEl = document.getElementById("fmIndex");
const fmRatioVal = document.getElementById("fmRatioVal");
const fmIndexVal = document.getElementById("fmIndexVal");

const lfoOnEl = document.getElementById("lfoOn");
const lfoTargetEl = document.getElementById("lfoTarget");
const lfoRateEl = document.getElementById("lfoRate");
const lfoDepthEl = document.getElementById("lfoDepth");
const lfoRateVal = document.getElementById("lfoRateVal");
const lfoDepthVal = document.getElementById("lfoDepthVal");

const mixAddEl = document.getElementById("mixAdd");
const mixAMEl = document.getElementById("mixAM");
const mixFMEl = document.getElementById("mixFM");
const mixAddVal = document.getElementById("mixAddVal");
const mixAMVal = document.getElementById("mixAMVal");
const mixFMVal = document.getElementById("mixFMVal");

// ---------- Piano tutorial visuals ----------
let laneEl = null;

// Multi-bar visuals:
// - heldBars: the one currently-growing bar for each held key
// - bars: all bars on screen (including released ones floating away)
const heldBars = {}; // code -> barObj
const bars = [];     // barObj[]

const PX_PER_SEC_GROW = 220;
const PX_PER_SEC_FLOAT = 220;

// ---------- Synth parameters ----------
const synth = {
  mode: "basic",

  // poly headroom scaling (like you had, but now adjustable)
  headroom: 0.8,

  // ADSR
  attack: 0.01,
  decay: 0.08,
  sustain: 0.25,
  release: 0.12,

  // Additive
  partials: 3,
  falloff: 1.0, // amplitude ~ 1/(n^falloff)

  // AM
  amModFreq: 12.0,
  amDepth: 0.8, // 0..1

  // FM
  fmRatio: 2.0,
  fmIndex: 2.0, // modulation index

  // LFO
  lfoOn: true,
  lfoTarget: "vibrato", // vibrato|tremolo
  lfoRate: 5.0,
  lfoDepth: 20, // vibrato: cents, tremolo: percent (0..100)

  // Mix (used only in mix mode)
  mixAdd: 0.34,
  mixAM: 0.33,
  mixFM: 0.33,
};

// ---------- Note helpers ----------
function noteToMidi(note) {
  const m = note.match(/^([A-G])(#?)(-?\d+)$/);
  if (!m) throw new Error("Bad note: " + note);
  const [, letter, sharp, octStr] = m;
  const octave = parseInt(octStr, 10);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter];
  const semitone = base + (sharp ? 1 : 0);
  return (octave + 1) * 12 + semitone;
}

function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function noteToFreq(note) {
  return midiToFreq(noteToMidi(note));
}

function canonicalCode(code) {
  if (code === "IntlBackslash") return "Backslash";
  return code;
}

function clamp(x, lo, hi) {
  return Math.min(hi, Math.max(lo, x));
}

function clampFreq(freq) {
  if (!audioCtx) return freq;
  const nyquist = audioCtx.sampleRate / 2;
  const maxAllowed = nyquist * 0.49;
  return clamp(freq, 0, maxAllowed);
}

// cents -> hz deviation at base frequency
function centsToHzDeviation(baseFreq, cents) {
  // ratio = 2^(cents/1200)
  const ratio = Math.pow(2, cents / 1200);
  return Math.abs(baseFreq * (ratio - 1));
}

// ---------- Key mapping ----------
const keyMap = {
  // WHITE keys
  KeyA:      { note: "F3",  label: "A",  isBlack: false },
  KeyS:      { note: "G3",  label: "S",  isBlack: false },
  KeyD:      { note: "A3",  label: "D",  isBlack: false },
  KeyF:      { note: "B3",  label: "F",  isBlack: false },
  KeyG:      { note: "C4",  label: "G",  isBlack: false },
  KeyH:      { note: "D4",  label: "H",  isBlack: false },
  KeyJ:      { note: "E4",  label: "J",  isBlack: false },
  KeyK:      { note: "F4",  label: "K",  isBlack: false },
  KeyL:      { note: "G4",  label: "L",  isBlack: false },
  Semicolon: { note: "A4",  label: ";",  isBlack: false },
  Quote:     { note: "B4",  label: "'",  isBlack: false },
  Backslash: { note: "C5",  label: "\\", isBlack: false },
  IntlBackslash: { note: "C5", label: "\\", isBlack: false },

  // BLACK keys (row above)
  KeyW:        { note: "F#3", label: "W", isBlack: true },
  KeyE:        { note: "G#3", label: "E", isBlack: true },
  KeyR:        { note: "A#3", label: "R", isBlack: true },
  KeyY:        { note: "C#4", label: "Y", isBlack: true },
  KeyU:        { note: "D#4", label: "U", isBlack: true },
  KeyO:        { note: "F#4", label: "O", isBlack: true },
  KeyP:        { note: "G#4", label: "P", isBlack: true },
  BracketLeft: { note: "A#4", label: "[", isBlack: true },
};

const whiteOrder = [
  "KeyA","KeyS","KeyD","KeyF","KeyG","KeyH","KeyJ","KeyK","KeyL","Semicolon","Quote","Backslash"
];

const blackLayout = [
  { code: "KeyW", afterWhiteIndex: 0 },
  { code: "KeyE", afterWhiteIndex: 1 },
  { code: "KeyR", afterWhiteIndex: 2 },
  { code: "KeyY", afterWhiteIndex: 4 },
  { code: "KeyU", afterWhiteIndex: 5 },
  { code: "KeyO", afterWhiteIndex: 7 },
  { code: "KeyP", afterWhiteIndex: 8 },
  { code: "BracketLeft", afterWhiteIndex: 9 },
];

// ---------- UI ----------
function buildKeyboardUI() {
  keyboardEl.innerHTML = "";

  laneEl = document.createElement("div");
  laneEl.className = "lane";
  keyboardEl.appendChild(laneEl);

  const piano = document.createElement("div");
  piano.className = "piano";
  keyboardEl.appendChild(piano);

  const whiteRow = document.createElement("div");
  whiteRow.className = "whiteRow";
  piano.appendChild(whiteRow);

  const blackRow = document.createElement("div");
  blackRow.className = "blackRow";
  piano.appendChild(blackRow);

  whiteOrder.forEach((code) => {
    const meta = keyMap[code];
    const div = document.createElement("div");
    div.className = "whiteKey";
    div.dataset.code = code;
    div.innerHTML = `<div class="k">${meta.label}</div><div class="f">${meta.note}</div>`;
    whiteRow.appendChild(div);
  });

  blackLayout.forEach(({ code, afterWhiteIndex }) => {
    const meta = keyMap[code];
    const div = document.createElement("div");
    div.className = "blackKey";
    div.dataset.code = code;
    div.style.setProperty("--after", afterWhiteIndex);
    div.innerHTML = `<div class="k">${meta.label}</div><div class="f">${meta.note}</div>`;
    blackRow.appendChild(div);
  });
}

function highlightKey(code, pressed) {
  const c = canonicalCode(code);
  const el = keyboardEl.querySelector(`[data-code="${c}"]`);
  if (!el) return;
  el.classList.toggle("pressed", pressed);
}

// ---------- Audio ----------
function initAudio() {
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();

  globalGain = audioCtx.createGain();
  globalGain.gain.setValueAtTime(0.6, audioCtx.currentTime);
  globalGain.connect(audioCtx.destination);

  // Global LFO setup (shared)
  lfoOsc = audioCtx.createOscillator();
  lfoOsc.type = "sine";
  lfoOsc.frequency.setValueAtTime(synth.lfoRate, audioCtx.currentTime);

  lfoGain = audioCtx.createGain();
  lfoGain.gain.setValueAtTime(1.0, audioCtx.currentTime);

  // LFO signal is available at lfoGain output
  lfoOsc.connect(lfoGain);
  lfoOsc.start();
}

function updateVoiceGain() {
  if (!audioCtx) return;
  const n = Object.keys(activeVoices).length || 1;
  const target = clamp(synth.headroom / Math.sqrt(n), 0, MAX_GAIN);
  globalGain.gain.setValueAtTime(target, audioCtx.currentTime);
}

function applyADSR(gainParam) {
  const now = audioCtx.currentTime;

  const attack = clamp(synth.attack, 0.001, 5);
  const decay = clamp(synth.decay, 0.001, 5);
  const sustain = clamp(synth.sustain, EPS, 1.0);

  // Make sure we never exceed MAX_PEAK
  const peak = clamp(MAX_PEAK, EPS, 1.0);

  gainParam.cancelScheduledValues(now);
  gainParam.setValueAtTime(EPS, now);
  gainParam.linearRampToValueAtTime(peak, now + attack);
  gainParam.linearRampToValueAtTime(sustain, now + attack + decay);
}

function scheduleRelease(voice) {
  const now = audioCtx.currentTime;
  const release = clamp(synth.release, 0.01, 10);

  voice.env.gain.cancelScheduledValues(now);
  const current = clamp(voice.env.gain.value, EPS, 1.0);
  voice.env.gain.setValueAtTime(current, now);
  voice.env.gain.linearRampToValueAtTime(EPS, now + release);

  voice.releaseTimer = setTimeout(() => {
    voice.stopAll();
    delete activeVoices[voice.code];
    updateVoiceGain();
  }, (release + 0.05) * 1000);
}

function retriggerVoice(voice) {
  if (!audioCtx) return;
  if (voice.releaseTimer) {
    clearTimeout(voice.releaseTimer);
    voice.releaseTimer = null;
  }
  applyADSR(voice.env.gain);
}

// ------- LFO wiring per voice -------
function wireLFOForVoice(voice, baseFreq) {
  // Disconnect any prior LFO wiring for this voice
  try {
    if (voice._lfoConnections) {
      voice._lfoConnections.forEach((fn) => fn());
    }
  } catch (_) {}
  voice._lfoConnections = [];

  if (!audioCtx || !lfoGain) return;
  if (!synth.lfoOn) return;

  const now = audioCtx.currentTime;

  if (synth.lfoTarget === "vibrato") {
    // vibrato depth in cents -> Hz deviation (per voice)
    const cents = clamp(Number(synth.lfoDepth), 0, 200);
    const devHz = centsToHzDeviation(baseFreq, cents);

    if (!voice.pitchMod) {
      voice.pitchMod = audioCtx.createGain();
    }
    voice.pitchMod.gain.setValueAtTime(devHz, now);

    // Connect LFO -> pitchMod -> frequency param(s)
    lfoGain.connect(voice.pitchMod);
    voice._lfoConnections.push(() => {
      try { lfoGain.disconnect(voice.pitchMod); } catch (_) {}
    });

    // Connect pitchMod output to every "carrier" osc frequency we have registered
    (voice.carrierFreqParams || []).forEach((param) => {
      voice.pitchMod.connect(param);
      voice._lfoConnections.push(() => {
        try { voice.pitchMod.disconnect(param); } catch (_) {}
      });
    });
  } else {
    // tremolo depth in % (0..100)
    const depthPct = clamp(Number(synth.lfoDepth), 0, 100) / 100;

    if (!voice.tremoloGain) {
      voice.tremoloGain = audioCtx.createGain();
    }
    if (!voice.tremoloDepth) {
      voice.tremoloDepth = audioCtx.createGain();
    }

    // Base gain around 1 - depth/2, mod adds +/- depth/2
    voice.tremoloGain.gain.setValueAtTime(1 - depthPct / 2, now);
    voice.tremoloDepth.gain.setValueAtTime(depthPct / 2, now);

    lfoGain.connect(voice.tremoloDepth);
    voice._lfoConnections.push(() => {
      try { lfoGain.disconnect(voice.tremoloDepth); } catch (_) {}
    });

    voice.tremoloDepth.connect(voice.tremoloGain.gain);
    voice._lfoConnections.push(() => {
      try { voice.tremoloDepth.disconnect(voice.tremoloGain.gain); } catch (_) {}
    });
  }
}

// ---------- Voice builders ----------
function createBaseVoice(code, freq) {
  const now = audioCtx.currentTime;

  const env = audioCtx.createGain();
  env.gain.setValueAtTime(EPS, now);
  applyADSR(env.gain);

  // Optional tremolo stage, otherwise direct
  const post = audioCtx.createGain();
  post.gain.setValueAtTime(1.0, now);

  // route: env -> (tremoloGain?) -> post -> global
  env.connect(post).connect(globalGain);

  const voice = {
    code,
    env,
    post,
    releaseTimer: null,
    carrierOscs: [],        // for waveform updates
    carrierFreqParams: [],  // for LFO vibrato
    // lfo nodes
    tremoloGain: null,
    tremoloDepth: null,
    pitchMod: null,
    _lfoConnections: [],
    stopAll: () => {},
  };

  return voice;
}

function buildBasicVoice(code, freq) {
  const now = audioCtx.currentTime;
  const voice = createBaseVoice(code, freq);

  const osc = audioCtx.createOscillator();
  osc.type = waveform;
  osc.frequency.setValueAtTime(freq, now);

  osc.connect(voice.env);

  voice.carrierOscs.push(osc);
  voice.carrierFreqParams.push(osc.frequency);

  voice.stopAll = () => {
    try { osc.stop(); } catch (_) {}
    try { osc.disconnect(); } catch (_) {}
  };

  osc.start(now);

  // LFO hookup (vibrato or tremolo)
  if (synth.lfoOn) {
    if (synth.lfoTarget === "tremolo") {
      // Insert tremolo node into chain: env -> tremoloGain -> post -> global
      const t = audioCtx.createGain();
      t.gain.setValueAtTime(1.0, now);
      voice.tremoloGain = t;
      voice.env.disconnect();
      voice.env.connect(t);
      t.connect(voice.post);
      wireLFOForVoice(voice, freq);
    } else {
      wireLFOForVoice(voice, freq);
    }
  }

  return voice;
}

function normalizedPartialGains(partials, falloff) {
  const amps = [];
  let sum = 0;
  for (let i = 1; i <= partials; i++) {
    const a = 1 / Math.pow(i, falloff);
    amps.push(a);
    sum += a;
  }
  // normalize so sum=1 (then scale a bit for safety)
  const scale = sum > 0 ? (0.85 / sum) : 0;
  return amps.map((a) => a * scale);
}

function buildAdditiveVoice(code, freq) {
  const now = audioCtx.currentTime;
  const voice = createBaseVoice(code, freq);

  const n = Math.round(clamp(synth.partials, 3, 20));
  const fall = clamp(synth.falloff, 0.1, 4);
  const gains = normalizedPartialGains(n, fall);

  const oscs = [];
  const partialGains = [];

  for (let i = 1; i <= n; i++) {
    const o = audioCtx.createOscillator();
    o.type = waveform;
    o.frequency.setValueAtTime(clampFreq(freq * i), now);

    const g = audioCtx.createGain();
    g.gain.setValueAtTime(gains[i - 1], now);

    o.connect(g).connect(voice.env);
    o.start(now);

    oscs.push(o);
    partialGains.push(g);

    // Treat partials as "carriers" for waveform updates
    voice.carrierOscs.push(o);

    // For vibrato: it’s enough to modulate ONLY the fundamental for “complexity”
    // (still satisfies LFO requirement). We’ll attach LFO to the 1st partial only.
    if (i === 1) voice.carrierFreqParams.push(o.frequency);
  }

  voice.stopAll = () => {
    oscs.forEach((o) => { try { o.stop(); } catch (_) {} });
    oscs.forEach((o) => { try { o.disconnect(); } catch (_) {} });
    partialGains.forEach((g) => { try { g.disconnect(); } catch (_) {} });
  };

  // LFO hookup
  if (synth.lfoOn) {
    if (synth.lfoTarget === "tremolo") {
      const t = audioCtx.createGain();
      t.gain.setValueAtTime(1.0, now);
      voice.tremoloGain = t;
      voice.env.disconnect();
      voice.env.connect(t);
      t.connect(voice.post);
      wireLFOForVoice(voice, freq);
    } else {
      wireLFOForVoice(voice, freq);
    }
  }

  return voice;
}

function buildAMVoice(code, freq) {
  const now = audioCtx.currentTime;
  const voice = createBaseVoice(code, freq);

  const carrier = audioCtx.createOscillator();
  carrier.type = waveform;
  carrier.frequency.setValueAtTime(freq, now);

  const carrierGain = audioCtx.createGain();

  // AM: gain = base + depth*sin(mod)
  const depth = clamp(synth.amDepth, 0, 1);
  const base = clamp(1 - depth / 2, 0, 1);
  carrierGain.gain.setValueAtTime(base, now);

  // Modulator
  const mod = audioCtx.createOscillator();
  mod.type = "sine";
  mod.frequency.setValueAtTime(clampFreq(synth.amModFreq), now);

  const modGain = audioCtx.createGain();
  modGain.gain.setValueAtTime(depth / 2, now);

  mod.connect(modGain).connect(carrierGain.gain);

  carrier.connect(carrierGain).connect(voice.env);

  carrier.start(now);
  mod.start(now);

  voice.carrierOscs.push(carrier);
  voice.carrierFreqParams.push(carrier.frequency);

  voice.stopAll = () => {
    try { carrier.stop(); } catch (_) {}
    try { mod.stop(); } catch (_) {}
    try { carrier.disconnect(); } catch (_) {}
    try { mod.disconnect(); } catch (_) {}
    try { modGain.disconnect(); } catch (_) {}
    try { carrierGain.disconnect(); } catch (_) {}
  };

  // LFO hookup
  if (synth.lfoOn) {
    if (synth.lfoTarget === "tremolo") {
      const t = audioCtx.createGain();
      t.gain.setValueAtTime(1.0, now);
      voice.tremoloGain = t;
      voice.env.disconnect();
      voice.env.connect(t);
      t.connect(voice.post);
      wireLFOForVoice(voice, freq);
    } else {
      wireLFOForVoice(voice, freq);
    }
  }

  return voice;
}

function buildFMVoice(code, freq) {
  const now = audioCtx.currentTime;
  const voice = createBaseVoice(code, freq);

  const carrier = audioCtx.createOscillator();
  carrier.type = waveform;
  carrier.frequency.setValueAtTime(freq, now);

  const mod = audioCtx.createOscillator();
  mod.type = "sine";

  const ratio = clamp(synth.fmRatio, 0.01, 40);
  const modFreq = clampFreq(freq * ratio);
  mod.frequency.setValueAtTime(modFreq, now);

  // deviation = index * modFreq
  const index = clamp(synth.fmIndex, 0, 100);
  const deviation = clampFreq(index * modFreq);

  const fmGain = audioCtx.createGain();
  fmGain.gain.setValueAtTime(deviation, now);

  mod.connect(fmGain).connect(carrier.frequency);
  carrier.connect(voice.env);

  carrier.start(now);
  mod.start(now);

  voice.carrierOscs.push(carrier);
  voice.carrierFreqParams.push(carrier.frequency);

  voice.stopAll = () => {
    try { carrier.stop(); } catch (_) {}
    try { mod.stop(); } catch (_) {}
    try { carrier.disconnect(); } catch (_) {}
    try { mod.disconnect(); } catch (_) {}
    try { fmGain.disconnect(); } catch (_) {}
  };

  // LFO hookup
  if (synth.lfoOn) {
    if (synth.lfoTarget === "tremolo") {
      const t = audioCtx.createGain();
      t.gain.setValueAtTime(1.0, now);
      voice.tremoloGain = t;
      voice.env.disconnect();
      voice.env.connect(t);
      t.connect(voice.post);
      wireLFOForVoice(voice, freq);
    } else {
      wireLFOForVoice(voice, freq);
    }
  }

  return voice;
}

function buildMixVoice(code, freq) {
  const now = audioCtx.currentTime;
  const voice = createBaseVoice(code, freq);

  // Submix gains feeding the single envelope (same envelope shaping everything)
  const addBus = audioCtx.createGain();
  const amBus = audioCtx.createGain();
  const fmBus = audioCtx.createGain();

  // normalize mix so it doesn't clip
  const a = clamp(synth.mixAdd, 0, 1);
  const m = clamp(synth.mixAM, 0, 1);
  const f = clamp(synth.mixFM, 0, 1);
  const sum = a + m + f || 1;

  addBus.gain.setValueAtTime(a / sum, now);
  amBus.gain.setValueAtTime(m / sum, now);
  fmBus.gain.setValueAtTime(f / sum, now);

  addBus.connect(voice.env);
  amBus.connect(voice.env);
  fmBus.connect(voice.env);

  // Build three engines and connect into buses
  const addV = buildAdditiveVoice(code + "_add", freq);
  const amV = buildAMVoice(code + "_am", freq);
  const fmV = buildFMVoice(code + "_fm", freq);

  // Rewire: their env outputs currently go to global—so we need a small trick:
  // We'll "tap" their oscillators into our buses by creating new gain nodes before their env.
  // To keep this simple + stable, we rebuild lightweight internal engines here instead:

  // --- Additive internal ---
  const n = Math.round(clamp(synth.partials, 3, 20));
  const fall = clamp(synth.falloff, 0.1, 4);
  const gains = normalizedPartialGains(n, fall);
  const addOs = [];
  for (let i = 1; i <= n; i++) {
    const o = audioCtx.createOscillator();
    o.type = waveform;
    o.frequency.setValueAtTime(clampFreq(freq * i), now);
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(gains[i - 1], now);
    o.connect(g).connect(addBus);
    o.start(now);
    addOs.push(o);
    voice.carrierOscs.push(o);
    if (i === 1) voice.carrierFreqParams.push(o.frequency);
  }

  // --- AM internal ---
  const carrier = audioCtx.createOscillator();
  carrier.type = waveform;
  carrier.frequency.setValueAtTime(freq, now);

  const carrierGain = audioCtx.createGain();
  const depth = clamp(synth.amDepth, 0, 1);
  const base = clamp(1 - depth / 2, 0, 1);
  carrierGain.gain.setValueAtTime(base, now);

  const mod = audioCtx.createOscillator();
  mod.type = "sine";
  mod.frequency.setValueAtTime(clampFreq(synth.amModFreq), now);

  const modGain = audioCtx.createGain();
  modGain.gain.setValueAtTime(depth / 2, now);
  mod.connect(modGain).connect(carrierGain.gain);

  carrier.connect(carrierGain).connect(amBus);
  carrier.start(now);
  mod.start(now);

  voice.carrierOscs.push(carrier);
  voice.carrierFreqParams.push(carrier.frequency);

  // --- FM internal ---
  const c2 = audioCtx.createOscillator();
  c2.type = waveform;
  c2.frequency.setValueAtTime(freq, now);

  const m2 = audioCtx.createOscillator();
  m2.type = "sine";
  const ratio = clamp(synth.fmRatio, 0.01, 40);
  const modFreq = clampFreq(freq * ratio);
  m2.frequency.setValueAtTime(modFreq, now);

  const index = clamp(synth.fmIndex, 0, 100);
  const deviation = clampFreq(index * modFreq);

  const fmGain = audioCtx.createGain();
  fmGain.gain.setValueAtTime(deviation, now);

  m2.connect(fmGain).connect(c2.frequency);
  c2.connect(fmBus);
  c2.start(now);
  m2.start(now);

  voice.carrierOscs.push(c2);
  voice.carrierFreqParams.push(c2.frequency);

  // Stop everything we created here
  voice.stopAll = () => {
    addOs.forEach((o) => { try { o.stop(); } catch (_) {} });
    try { carrier.stop(); } catch (_) {}
    try { mod.stop(); } catch (_) {}
    try { c2.stop(); } catch (_) {}
    try { m2.stop(); } catch (_) {}

    try { addBus.disconnect(); } catch (_) {}
    try { amBus.disconnect(); } catch (_) {}
    try { fmBus.disconnect(); } catch (_) {}
    try { carrierGain.disconnect(); } catch (_) {}
    try { modGain.disconnect(); } catch (_) {}
    try { fmGain.disconnect(); } catch (_) {}
  };

  // We created extra voices above (addV/amV/fmV) only as “helpers”; stop them immediately
  // so they don't leak (they were started inside their builder).
  try { addV.stopAll(); } catch (_) {}
  try { amV.stopAll(); } catch (_) {}
  try { fmV.stopAll(); } catch (_) {}

  // LFO hookup
  if (synth.lfoOn) {
    if (synth.lfoTarget === "tremolo") {
      const t = audioCtx.createGain();
      t.gain.setValueAtTime(1.0, now);
      voice.tremoloGain = t;
      voice.env.disconnect();
      voice.env.connect(t);
      t.connect(voice.post);
      wireLFOForVoice(voice, freq);
    } else {
      wireLFOForVoice(voice, freq);
    }
  }

  return voice;
}

function makeVoice(code, freq) {
  const mode = synth.mode;

  if (mode === "additive") return buildAdditiveVoice(code, freq);
  if (mode === "am") return buildAMVoice(code, freq);
  if (mode === "fm") return buildFMVoice(code, freq);
  if (mode === "mix") return buildMixVoice(code, freq);
  return buildBasicVoice(code, freq);
}

// ---------- Keyboard playback ----------
function playNote(code) {
  const c = canonicalCode(code);
  const meta = keyMap[code] || keyMap[c];
  if (!meta) return;
  if (!audioCtx || audioCtx.state !== "running") return;

  if (activeVoices[c]) {
    retriggerVoice(activeVoices[c]);
    return;
  }

  const freq = clampFreq(noteToFreq(meta.note));
  const voice = makeVoice(c, freq);

  activeVoices[c] = voice;
  updateVoiceGain();
}

function releaseNote(code) {
  const c = canonicalCode(code);
  const voice = activeVoices[c];
  if (!voice || !audioCtx) return;

  if (voice.releaseTimer) {
    clearTimeout(voice.releaseTimer);
    voice.releaseTimer = null;
  }

  scheduleRelease(voice);
}

// ---------- Visuals (bars) ----------
function getKeyRectInLane(code) {
  const c = canonicalCode(code);
  const keyEl = keyboardEl.querySelector(`[data-code="${c}"]`);
  if (!keyEl || !laneEl) return null;

  const keyRect = keyEl.getBoundingClientRect();
  const laneRect = laneEl.getBoundingClientRect();
  return { x: keyRect.left - laneRect.left, w: keyRect.width };
}

function barColorForCode(code) {
  const meta = keyMap[code] || keyMap[canonicalCode(code)];
  if (meta?.isBlack) return "rgba(80, 140, 255, 0.85)";
  return "rgba(160, 255, 120, 0.85)";
}

function visualNoteOn(code) {
  const c = canonicalCode(code);
  if (!laneEl || !audioCtx) return;

  // If already held, don't start another held bar
  if (heldBars[c]) return;

  const rect = getKeyRectInLane(code);
  if (!rect) return;

  const el = document.createElement("div");
  el.className = "note-bar";
  el.style.left = `${rect.x}px`;
  el.style.width = `${rect.w}px`;
  el.style.height = `0px`;
  el.style.background = barColorForCode(code);
  laneEl.appendChild(el);

  const bar = {
    code: c,
    el,
    startTime: audioCtx.currentTime,
    releasedTime: null,
    frozenHeight: 0,
  };

  bars.push(bar);
  heldBars[c] = bar;
}

function visualNoteOff(code) {
  const c = canonicalCode(code);
  const bar = heldBars[c];
  if (!bar || !audioCtx) return;

  const heldSec = audioCtx.currentTime - bar.startTime;
  bar.frozenHeight = Math.max(0, heldSec * PX_PER_SEC_GROW);
  bar.releasedTime = audioCtx.currentTime;
  bar.el.classList.add("released");

  delete heldBars[c];
}

function visualsAllOff() {
  if (!audioCtx) {
    for (let i = bars.length - 1; i >= 0; i--) {
      bars[i].el.remove();
      bars.splice(i, 1);
    }
    for (const k of Object.keys(heldBars)) delete heldBars[k];
    return;
  }

  for (const c of Object.keys(heldBars)) {
    visualNoteOff(c);
  }
}

function tickVisuals() {
  if (laneEl && audioCtx) {
    const now = audioCtx.currentTime;
    const laneH = laneEl.clientHeight;

    for (let i = bars.length - 1; i >= 0; i--) {
      const bar = bars[i];

      if (bar.releasedTime == null) {
        const h = Math.min(laneH + 80, (now - bar.startTime) * PX_PER_SEC_GROW);
        bar.el.style.height = `${h}px`;
        bar.el.style.transform = `translateY(0px)`;
      } else {
        const floatSec = now - bar.releasedTime;
        const dy = floatSec * PX_PER_SEC_FLOAT;

        bar.el.style.height = `${bar.frozenHeight}px`;
        bar.el.style.transform = `translateY(${-dy}px)`;

        const PAD = 30;
        if (dy > laneH + PAD) {
          bar.el.remove();
          bars.splice(i, 1);
        }
      }
    }
  }

  requestAnimationFrame(tickVisuals);
}

// ---------- Panic / All notes off ----------
function allNotesOff() {
  if (!audioCtx) return;

  for (const c of Object.keys(activeVoices)) {
    const v = activeVoices[c];
    if (v.releaseTimer) clearTimeout(v.releaseTimer);
    try { v.stopAll(); } catch (_) {}
    delete activeVoices[c];
    highlightKey(c, false);
  }

  updateVoiceGain();
  visualsAllOff();
}

window.addEventListener("blur", allNotesOff);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) allNotesOff();
});

// ---------- Controls wiring ----------
function setValText(el, txt) {
  if (!el) return;
  el.textContent = txt;
}

function hookRange(rangeEl, valEl, fmt, onChange) {
  const update = () => {
    const v = Number(rangeEl.value);
    setValText(valEl, fmt(v));
    onChange(v);
  };
  rangeEl.addEventListener("input", update);
  update();
}

function hookCheckbox(cbEl, onChange) {
  const update = () => onChange(!!cbEl.checked);
  cbEl.addEventListener("change", update);
  update();
}

function hookSelect(selEl, onChange) {
  const update = () => onChange(selEl.value);
  selEl.addEventListener("change", update);
  update();
}

function rewireLFOAllVoices() {
  if (!audioCtx) return;
  lfoOsc.frequency.setValueAtTime(synth.lfoRate, audioCtx.currentTime);

  // Re-wire for every active voice (so changes apply while holding notes)
  for (const c of Object.keys(activeVoices)) {
    const v = activeVoices[c];
    // Best estimate of base frequency: use first carrierFreqParam's current value
    const base = v?.carrierFreqParams?.[0]?.value || 440;
    wireLFOForVoice(v, base);
  }
}

hookSelect(modeSel, (v) => (synth.mode = v));

hookRange(headroomEl, headroomVal, (v) => v.toFixed(2), (v) => {
  synth.headroom = v;
  updateVoiceGain();
});

hookRange(atkEl, atkVal, (v) => v.toFixed(3), (v) => (synth.attack = v));
hookRange(decEl, decVal, (v) => v.toFixed(3), (v) => (synth.decay = v));
hookRange(susEl, susVal, (v) => v.toFixed(2), (v) => (synth.sustain = v));
hookRange(relEl, relVal, (v) => v.toFixed(2), (v) => (synth.release = v));

hookRange(partialsEl, partialsVal, (v) => String(Math.round(v)), (v) => (synth.partials = Math.round(v)));
hookRange(falloffEl, falloffVal, (v) => v.toFixed(2), (v) => (synth.falloff = v));

hookRange(amFreqEl, amFreqVal, (v) => v.toFixed(1), (v) => (synth.amModFreq = v));
hookRange(amDepthEl, amDepthVal, (v) => v.toFixed(2), (v) => (synth.amDepth = v));

hookRange(fmRatioEl, fmRatioVal, (v) => v.toFixed(2), (v) => (synth.fmRatio = v));
hookRange(fmIndexEl, fmIndexVal, (v) => v.toFixed(1), (v) => (synth.fmIndex = v));

hookCheckbox(lfoOnEl, (v) => {
  synth.lfoOn = v;
  rewireLFOAllVoices();
});
hookSelect(lfoTargetEl, (v) => {
  synth.lfoTarget = v;
  rewireLFOAllVoices();
});
hookRange(lfoRateEl, lfoRateVal, (v) => v.toFixed(1), (v) => {
  synth.lfoRate = v;
  rewireLFOAllVoices();
});
hookRange(lfoDepthEl, lfoDepthVal, (v) => String(Math.round(v)), (v) => {
  synth.lfoDepth = Math.round(v);
  rewireLFOAllVoices();
});

hookRange(mixAddEl, mixAddVal, (v) => v.toFixed(2), (v) => (synth.mixAdd = v));
hookRange(mixAMEl, mixAMVal, (v) => v.toFixed(2), (v) => (synth.mixAM = v));
hookRange(mixFMEl, mixFMVal, (v) => v.toFixed(2), (v) => (synth.mixFM = v));

// Waveform updates for held notes
waveSel.addEventListener("change", (e) => {
  waveform = e.target.value;
  for (const c of Object.keys(activeVoices)) {
    const v = activeVoices[c];
    (v.carrierOscs || []).forEach((osc) => {
      try { osc.type = waveform; } catch (_) {}
    });
  }
});

// ---------- Start audio ----------
startBtn.addEventListener("click", async () => {
  if (!audioCtx) initAudio();
  await audioCtx.resume();

  // tiny beep
  const now = audioCtx.currentTime;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(EPS, now);
  g.gain.linearRampToValueAtTime(0.05, now + 0.01);
  g.gain.linearRampToValueAtTime(EPS, now + 0.11);
  o.frequency.setValueAtTime(clampFreq(440), now);
  o.connect(g).connect(audioCtx.destination);
  o.start(now);
  setTimeout(() => { try { o.stop(); } catch (_) {} }, 140);

  startBtn.textContent = "Audio Started";
  startBtn.disabled = true;

  // Make sure LFO rate is set from UI
  if (lfoOsc) lfoOsc.frequency.setValueAtTime(synth.lfoRate, audioCtx.currentTime);
});

// ---------- Keyboard listeners ----------
window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  const code = e.code;
  if (!keyMap[code] && !keyMap[canonicalCode(code)]) return;
  if (!audioCtx) return;

  playNote(code);
  visualNoteOn(code);
  highlightKey(code, true);
});

window.addEventListener("keyup", (e) => {
  const code = e.code;
  if (!keyMap[code] && !keyMap[canonicalCode(code)]) return;
  if (!audioCtx) return;

  releaseNote(code);
  visualNoteOff(code);
  highlightKey(code, false);
});

// Build UI on load, THEN start visuals loop
buildKeyboardUI();
requestAnimationFrame(tickVisuals);