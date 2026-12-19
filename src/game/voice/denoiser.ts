/**
 * Enhanced noise suppression (#304): RNNoise (xiph, BSD-3-Clause) built
 * for WebAssembly and run in an AudioWorklet, from
 * @sapphi-red/web-noise-suppressor (MIT). Loaded on demand: this module is
 * imported dynamically (micProcessing.ts) only when someone turns it on,
 * and the worklet and the .wasm are separate files Vite copies to
 * assets/ (`?url`), fetched from this origin then; nobody else downloads
 * them.
 *
 * CSP: the worklet is a same-origin script (script-src 'self'; no blob:
 * URL) and compiling the WebAssembly needs script-src 'wasm-unsafe-eval'
 * (infra/site/cdn.tf).
 */
import {
  RnnoiseWorkletNode,
  loadRnnoise,
} from "@sapphi-red/web-noise-suppressor";
import workletUrl from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import wasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import simdUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";
import type { Denoiser } from "./micChain.ts";

/**
 * Fetch RNNoise (the SIMD build where WebAssembly SIMD works) and check it
 * compiles here. The worklet compiles it again on its own, but a failure
 * there (e.g. a CSP without 'wasm-unsafe-eval') is silent and would send
 * silence; compiling here first makes it fail now, so the browser's noise
 * suppression can stay on instead.
 */
export async function loadDenoiser(): Promise<Denoiser> {
  const wasmBinary = await loadRnnoise({ url: wasmUrl, simdUrl });
  await WebAssembly.compile(wasmBinary);
  const modules = new WeakMap<BaseAudioContext, Promise<void>>();
  return {
    prepare(context) {
      let added = modules.get(context);
      if (!added) {
        added = context.audioWorklet.addModule(workletUrl);
        modules.set(context, added);
        // a failure may be passing: try again next time
        added.catch(() => modules.delete(context));
      }
      return added;
    },
    createNode(context) {
      // the microphone is mono
      return new RnnoiseWorkletNode(context, { maxChannels: 1, wasmBinary });
    },
  };
}
