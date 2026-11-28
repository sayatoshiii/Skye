import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { writable } from "svelte/store";
import { embedPort, native } from "../misc/native";

const none = () => undefined;

export const LOCAL_SCREEN = "local:screen";
const webVoice = native && typeof RTCPeerConnection !== "undefined" && typeof navigator !== "undefined";
const linuxBridge = webVoice && /Linux/.test(navigator.userAgent);
const windowsBridge = (webVoice && /Windows/.test(navigator.userAgent)) || linuxBridge;
export const audioPickable = (native && typeof RTCPeerConnection === "undefined") || windowsBridge;

type Publisher = { publishTrack: (track: MediaStreamTrack, options: { source: string; name: string; dtx?: boolean; red?: boolean; forceStereo?: boolean }) => Promise<unknown>; unpublishTrack: (track: MediaStreamTrack) => Promise<unknown> };
let publisher: () => Publisher | undefined = none;
export const bridgePublisher = (find: () => Publisher | undefined) => void (publisher = find);

const WORKLET = `registerProcessor("skye-feed", class extends AudioWorkletProcessor {
  constructor() { super(); this.queue = []; this.port.onmessage = (event) => this.queue.push(event.data); this.head = 0; }
  process(_, outputs) {
    const [left, right] = outputs[0];
    for (let index = 0; index < left.length; index++) {
      while (this.queue.length && this.head >= this.queue[0].length) { this.queue.shift(); this.head = 0; }
      const chunk = this.queue[0];
      left[index] = chunk ? chunk[this.head] : 0;
      right[index] = chunk ? chunk[this.head + 1] : 0;
      this.head += chunk ? 2 : 0;
    }
    this.queue.length > 24 && this.queue.splice(0, this.queue.length - 6);
    return true;
  }
});`;

let bridge: { context: AudioContext; track: MediaStreamTrack } | null = null;

const releaseBridge = async () => {
  const current = bridge;
  bridge = null;
  await invoke("screen_audio_release").catch(none);
  current && (await publisher()?.unpublishTrack(current.track).catch(none), current.track.stop(), await current.context.close().catch(none));
};

const bridgeAudio = async (apps: string[]) => {
  await releaseBridge();
  if (!apps.length) return;
  const context = new AudioContext({ sampleRate: 48000 });
  const module = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
  await context.audioWorklet.addModule(module).finally(() => URL.revokeObjectURL(module));
  const feed = new AudioWorkletNode(context, "skye-feed", { numberOfInputs: 0, outputChannelCount: [2] });
  const sink = context.createMediaStreamDestination();
  feed.connect(sink);
  const track = sink.stream.getAudioTracks()[0];
  const channel = new Channel<ArrayBuffer>();
  channel.onmessage = (data) => feed.port.postMessage(new Float32Array(data), [data]);
  bridge = { context, track };
  await publisher()?.publishTrack(track, { source: "screen_share_audio", name: "screen-audio", dtx: false, red: false, forceStereo: true });
  await invoke("screen_audio_capture", { apps, channel });
};

export const screenShared = (track?: MediaStreamTrack) =>
  windowsBridge && (track ? !linuxBridge && (track.getSettings() as MediaTrackSettings & { displaySurface?: string }).displaySurface === "window" && pickAudio([]) : releaseBridge());

type Remote = { key: string; identity: string; source: "camera" | "screen"; live: boolean };


export class FrameTrack {
  readonly kind = "video";
  readonly mediaStreamTrack = { readyState: "live" as MediaStreamTrackState, addEventListener: none, removeEventListener: none, stop: none } as unknown as MediaStreamTrack;
  private views = new Map<HTMLMediaElement, HTMLCanvasElement>();
  private frame: ImageBitmap | null = null;
  private busy = false;

  constructor(readonly key: string) {
    const channel = new Channel<ArrayBuffer>();
    channel.onmessage = this.paint;
    invoke("screen_watch", { key, channel }).catch(none);
  }

  private paint = (data: ArrayBuffer) =>
    !this.busy &&
    ((this.busy = true),
    createImageBitmap(new Blob([data], { type: "image/jpeg" }))
      .then((image) => (this.frame?.close(), (this.frame = image), this.views.forEach(this.draw)))
      .catch(none)
      .finally(() => (this.busy = false)));

  private draw = (canvas: HTMLCanvasElement, element?: HTMLMediaElement) => {
    const image = this.frame;
    image && (canvas.width !== image.width || canvas.height !== image.height) && (Object.assign(canvas, { width: image.width, height: image.height }), element?.dispatchEvent(new Event("resize")));
    image && canvas.getContext("2d")?.drawImage(image, 0, 0);
  };

  attach = (element: HTMLMediaElement) => {
    const canvas = this.views.get(element) ?? Object.assign(document.createElement("canvas"), { className: element.className });
    canvas.setAttribute("aria-hidden", "true");
    element.style.display = "none";
    element.after(canvas);
    this.views.set(element, canvas);
    this.draw(canvas, element);
    return element;
  };

  detach = (element?: HTMLMediaElement) => {
    const targets = element ? [element] : [...this.views.keys()];
    targets.forEach((target) => (this.views.get(target)?.remove(), this.views.delete(target), (target.style.display = "")));
    return targets;
  };

