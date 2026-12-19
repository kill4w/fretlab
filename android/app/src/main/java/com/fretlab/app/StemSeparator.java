package com.fretlab.app;

import android.content.Context;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.FloatBuffer;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * 离线分轨：htdemucs_6s（ONNX，6 轨：drums/bass/other/vocals/guitar/piano）
 * 模型首次使用时下载到 App 外部文件目录（约 130MB），之后离线复用。
 * 推理规范：输入 mix [1,2,343980] float32（44.1k 立体声 7.8 秒一段），
 * 输出 stems [1,6,2,343980]，按 7.8s 分段 + 1/4 重叠交叉淡入淡出拼接。
 */
public final class StemSeparator {
    public interface ProgressListener {
        void onProgress(float progress, String message);
    }

    public static final String MODEL_NAME = "htdemucs_6s_fp16weights.onnx";
    public static final long MODEL_SIZE = 136428532L;
    public static final String[] STEMS = {"drums", "bass", "other", "vocals", "guitar", "piano"};

    private static final int SR = 44100;
    private static final int SEG = 343980;        // 7.8s @ 44.1k
    private static final int OVERLAP = SEG / 4;   // 85995
    private static final int STRIDE = SEG - OVERLAP; // 257985
    private static final String[] MODEL_URLS = {
            "https://fretlab-5gp9ak1rbxj.qoder.zone/models/" + MODEL_NAME,
            "https://hf-mirror.com/alekshandru/htdemucs-6s-onnx/resolve/main/" + MODEL_NAME,
            "https://huggingface.co/alekshandru/htdemucs-6s-onnx/resolve/main/" + MODEL_NAME,
    };

    private StemSeparator() {
    }

    public static final class Result {
        public final String[] names;
        public final long ms;
        public final float seconds;

        Result(String[] names, long ms, float seconds) {
            this.names = names;
            this.ms = ms;
            this.seconds = seconds;
        }
    }

    /* ---------- 模型文件位置与下载 ---------- */

    public static File modelTarget(Context ctx) {
        File ext = ctx.getExternalFilesDir(null);
        File dir = ext != null ? ext : ctx.getFilesDir();
        if (dir != null && !dir.exists()) dir.mkdirs();
        return new File(dir, MODEL_NAME);
    }

    public static File modelFile(Context ctx) {
        File ext = ctx.getExternalFilesDir(null);
        if (ext != null) {
            File f = new File(ext, MODEL_NAME);
            if (f.exists() && f.length() == MODEL_SIZE) return f;
        }
        File in = new File(ctx.getFilesDir(), MODEL_NAME);
        if (in.exists() && in.length() == MODEL_SIZE) return in;
        return null;
    }

    public static File ensureModel(Context ctx, ProgressListener cb) throws Exception {
        File f = modelFile(ctx);
        if (f != null) return f;
        File target = modelTarget(ctx);
        Exception last = null;
        for (String url : MODEL_URLS) {
            try {
                downloadResume(url, target, cb);
                if (target.exists() && target.length() == MODEL_SIZE) return target;
            } catch (Exception e) {
                last = e;
            }
        }
        throw last != null ? last : new Exception("分轨模型下载失败，请检查网络后重试");
    }

