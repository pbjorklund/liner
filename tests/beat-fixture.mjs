// Deterministic test signals only. No player, audio device or song files.
export function random(seed = 1) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
}

function strike(signal, rate, at, voice, rng, samples = rate / 8) {
  const index = Math.round((at * rate) / 1000);
  for (let i = 0; i < samples && i + index < signal.length; i++) {
    const t = (i * 16000) / rate;
    if (voice === "low")
      signal[index + i] +=
        0.88 *
        Math.sin(t * (0.021 + 0.025 * Math.exp(-t / 300))) *
        Math.exp(-t / 740);
    else if (voice === "high")
      signal[index + i] +=
        (0.55 * rng() + 0.23 * Math.sin(t * 0.085)) * Math.exp(-t / 540);
    else signal[index + i] += 0.15 * rng() * Math.exp(-t / 90);
  }
}

// A quieter backbeat with no hats to mark the pulse. Loud kicks just
// before the beat compete with the true pulse, sometimes for several bars.
export function offbeatKicks(bpm, start, seed) {
  const rng = random(seed),
    step = 60000 / bpm;
  const signal = Float32Array.from(
    { length: Math.round((step * 96 + start) * 16) },
    () => rng() * 0.035,
  );
  const hit = (pos, voice) =>
    strike(signal, 16000, start + pos * step + rng() * 5, voice, rng, 1800);
  for (let j = 0; j < 96; j++) {
    if (j % 4 === 0 || (j % 2 === 0 && rng() < 0.35)) hit(j, "low");
    if (j % 2) hit(j, "high");
    if (rng() > 0.3) hit(j + 0.75, "low");
  }
  return signal;
}

// A backbeat and syncopated low transients under a changing subdivision.
// Time positions are absolute so a rounding error cannot accumulate.
function pattern(
  tempos,
  { bars = 8, start = 110, hats = [2], jitter = 0 },
  rng,
) {
  const events = [];
  let ms = start;
  for (const [section, bpm] of tempos.entries()) {
    const step = 60000 / bpm;
    const division = hats[section] ?? hats[0];
    for (let bar = 0; bar < bars; bar++) {
      const hit = (beat, voice) =>
        events.push([ms + beat * step + rng() * jitter, voice]);
      for (const at of [0, 1.5, 2.75]) hit(at, "low");
      for (const at of [1, 3]) hit(at, "high");
      for (let j = 0; j < division * 4; j++) hit(j / division, "air");
      ms += 4 * step;
    }
  }
  return { events, ms };
}

export function drums(tempos, options = {}) {
  const { rate = 16000, noise = 0 } = options;
  const rng = random();
  const { events, ms } = pattern(tempos, options, rng);
  const signal = new Float32Array(
    Math.ceil(((options.duration ?? ms) * rate) / 1000),
  );
  if (noise) for (let i = 0; i < signal.length; i++) signal[i] = noise * rng();
  for (const [at, voice] of events) strike(signal, rate, at, voice, rng);
  return signal;
}

export function wav(signal, rate = 16000) {
  const file = Buffer.alloc(44 + signal.length * 2);
  file.write("RIFF");
  file.writeUInt32LE(file.length - 8, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(2 * rate, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(file.length - 44, 40);
  for (let i = 0; i < signal.length; i++)
    file.writeInt16LE(
      Math.round(30000 * Math.min(1, Math.max(-1, signal[i]))),
      44 + i * 2,
    );
  return { name: "private-fixture.wav", mimeType: "audio/wav", buffer: file };
}
