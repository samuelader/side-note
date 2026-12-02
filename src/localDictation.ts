/* eslint-disable @typescript-eslint/no-var-requires -- mobile Obsidian has no Node runtime */
import type { ChildProcessWithoutNullStreams } from "child_process";

// Load desktop modules only when the gesture runs. The rest of SideNote also runs on mobile.
function localWhisper() {
    const fs: typeof import("fs") = require("fs");
    const os: typeof import("os") = require("os");
    const path: typeof import("path") = require("path");
    const cli = ["/opt/homebrew/bin/whisper-cli", "/usr/local/bin/whisper-cli"].find(file => fs.existsSync(file));
    const model = path.join(os.homedir(), "Library", "Application Support", "SideNote", "models", "ggml-base.en.bin");
    if (!cli || !fs.existsSync(model)) throw new Error("Install whisper.cpp and the English model to use local dictation. See the fork README for setup.");
    return { cli, model };
}

// Whisper reads mono 16 kHz PCM WAV from stdin. Audio stays in memory.
function encodeWav(samples: Float32Array): Buffer {
    const { Buffer }: typeof import("buffer") = require("buffer");
    const wav = Buffer.alloc(44 + samples.length * 2);
    wav.write("RIFF", 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write("WAVEfmt ", 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(16000, 24);
    wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write("data", 36);
    wav.writeUInt32LE(wav.length - 44, 40);
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
        const sample = Math.max(-1, Math.min(1, samples[i]));
        peak = Math.max(peak, Math.abs(sample));
        wav.writeInt16LE(Math.round(sample * 32767), 44 + 2 * i);
    }
    if (peak < 0.001) throw new Error("No speech was detected. Check your microphone and try again.");
    return wav;
}

export class LocalDictation {
    phase: "starting" | "recording" | "transcribing" = "starting";
    private recorder?: MediaRecorder;
    private child?: ChildProcessWithoutNullStreams;
    private cancelled = false;
    private limit?: number;

    constructor(private changed: () => void) {}

    async run(): Promise<string> {
        const { cli, model } = localWhisper();
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
        try {
            if (this.cancelled) return "";
            const recorder = this.recorder = new MediaRecorder(stream);
            const chunks: Blob[] = [];
            const recording = new Promise<Blob>((resolve, reject) => {
                recorder.ondataavailable = event => { chunks.push(event.data); };
                recorder.onerror = () => reject(new Error("Obsidian could not record audio."));
                recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
                recorder.start();
            });
            this.phase = "recording";
            this.limit = window.setTimeout(() => this.stop(), 5 * 60 * 1000);
            this.changed();
            const audio = await recording;
            if (this.cancelled) return "";
            this.stopTracks();
            this.phase = "transcribing";
            this.changed();
            const decoder = new OfflineAudioContext(1, 1, 16000);
            const decoded = await decoder.decodeAudioData(await audio.arrayBuffer());
            if (this.cancelled) return "";
            const wav = encodeWav(decoded.getChannelData(0));
            const { spawn }: typeof import("child_process") = require("child_process");
            const child = this.child = spawn(cli, ["-m", model, "-f", "-", "-otxt", "-of", "-", "-nt", "-np"], { stdio: "pipe" });
            const text = await new Promise<string>((resolve, reject) => {
                let output = "";
                child.stdout.setEncoding("utf8").on("data", data => { output += data; });
                child.stderr.resume();
                child.on("error", reject);
                child.stdin.on("error", reject);
                child.on("close", code => code === 0 ? resolve(output.trim()) : reject(new Error("Whisper could not transcribe this recording.")));
                child.stdin.end(wav);
            });
            if (!text) throw new Error("No speech was detected.");
            return text;
        } finally {
            stream.getTracks().forEach(track => track.stop());
            this.stopTracks();
            this.child = undefined;
        }
    }

    private stopTracks() {
        window.clearTimeout(this.limit);
        this.recorder?.stream.getTracks().forEach(track => track.stop());
    }

    stop() {
        if (this.recorder?.state === "recording") this.recorder.stop();
        this.stopTracks();
    }

    cancel() {
        this.cancelled = true;
        this.stop();
        this.child?.kill();
    }
}