    private static void downloadResume(String url, File target, ProgressListener cb) throws Exception {
        int stalls = 0;
        for (int attempt = 0; attempt < 40; attempt++) {
            long before = target.exists() ? target.length() : 0;
            if (before == MODEL_SIZE) return;
            if (before > MODEL_SIZE) {
                target.delete();
                before = 0;
            }
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setInstanceFollowRedirects(true);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("User-Agent", "FretLab-App");
                conn.setRequestProperty("Accept", "*/*");
                if (before > 0) conn.setRequestProperty("Range", "bytes=" + before + "-");
                int code = conn.getResponseCode();
                if (code == 416) {
                    target.delete();
                    conn.disconnect();
                    continue;
                }
                if (code != 200 && code != 206) {
                    conn.disconnect();
                    throw new Exception("下载模型失败 HTTP " + code);
                }
                boolean append = before > 0 && code == 206;
                long have = append ? before : 0;
                InputStream in = conn.getInputStream();
                RandomAccessFile raf = new RandomAccessFile(target, "rw");
                raf.seek(have);
                byte[] buf = new byte[65536];
                long lastReport = 0;
                try {
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        raf.write(buf, 0, n);
                        have += n;
                        if (cb != null && System.currentTimeMillis() - lastReport > 400) {
                            lastReport = System.currentTimeMillis();
                            cb.onProgress(0.85f * have / MODEL_SIZE,
                                    "首次使用：正在下载分轨模型 " + (have / 1048576) + " / " + (MODEL_SIZE / 1048576) + " MB");
                        }
                    }
                } catch (Exception readErr) {
                    // 断线：保留已下载部分，外层循环用 Range 续传
                }
                try {
                    raf.close();
                } catch (Exception ignored) {
                }
                try {
                    in.close();
                } catch (Exception ignored) {
                }
                conn.disconnect();
                if (have == MODEL_SIZE) return;
                if (have > before) stalls = 0; else stalls++;
                if (stalls > 5) throw new Exception("模型下载反复中断，请检查网络后重试");
            } catch (Exception e) {
                if (conn != null) {
                    try {
                        conn.disconnect();
                    } catch (Exception ignored) {
                    }
                }
                if (e.getMessage() != null && e.getMessage().startsWith("下载模型失败 HTTP")) throw e;
                stalls++;
                if (stalls > 6) throw e;
                try {
                    Thread.sleep(1200);
                } catch (InterruptedException ignored) {
                }
            }
        }
        throw new Exception("模型下载超时，请检查网络后重试");
    }

    /* ---------- 推理 ---------- */

    /**
     * 流式整首分轨：输入 44.1k 立体声交错 float32 的 PCM 文件（frames*8 字节），
     * 按 7.8s 分块 + 1/4 重叠淡入淡出 OLA，边算边把 6 条轨写进 WAV（内存只占一个 chunk，与歌曲长度无关）。
     */
    public static Result separateFromFile(File model, File pcmFile, int frames, File outDir, ProgressListener cb) throws Exception {
        long t0 = System.currentTimeMillis();
        OrtEnvironment env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
        opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        opts.setIntraOpNumThreads(Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors())));
        try { opts.setCPUArenaAllocator(false); } catch (Exception ignored) { }
        try { opts.setMemoryPatternOptimization(false); } catch (Exception ignored) { }
        if (cb != null) cb.onProgress(0.02f, "正在加载分轨模型（约 130MB，首次较慢）…");
        OrtSession session;
        try {
            session = env.createSession(model.getAbsolutePath(), opts);
        } catch (Exception e) {
            throw new Exception("分轨模型加载失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()));
        }
        RandomAccessFile in = null;
        RandomAccessFile[] outs = new RandomAccessFile[6];
        try {
            if (!outDir.exists()) outDir.mkdirs();
            int nChunks = Math.max(1, (int) Math.ceil((frames - OVERLAP) / (double) STRIDE));
            float[] window = new float[SEG];
            for (int j = 0; j < SEG; j++) {
                float w = 1f;
                if (j < OVERLAP) w = j / (float) OVERLAP;
                else if (j >= SEG - OVERLAP) w = (SEG - 1 - j) / (float) OVERLAP;
                window[j] = w;
            }
            in = new RandomAccessFile(pcmFile, "r");
            byte[] header = wavHeader(frames);
            for (int s = 0; s < 6; s++) {
                outs[s] = new RandomAccessFile(new File(outDir, STEMS[s] + ".wav"), "rw");
                outs[s].setLength(0);
                outs[s].write(header);
            }
            float[][] tail = new float[12][OVERLAP];
            float[] inBuf = new float[2 * SEG];
            float[] interBuf = new float[2 * SEG];
            float[] outChunk = new float[12 * SEG];
            byte[] readBuf = new byte[2 * SEG * 4];
            float[] vL = new float[SEG];
            float[] vR = new float[SEG];
            byte[] outBuf = new byte[4 * 8192];
            for (int i = 0; i < nChunks; i++) {
                int start = i * STRIDE;
                int clen = Math.min(SEG, frames - start);
                if (clen <= 0) break;
                Arrays.fill(inBuf, 0f);
                int toRead = clen * 8;
                in.seek((long) start * 8L);
                int off = 0;
                while (off < toRead) {
                    int n = in.read(readBuf, off, toRead - off);
                    if (n < 0) break;
                    off += n;
                }
                int nf = off / 4;
                java.nio.ByteBuffer.wrap(readBuf, 0, off).order(java.nio.ByteOrder.LITTLE_ENDIAN)
                        .asFloatBuffer().get(interBuf, 0, nf);
                // PCM 是交错立体声 (L R L R …)，模型要通道优先 [L…L, R…R]
                for (int j = 0; j < nf / 2; j++) {
                    inBuf[j] = interBuf[j * 2];
                    inBuf[SEG + j] = interBuf[j * 2 + 1];
                }
                OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(inBuf), new long[]{1, 2, SEG});
                Map<String, OnnxTensor> inputs = new HashMap<>();
                inputs.put("mix", tensor);
                try (OrtSession.Result res = session.run(inputs)) {
                    Object o = res.get("stems").orElse(null);
                    if (!(o instanceof OnnxTensor)) throw new Exception("模型输出缺少 stems");
                    ((OnnxTensor) o).getFloatBuffer().get(outChunk);
                } finally {
                    tensor.close();
                }
                boolean firstChunk = (i == 0);
                boolean last = (i == nChunks - 1);
                int writeLen = last ? clen : STRIDE;
                for (int s = 0; s < 6; s++) {
                    for (int j = 0; j < writeLen; j++) {
                        float w = window[j];
                        // 首段开头与末段结尾没有相邻段做重叠补偿，用原权重归一化（不淡入/淡出，避免头尾被压低）
                        if (firstChunk && j < OVERLAP) w = 1f;
                        if (last && j >= SEG - OVERLAP) w = 1f;
                        float l = outChunk[(s * 2) * SEG + j] * w;
                        float r = outChunk[(s * 2 + 1) * SEG + j] * w;
                        if (i > 0 && j < OVERLAP) {
                            l += tail[s * 2][j];
                            r += tail[s * 2 + 1][j];
                        }
                        vL[j] = l;
                        vR[j] = r;
                    }
                    int p = 0;
                    for (int j = 0; j < writeLen; j++) {
                        int li = Math.round(Math.max(-1f, Math.min(1f, vL[j])) * 32767f);
                        int ri = Math.round(Math.max(-1f, Math.min(1f, vR[j])) * 32767f);
                        outBuf[p++] = (byte) (li & 0xff);
                        outBuf[p++] = (byte) ((li >> 8) & 0xff);
                        outBuf[p++] = (byte) (ri & 0xff);
                        outBuf[p++] = (byte) ((ri >> 8) & 0xff);
                        if (p >= outBuf.length - 4) {
                            outs[s].write(outBuf, 0, p);
                            p = 0;
                        }
                    }
                    if (p > 0) outs[s].write(outBuf, 0, p);
                }
                if (!last) {
                    for (int k = 0; k < 12; k++) {
                        for (int t = 0; t < OVERLAP; t++) tail[k][t] = outChunk[k * SEG + STRIDE + t] * window[STRIDE + t];
                    }
                }
                if (cb != null) {
                    cb.onProgress(0.04f + 0.92f * (i + 1) / nChunks,
                            "AI 分轨中：第 " + (i + 1) + " / " + nChunks + " 段（每段约 7.8 秒，请耐心等）");
                }
            }
            if (cb != null) cb.onProgress(1f, "分轨完成");
            return new Result(STEMS, System.currentTimeMillis() - t0, frames / (float) SR);
        } finally {
            try {
                if (in != null) in.close();
            } catch (Exception ignored) {
            }
            for (RandomAccessFile o : outs) {
                try {
                    if (o != null) o.close();
                } catch (Exception ignored) {
                }
            }
            try {
                session.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static byte[] wavHeader(int frames) {
        int dataLen = frames * 4;
        byte[] h = new byte[44];
        putStr(h, 0, "RIFF");
        putInt(h, 4, 36 + dataLen);
        putStr(h, 8, "WAVE");
        putStr(h, 12, "fmt ");
        putInt(h, 16, 16);
        putShort(h, 20, 1);
        putShort(h, 22, 2);
        putInt(h, 24, SR);
        putInt(h, 28, SR * 4);
        putShort(h, 32, 4);
        putShort(h, 34, 16);
        putStr(h, 36, "data");
        putInt(h, 40, dataLen);
        return h;
    }

    public static Result separate(File model, float[] stereo, int frames, File outDir, ProgressListener cb) throws Exception {
        long t0 = System.currentTimeMillis();
        OrtEnvironment env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
        opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        opts.setIntraOpNumThreads(Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors())));
        // 省内存：关掉 CPU Arena / MemoryPattern 缓存，推理完内存可及时还给系统（老手机不容易 OOM）
        try { opts.setCPUArenaAllocator(false); } catch (Exception ignored) { }
        try { opts.setMemoryPatternOptimization(false); } catch (Exception ignored) { }
        if (cb != null) cb.onProgress(0.02f, "正在加载分轨模型（约 130MB，首次较慢）…");
        OrtSession session;
        try {
            session = env.createSession(model.getAbsolutePath(), opts);
        } catch (Exception e) {
            throw new Exception("分轨模型加载失败：" + (e.getMessage() == null ? e.toString() : e.getMessage()));
        }
        try {
            int total = frames;
            int nChunks = Math.max(1, (int) Math.ceil((total - OVERLAP) / (double) STRIDE));
            float[] window = new float[SEG];
            for (int j = 0; j < SEG; j++) {
                float w = 1f;
                if (j < OVERLAP) w = j / (float) OVERLAP;
                else if (j >= SEG - OVERLAP) w = (SEG - 1 - j) / (float) OVERLAP;
                window[j] = w;
            }
            float[][] out = new float[12][];
            for (int k = 0; k < 12; k++) out[k] = new float[total];
            float[] weight = new float[total];
            float[] inBuf = new float[2 * SEG];
            float[] outChunk = new float[12 * SEG];
            for (int i = 0; i < nChunks; i++) {
                int start = i * STRIDE;
                int clen = Math.min(SEG, total - start);
                if (clen < 0) break;
                Arrays.fill(inBuf, 0f);
                for (int j = 0; j < clen; j++) {
                    inBuf[j] = stereo[(start + j) * 2];
                    inBuf[SEG + j] = stereo[(start + j) * 2 + 1];
                }
                OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(inBuf), new long[]{1, 2, SEG});
                Map<String, OnnxTensor> inputs = new HashMap<>();
                inputs.put("mix", tensor);
                try (OrtSession.Result res = session.run(inputs)) {
                    Object o = res.get("stems").orElse(null);
                    if (!(o instanceof OnnxTensor)) throw new Exception("模型输出缺少 stems");
                    FloatBuffer fb = ((OnnxTensor) o).getFloatBuffer();
                    fb.get(outChunk);
                } finally {
                    tensor.close();
                }
                for (int j = 0; j < clen; j++) {
                    float w = window[j];
                    weight[start + j] += w;
                    for (int k = 0; k < 12; k++) out[k][start + j] += outChunk[k * SEG + j] * w;
                }
                if (cb != null) {
                    cb.onProgress(0.04f + 0.92f * (i + 1) / nChunks,
                            "AI 分轨中：第 " + (i + 1) + " / " + nChunks + " 段（每段约 7.8 秒，请耐心等）");
                }
            }
            if (!outDir.exists()) outDir.mkdirs();
            for (int s = 0; s < 6; s++) {
                float[] L = out[s * 2];
                float[] R = out[s * 2 + 1];
                for (int j = 0; j < total; j++) {
                    float g = weight[j] > 1e-8f ? 1f / weight[j] : 0f;
                    L[j] *= g;
                    R[j] *= g;
                }
                writeWav(new File(outDir, STEMS[s] + ".wav"), L, R, total);
            }
            if (cb != null) cb.onProgress(1f, "分轨完成");
            return new Result(STEMS, System.currentTimeMillis() - t0, total / (float) SR);
        } finally {
            try {
                session.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static void writeWav(File file, float[] L, float[] R, int frames) throws Exception {
        int dataLen = frames * 4;
        BufferedOutputStream bos = new BufferedOutputStream(new FileOutputStream(file), 1 << 16);
        try {
            byte[] h = new byte[44];
            putStr(h, 0, "RIFF");
            putInt(h, 4, 36 + dataLen);
            putStr(h, 8, "WAVE");
            putStr(h, 12, "fmt ");
            putInt(h, 16, 16);
            putShort(h, 20, 1);
            putShort(h, 22, 2);
            putInt(h, 24, SR);
            putInt(h, 28, SR * 4);
            putShort(h, 32, 4);
            putShort(h, 34, 16);
            putStr(h, 36, "data");
            putInt(h, 40, dataLen);
            bos.write(h);
            byte[] buf = new byte[16384];
            int p = 0;
            for (int j = 0; j < frames; j++) {
                int l = Math.round(Math.max(-1f, Math.min(1f, L[j])) * 32767f);
                int r = Math.round(Math.max(-1f, Math.min(1f, R[j])) * 32767f);
                buf[p++] = (byte) (l & 0xff);
                buf[p++] = (byte) ((l >> 8) & 0xff);
                buf[p++] = (byte) (r & 0xff);
                buf[p++] = (byte) ((r >> 8) & 0xff);
                if (p >= buf.length - 4) {
                    bos.write(buf, 0, p);
                    p = 0;
                }
            }
            if (p > 0) bos.write(buf, 0, p);
        } finally {
            bos.close();
        }
    }

    private static void putStr(byte[] b, int off, String s) {
        for (int i = 0; i < s.length(); i++) b[off + i] = (byte) s.charAt(i);
    }

    private static void putInt(byte[] b, int off, int v) {
        b[off] = (byte) (v & 0xff);
        b[off + 1] = (byte) ((v >> 8) & 0xff);
        b[off + 2] = (byte) ((v >> 16) & 0xff);
        b[off + 3] = (byte) ((v >> 24) & 0xff);
    }

    private static void putShort(byte[] b, int off, int v) {
        b[off] = (byte) (v & 0xff);
        b[off + 1] = (byte) ((v >> 8) & 0xff);
    }
}
