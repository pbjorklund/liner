import { detectBeats } from "./audioBeat.ts";
import type { Grid } from "./barGrid.ts";

export type BeatRequest = { channels: Float32Array[]; guide: Grid };

// One recording per worker. Only the proposed grid and fit statistics
// cross back into the reader. Terminating the worker releases the PCM.
self.onmessage = ({ data }: MessageEvent<BeatRequest>) => {
  self.postMessage(detectBeats(data.channels, data.guide));
};