  stop = () => (invoke("screen_unwatch", { key: this.key }).catch(none), this.detach(), this.frame?.close(), (this.frame = null), Object.assign(this.mediaStreamTrack, { readyState: "ended" }));
}

export type FramePublication = { trackSid: string; kind: "video"; source: "screen_share" | "camera"; track: FrameTrack; isMuted: boolean };

const publication = (key: string, source: "screen" | "camera"): FramePublication => ({ trackSid: key, kind: "video", source: source === "screen" ? "screen_share" : "camera", track: new FrameTrack(key), isMuted: false });

export const watchRemotes = (link: string, find: (identity: string) => { trackPublications: Map<string, unknown> } | undefined, changed: () => void): Promise<UnlistenFn> =>
  listen<Remote>(`screen:${link}`, ({ payload }) => {
    const owner = find(payload.identity);
    const previous = owner?.trackPublications.get(payload.key) as FramePublication | undefined;
    previous?.track.stop();
    owner?.trackPublications.delete(payload.key);
    payload.live && owner?.trackPublications.set(payload.key, publication(payload.key, payload.source));
    changed();
  });

export type AudioPicker = { apps: string[]; chosen: string[] };
export const audioPicker = writable<AudioPicker | null>(null);

export const pickAudio = async (chosen?: string[]) => {
  const current = chosen ?? (await invoke<{ apps: string[] } | null>("screen_sharing").catch(() => null))?.apps ?? [];
  const apps = await invoke<string[]>("screen_apps").catch(() => [] as string[]);
  audioPicker.set({ apps: [...new Set([...apps, ...current.filter((app) => app !== "*")])], chosen: current });
};

export const startScreen = async () => {
  const started = await invoke<{ window: boolean; apps: string[] }>("screen_start");
  started.window && pickAudio(started.apps);
  return publication(LOCAL_SCREEN, "screen");
};

export const stopScreen = () => (audioPicker.set(null), invoke("screen_stop").catch(none));

export const shareAudio = (apps: string[]) => (audioPicker.set(null), windowsBridge ? bridgeAudio(apps).catch(none) : invoke("screen_audio", { apps }).catch(none));

export type ShareMode = "smooth" | "text" | "custom";
export type ShareChoice = { surface: "screen" | "window"; mode: ShareMode; height: number; fps: number; apps: string[] };
export const sharePicker = writable<{ apps: string[] } | null>(null);
let answer: ((choice: ShareChoice | null) => void) | null = null;

export const askShare = async () => {
  const apps = linuxBridge ? await invoke<string[]>("screen_apps").catch(() => [] as string[]) : [];
  return new Promise<ShareChoice | null>((done) => (answer?.(null), (answer = done), sharePicker.set({ apps })));
};

export const answerShare = (choice: ShareChoice | null) => (sharePicker.set(null), answer?.(choice), (answer = null));

type Generator = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
declare const MediaStreamTrackGenerator: new (init: { kind: "video" }) => Generator;

const frames = async (reader: ReadableStreamDefaultReader<Uint8Array>, emit: (frame: Uint8Array, codedWidth: number, codedHeight: number) => void) => {
  const head = new Uint8Array(8);
  const size = new DataView(head.buffer);
  let body = new Uint8Array(0);
  let target = head;
  let filled = 0;
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    const chunk = read.value;
    for (let at = 0; at < chunk.length; ) {
      const take = Math.min(target.length - filled, chunk.length - at);
      target.set(chunk.subarray(at, at + take), filled);
      at += take;
      filled += take;
      if (filled < target.length) continue;
      const [width, height] = [size.getUint32(0, true), size.getUint32(4, true)];
      const length = width * height * 1.5;
      target === head ? (body.length !== length && (body = new Uint8Array(length)), (target = body)) : (emit(body, width, height), (target = head));
      filled = 0;
    }
  }
};

export const captureScreen = async (choice: ShareChoice) => {
  const fail = (error: unknown) => {
    throw Object.assign(new Error(String(error)), { name: String(error) === "cancelled" ? "AbortError" : "NotReadableError" });
  };
  await invoke("screen_video_capture", { window: choice.surface === "window", height: choice.height, fps: choice.fps }).catch(fail);
  const abort = new AbortController();
  const response = await fetch(`http://127.0.0.1:${await embedPort}/screen/live`, { signal: abort.signal, cache: "no-store" }).catch(fail);
  if (!response.ok || !response.body) return (invoke("screen_video_release").catch(none), fail(await response.text()));
  const track = new MediaStreamTrackGenerator({ kind: "video" });
  const writer = track.writable.getWriter();
  const halt = track.stop.bind(track);
  track.stop = () => (abort.abort(), invoke("screen_video_release").catch(none), halt());
  frames(response.body.getReader(), (frame, codedWidth, codedHeight) => writer.desiredSize! > 0 && writer.write(new VideoFrame(frame, { format: "I420", codedWidth, codedHeight, timestamp: Math.round(performance.now() * 1000) })).catch(none))
    .catch(none)
    .finally(() => track.readyState === "live" && (halt(), track.dispatchEvent(new Event("ended"))));
  return track;
};
