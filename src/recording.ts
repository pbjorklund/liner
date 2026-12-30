import type { AudioMap } from "./audioBeat.ts";
import { sampleRate } from "./audioOnsets.ts";
import { measures, type Grid } from "./barGrid.ts";
import type { BeatRequest } from "./beatWorker.ts";

const tooLarge = "Choose a recording up to 64 MiB and 10 minutes long.";
const unsupported = "Can't read this recording. Try a WAV or MP3 file.";
const unavailable = "Can't analyze audio here. Set the beat by hand instead.";
const mismatch =
  "The lengths don't match. Choose the same version that's playing.";

function analyze(data: BeatRequest, signal: AbortSignal) {
  const worker = new Worker(new URL("./beatWorker.ts", import.meta.url), {
    type: "module",
  });
  let cancel: () => void;
  return new Promise<AudioMap | undefined>((resolve, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
    worker.onerror = worker.onmessageerror = () => reject(Error());
    worker.onmessage = (event: MessageEvent<AudioMap | undefined>) =>
      resolve(event.data);
    worker.postMessage(
      data,
      data.channels.map((c) => c.buffer),
    );
  }).finally(() => {
    signal.removeEventListener("abort", cancel);
    worker.terminate();
  });
}

// No media element, output device or audio session. The decoder owns the
// encoded bytes; move the resampled PCM into a disposable worker.
async function decode(file: File, signal: AbortSignal) {
  const bytes = await file.arrayBuffer();
  if (signal.aborted) return;
  const context = new OfflineAudioContext(1, 1, sampleRate);
  return context.decodeAudioData(bytes);
}

export async function recordingMap(
  file: File,
  guide: Grid,
  duration: number,
  signal: AbortSignal,
) {
  if (file.size > 64 * 1024 * 1024) return tooLarge;
  if (!file.size) return unsupported;
  if (
    typeof OfflineAudioContext === "undefined" ||
    typeof Worker === "undefined"
  )
    return unavailable;
  const audio = await decode(file, signal).catch(() => undefined);
  if (signal.aborted) return unavailable;
  if (!audio || audio.numberOfChannels > 2) return unsupported;
  if (audio.duration > 600) return tooLarge;
  // Some players publish only whole seconds. A larger discrepancy is
  // likely a different edit; matching length alone cannot prove identity.
  if (duration && Math.abs(1000 * audio.duration - duration) > 1000)
    return mismatch;
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
    audio.getChannelData(i),
  );
  try {
    const result = await analyze({ channels, guide }, signal);
    if (!result)
      return "No clear beat across the recording. Keep your map or mark the beat by hand.";
    measures(result.grid, duration, 0);
    return result;
  } catch {
    return unavailable;
  }
}
