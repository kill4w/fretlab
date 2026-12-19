package com.fretlab.app;

import android.content.Context;
import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * App 内置的本地 HTTP 服务（只监听 127.0.0.1）：
 *   - 提供 assets/www 下的网页静态文件
 *   - 提供 /functions/v1/app/api/* 找谱爬虫接口（与站点 Edge Function 同路径，前端代码零改动）
 */
public final class LocalServer {

    private static final int[] PORTS = {8765, 8766, 8767, 8768, 8769, 8770};

    /** GitHub 仓库（用于 App 内检查更新） */
    public static final String GITHUB_OWNER = "kill4w";
    public static final String GITHUB_REPO = "fretlab";
    /** 备用更新源：自己发布的公开站点（国内可直连，杭州/国内 CDN），GitHub 连不上时自动切这里 */
    public static final String SITE_BASE = "https://fretlab-5gp9ak1rbxj.qoder.zone";

    public interface UpdateListener {
        void onUpdateReady();
    }

    private final Context appContext;
    private final AssetManager assets;
    private final UpdateListener updateListener;
    private String versionName = "1.9";
    private int versionCode = 10;
    private ServerSocket serverSocket;
    private Thread acceptThread;
    private ExecutorService pool;
    private volatile boolean running = false;
    private int port = 0;
    private final Map<String, JSONObject> sepJobs = new ConcurrentHashMap<>();

    public LocalServer(Context context, UpdateListener listener) {
        this.appContext = context.getApplicationContext();
        this.assets = appContext.getAssets();
        this.updateListener = listener;
        try {
            android.content.pm.PackageInfo pi = appContext.getPackageManager()
                    .getPackageInfo(appContext.getPackageName(), 0);
            this.versionName = pi.versionName == null ? this.versionName : pi.versionName;
            this.versionCode = pi.versionCode;
        } catch (Exception ignored) {
        }
    }

    public int start() throws Exception {
        Exception lastErr = null;
        for (int p : PORTS) {
            try {
                serverSocket = new ServerSocket(p, 32, InetAddress.getByName("127.0.0.1"));
                port = p;
                break;
            } catch (Exception e) {
                lastErr = e;
            }
        }
        if (serverSocket == null) throw lastErr != null ? lastErr : new Exception("no free port");
        running = true;
        pool = Executors.newCachedThreadPool();
        acceptThread = new Thread(new Runnable() {
            @Override
            public void run() {
                acceptLoop();
            }
        }, "fretlab-accept");
        acceptThread.start();
        return port;
    }

    public void stop() {
        running = false;
        try {
            if (serverSocket != null) serverSocket.close();
        } catch (Exception ignored) {
        }
        if (pool != null) pool.shutdownNow();
    }

    public int getPort() {
        return port;
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket socket = serverSocket.accept();
                pool.execute(new Runnable() {
                    @Override
                    public void run() {
                        handleClient(socket);
                    }
                });
            } catch (Exception e) {
                if (running && serverSocket != null && !serverSocket.isClosed()) continue;
                break;
            }
        }
    }

    /* ---------- 请求处理 ---------- */
    private static final class Req {
        String method;
        String target;
        String path;
        String query;
        byte[] body;
        int contentLength;
    }

    private void handleClient(Socket socket) {
        try {
            socket.setSoTimeout(30000);
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());
            String reqLine = readLine(in);
            if (reqLine == null || reqLine.isEmpty()) {
                socket.close();
                return;
            }
            // 读完请求头（记下 Content-Length，供 POST /api/separate 读二进制体）
            int contentLength = 0;
            while (true) {
                String line = readLine(in);
                if (line == null || line.isEmpty()) break;
                String low = line.toLowerCase(Locale.ROOT);
                if (low.startsWith("content-length:")) {
                    try {
                        contentLength = Integer.parseInt(line.substring(line.indexOf(':') + 1).trim());
                    } catch (Exception ignored) {
                    }
                }
            }
            Req req = new Req();
            req.contentLength = contentLength;
            String[] parts = reqLine.split(" ");
            if (parts.length < 2) {
                socket.close();
                return;
            }
            req.method = parts[0].toUpperCase(Locale.ROOT);
            req.target = parts[1];
            int qIdx = req.target.indexOf('?');
            if (qIdx >= 0) {
                req.path = req.target.substring(0, qIdx);
                req.query = req.target.substring(qIdx + 1);
            } else {
                req.path = req.target;
                req.query = "";
            }
            req.path = urlDecode(req.path);
            OutputStream out = socket.getOutputStream();
            boolean isSepPost = "POST".equals(req.method)
                    && ("/functions/v1/app/api/separate".equals(req.path) || "/functions/v1/app/api/separate-upload".equals(req.path));
            if (isSepPost) {
                if (contentLength > 16 * 1024 * 1024) {
                    sendJson(out, 413, new JSONObject().put("ok", false).put("message", "音频分片太大（每片最多 16MB）"), null);
                    out.flush();
                    socket.close();
                    return;
                }
                byte[] body = new byte[Math.max(0, contentLength)];
                int off = 0;
                while (off < contentLength) {
                    int n = in.read(body, off, contentLength - off);
                    if (n < 0) break;
                    off += n;
                }
                if (off < contentLength) {
                    sendJson(out, 400, new JSONObject().put("ok", false).put("message", "请求体不完整"), null);
                    out.flush();
                    socket.close();
                    return;
                }
                req.body = body;
                handleApi(out, req);
            } else if (!"GET".equals(req.method) && !"HEAD".equals(req.method)) {
                sendJson(out, 405, new JSONObject().put("ok", false).put("error", "method_not_allowed"), "GET");
            } else if (req.path.startsWith("/functions/v1/app")) {
                handleApi(out, req);
            } else if (req.path.startsWith("/__local/")) {
                handleLocal(out, req);
            } else {
                handleStatic(out, req);
            }
            out.flush();
            socket.close();
        } catch (Exception e) {
            try {
                socket.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') bos.write(c);
            if (bos.size() > 16384) break;
        }
        if (c == -1 && bos.size() == 0) return null;
        return new String(bos.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private static String urlDecode(String s) {
        try {
            return URLDecoder.decode(s, "UTF-8");
        } catch (Exception e) {
            return s;
        }
    }

    /* ---------- 查询参数 ---------- */
    private static String param(String query, String name) {
        if (query == null || query.isEmpty()) return "";
        String[] pairs = query.split("&");
        for (String p : pairs) {
            int i = p.indexOf('=');
            String k = i >= 0 ? p.substring(0, i) : p;
            if (name.equals(urlDecode(k))) {
                return i >= 0 ? urlDecode(p.substring(i + 1)) : "";
            }
        }
        return "";
    }

    /* ---------- /__local/*：App 缓存里的导入文件 ---------- */
    private void handleLocal(OutputStream out, Req req) throws Exception {
        if ("/__local/audio".equals(req.path)) {
            java.io.File f = new java.io.File(appContext.getCacheDir(), "import-audio.bin");
            if (!f.exists()) {
                sendText(out, 404, "text/plain; charset=utf-8", "not found");
                return;
            }
            byte[] data = new byte[(int) f.length()];
            java.io.FileInputStream fis = new java.io.FileInputStream(f);
            int off = 0;
            while (off < data.length) {
                int n = fis.read(data, off, data.length - off);
                if (n < 0) break;
                off += n;
            }
            fis.close();
            sendBytes(out, 200, "application/octet-stream", data, "no-store", "HEAD".equals(req.method));
            return;
        }
        if ("/__local/stem".equals(req.path)) {
            String id = param(req.query, "id");
            String name = param(req.query, "name");
            if (!id.matches("[a-z0-9]{4,40}") || !name.matches("[a-z]+")) {
                sendText(out, 400, "text/plain; charset=utf-8", "bad params");
                return;
            }
            File f = new File(new File(new File(appContext.getCacheDir(), "stems"), id), name + ".wav");
            if (!f.exists()) {
                sendText(out, 404, "text/plain; charset=utf-8", "not found");
                return;
            }
            byte[] data = new byte[(int) f.length()];
            FileInputStream fis = new FileInputStream(f);
            int off = 0;
            while (off < data.length) {
                int n = fis.read(data, off, data.length - off);
                if (n < 0) break;
                off += n;
            }
            fis.close();
            sendBytes(out, 200, "audio/wav", data, "no-store", "HEAD".equals(req.method));
            return;
        }
        sendText(out, 404, "text/plain; charset=utf-8", "not found");
    }

    /* ---------- 谱面导出所需的图片/文本代理不用变；分轨任务见 handleApi ---------- */

    /* ---------- 静态文件 ---------- */
    private void handleStatic(OutputStream out, Req req) throws Exception {
        String path = req.path;
        if (path.isEmpty() || "/".equals(path)) path = "/index.html";
        if (path.contains("..") || path.contains("\\")) {
            sendText(out, 404, "text/plain; charset=utf-8", "not found");
            return;
        }
        String mime = mimeOf(path);
        try {
            InputStream is = assets.open("www" + path);
            byte[] data = readAll(is);
            sendBytes(out, 200, mime, data, "no-store", "HEAD".equals(req.method));
        } catch (IOException e) {
            sendText(out, 404, "text/plain; charset=utf-8", "not found");
        }
    }

    private static String mimeOf(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (p.endsWith(".json")) return "application/json; charset=utf-8";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".ico")) return "image/x-icon";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".pdf")) return "application/pdf";
        return "application/octet-stream";
    }

    /* ---------- /functions/v1/app/* ---------- */
    private void handleApi(OutputStream out, Req req) throws Exception {
        String rel = req.path.substring("/functions/v1/app".length());
        if (rel.isEmpty()) rel = "/";
        try {
            if ("/api/health".equals(rel) || "/".equals(rel)) {
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("service", "fretlab-finder-app");
                o.put("time", isoNow());
                sendJson(out, 200, o, null);
                return;
            }
            if ("/api/search".equals(rel)) {
                String q = param(req.query, "q").trim();
                if (q.length() > 60) q = q.substring(0, 60);
                if (q.isEmpty()) {
                    sendJson(out, 400, new JSONObject().put("ok", false).put("error", "missing_query"), null);
                    return;
                }
                sendJson(out, 200, Crawler.handleSearch(q), null);
                return;
            }
            if ("/api/fetch".equals(rel)) {
                String target = param(req.query, "url").trim();
                if (!target.toLowerCase(Locale.ROOT).startsWith("http://") && !target.toLowerCase(Locale.ROOT).startsWith("https://")) {
                    sendJson(out, 400, new JSONObject().put("ok", false).put("error", "invalid_url"), null);
                    return;
                }
                if (target.length() > 500) {
                    sendJson(out, 400, new JSONObject().put("ok", false).put("error", "invalid_url"), null);
                    return;
                }
                sendJson(out, 200, Crawler.handleFetch(target), null);
                return;
            }
            if ("/api/image".equals(rel)) {
                String target = param(req.query, "url").trim();
                Crawler.HttpResult r = Crawler.handleImage(target);
                sendBytes(out, 200, Crawler.contentTypeOf(r), Crawler.bytesOf(r), "public, max-age=86400", "HEAD".equals(req.method));
                return;
            }
            if ("/api/app/version".equals(rel)) {
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("versionName", versionName);
                o.put("versionCode", versionCode);
                sendJson(out, 200, o, null);
                return;
            }
            if ("/api/app/update-check".equals(rel)) {
                String force = param(req.query, "source");
                JSONObject result = null;
                Exception ghErr = null;
                if (!"site".equals(force) && !GITHUB_OWNER.isEmpty() && !GITHUB_REPO.isEmpty()) {
                    try {
                        result = Crawler.checkGithubUpdate(GITHUB_OWNER, GITHUB_REPO, versionName);
                        result.put("source", "github");
                    } catch (Exception e) {
                        ghErr = e;
                    }
                }
                if (result == null) {
                    try {
                        result = Crawler.checkSiteUpdate(SITE_BASE, versionName);
                        if (ghErr != null) result.put("note", "GitHub 连不上，已改用备用更新源");
                    } catch (Exception e2) {
                        String msg = ghErr != null
                                ? "GitHub 和备用更新站点都连不上，请检查手机网络"
                                : "备用更新站点连不上，请检查手机网络";
                        JSONObject o = new JSONObject();
                        o.put("ok", false);
                        o.put("error", "update_check_failed");
                        o.put("message", msg);
                        sendJson(out, 502, o, null);
                        return;
                    }
                }
                sendJson(out, 200, result, null);
                return;
            }
            if ("/api/app/update-download".equals(rel)) {
                String target = param(req.query, "url").trim();
                java.io.File dest = new java.io.File(appContext.getCacheDir(), "update.apk");
                long size = Crawler.downloadUpdateApk(target, dest);
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("size", size);
                sendJson(out, 200, o, null);
                if (updateListener != null) updateListener.onUpdateReady();
                return;
            }
            if ("/api/separate-upload".equals(rel)) {
                if (!"POST".equals(req.method) || req.body == null) {
                    sendJson(out, 405, new JSONObject().put("ok", false).put("message", "请 POST 上传 PCM 分片"), "POST");
                    return;
                }
                String upId = param(req.query, "id");
                if (!upId.matches("[a-z0-9]{6,32}")) {
                    sendJson(out, 400, new JSONObject().put("ok", false).put("message", "上传 id 不合法"), null);
                    return;
                }
                File f = new File(appContext.getCacheDir(), "sep-in-" + upId + ".pcm");
                long cur = f.exists() ? f.length() : 0;
                if (cur + req.body.length > 260L * 1024 * 1024) {
                    sendJson(out, 413, new JSONObject().put("ok", false).put("message", "歌曲太长（上限约 6 分钟）"), null);
                    f.delete();
                    return;
                }
                java.io.FileOutputStream fos = new java.io.FileOutputStream(f, true);
                fos.write(req.body);
                fos.close();
                JSONObject o = new JSONObject();
                o.put("ok", true);
                o.put("bytes", cur + req.body.length);
                sendJson(out, 200, o, null);
                return;
            }
            if ("/api/separate".equals(rel)) {
                if (!"POST".equals(req.method)) {
                    sendJson(out, 405, new JSONObject().put("ok", false).put("message", "请用 POST"), "POST");
                    return;
                }
                String upId = param(req.query, "id");
                if (!upId.isEmpty()) {
                    if (!upId.matches("[a-z0-9]{6,32}")) {
                        sendJson(out, 400, new JSONObject().put("ok", false).put("message", "上传 id 不合法"), null);
                        return;
                    }
                    int frames2 = 0;
                    try {
                        frames2 = Integer.parseInt(param(req.query, "frames"));
                    } catch (Exception ignored) {
                    }
                    File pcmFile = new File(appContext.getCacheDir(), "sep-in-" + upId + ".pcm");
                    if (frames2 < 44100 || !pcmFile.exists() || pcmFile.length() < (long) frames2 * 8L) {
                        sendJson(out, 400, new JSONObject().put("ok", false).put("message", "上传的音频不完整，请重新分轨"), null);
                        return;
                    }
                    final String jobId2 = "s" + Long.toString(System.currentTimeMillis(), 36) + Integer.toString((int) (Math.random() * 1296), 36);
                    final JSONObject job2 = new JSONObject();
                    job2.put("ok", true);
                    job2.put("state", "running");
                    job2.put("progress", 0.0);
                    job2.put("message", "准备中…");
                    job2.put("chunks", Math.max(1, (int) Math.ceil((frames2 - 85995) / 257985.0)));
                    sepJobs.put(jobId2, job2);
                    if (sepJobs.size() > 6) {
                        for (String k : sepJobs.keySet()) {
                            if (!k.equals(jobId2)) {
                                sepJobs.remove(k);
                                if (sepJobs.size() <= 4) break;
                            }
                        }
                    }
                    final File pcmFinal = pcmFile;
                    final int framesFinal = frames2;
                    Thread t2 = new Thread(new Runnable() {
                        @Override
                        public void run() {
                            runSeparationJobFile(jobId2, job2, pcmFinal, framesFinal, upId);
                        }
                    }, "fretlab-sep");
                    t2.start();
                    sendJson(out, 200, new JSONObject().put("ok", true).put("jobId", jobId2), null);
                    return;
                }
                if (req.body == null) {
                    sendJson(out, 405, new JSONObject().put("ok", false).put("message", "请先上传 PCM（/api/separate-upload）再用 id 启动"), "POST");
                    return;
                }
                int sr = 44100;
                try {
                    sr = Integer.parseInt(param(req.query, "sr"));
                } catch (Exception ignored) {
                }
                if (sr != 44100) {
                    sendJson(out, 400, new JSONObject().put("ok", false).put("message", "只支持 44100Hz 输入"), null);
                    return;
                }
                int frames = req.body.length / 8; // 2 声道 × float32
                if (frames < 44100) { // 少于 1 秒
                    sendJson(out, 400, new JSONObject().put("ok", false).put("message", "音频片段太短（至少 1 秒）"), null);
                    return;
                }
                final float[] stereo = new float[frames * 2];
                ByteBuffer.wrap(req.body).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(stereo);
                final String jobId = "s" + Long.toString(System.currentTimeMillis(), 36) + Integer.toString((int) (Math.random() * 1296), 36);
                final JSONObject job = new JSONObject();
                job.put("ok", true);
                job.put("state", "running");
                job.put("progress", 0.0);
                job.put("message", "准备中…");
                job.put("chunks", Math.max(1, (int) Math.ceil((frames - 85995) / 257985.0)));
                sepJobs.put(jobId, job);
                if (sepJobs.size() > 6) {
                    for (String k : sepJobs.keySet()) {
                        if (!k.equals(jobId)) {
                            sepJobs.remove(k);
                            if (sepJobs.size() <= 4) break;
                        }
                    }
                }
                Thread t = new Thread(new Runnable() {
                    @Override
                    public void run() {
                        runSeparationJob(jobId, job, stereo, frames);
                    }
                }, "fretlab-sep");
                t.start();
                sendJson(out, 200, new JSONObject().put("ok", true).put("jobId", jobId), null);
                return;
            }
            if ("/api/separate-status".equals(rel)) {
                String id = param(req.query, "id");
                JSONObject job = sepJobs.get(id);
                if (job == null) {
                    sendJson(out, 404, new JSONObject().put("ok", false).put("message", "分轨任务不存在或已过期"), null);
                    return;
                }
                JSONObject copy;
                synchronized (job) {
                    copy = new JSONObject(job.toString());
                }
                sendJson(out, 200, copy, null);
                return;
            }
            sendJson(out, 404, new JSONObject().put("ok", false).put("error", "not_found"), null);
        } catch (Crawler.CrawlerError ce) {
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("error", ce.code);
            if (ce.getMessage() != null) o.put("message", ce.getMessage());
            sendJson(out, ce.status, o, null);
        } catch (Exception e) {
            String msg = e.getMessage() == null ? e.toString() : e.getMessage();
            if (msg.length() > 100) msg = msg.substring(0, 100);
            JSONObject o = new JSONObject();
            o.put("ok", false);
            o.put("error", "upstream_failed");
            o.put("message", msg);
            sendJson(out, 502, o, null);
        }
    }

    /* ---------- 分轨任务 ---------- */
    private void updateSepJob(JSONObject job, String state, float progress, String message, int chunks) {
        synchronized (job) {
            try {
                job.put("state", state);
                job.put("progress", Math.round(progress * 1000) / 1000.0);
                if (message != null) job.put("message", message);
                if (chunks > 0) job.put("chunks", chunks);
            } catch (Exception ignored) {
            }
        }
    }

    private void runSeparationJob(final String id, final JSONObject job, final float[] stereo, final int frames) {
        try {
            File model = StemSeparator.ensureModel(appContext, new StemSeparator.ProgressListener() {
                @Override
                public void onProgress(float progress, String message) {
                    updateSepJob(job, "running", progress * 0.2f, message, 0);
                }
            });
            File root = new File(appContext.getCacheDir(), "stems");
            File outDir = new File(root, id);
            // 只保留最新一次分轨结果，清理旧目录
            File[] olds = root.listFiles();
            if (olds != null) {
                for (File f : olds) {
                    if (f.isDirectory() && !f.getName().equals(id)) deleteDir(f);
                }
            }
            if (!outDir.exists()) outDir.mkdirs();
            StemSeparator.Result res = StemSeparator.separate(model, stereo, frames, outDir, new StemSeparator.ProgressListener() {
                @Override
                public void onProgress(float progress, String message) {
                    updateSepJob(job, "running", 0.2f + progress * 0.8f, message, 0);
                }
            });
            JSONArray arr = new JSONArray();
            for (String name : res.names) {
                JSONObject s = new JSONObject();
                s.put("id", name);
                s.put("url", "/__local/stem?id=" + id + "&name=" + name);
                s.put("seconds", res.seconds);
                arr.put(s);
            }
            synchronized (job) {
                job.put("state", "done");
                job.put("progress", 1.0);
                job.put("ms", res.ms);
                job.put("stems", arr);
                job.put("message", "分轨完成");
            }
        } catch (Exception e) {
            synchronized (job) {
                try {
                    job.put("state", "error");
                    job.put("message", e.getMessage() == null ? e.toString() : e.getMessage());
                } catch (Exception ignored) {
                }
            }
        }
    }

    /** 流式整首分轨任务：从上传的 PCM 文件边算边写 WAV，内存只占一个 7.8s chunk */
    private void runSeparationJobFile(final String id, final JSONObject job, final File pcmFile, final int frames, final String upId) {
        try {
            File model = StemSeparator.ensureModel(appContext, new StemSeparator.ProgressListener() {
                @Override
                public void onProgress(float progress, String message) {
                    updateSepJob(job, "running", progress * 0.2f, message, 0);
                }
            });
            File root = new File(appContext.getCacheDir(), "stems");
            File outDir = new File(root, id);
            File[] olds = root.listFiles();
            if (olds != null) {
                for (File f : olds) {
                    if (f.isDirectory() && !f.getName().equals(id)) deleteDir(f);
                }
            }
            if (!outDir.exists()) outDir.mkdirs();
            StemSeparator.Result res = StemSeparator.separateFromFile(model, pcmFile, frames, outDir, new StemSeparator.ProgressListener() {
                @Override
                public void onProgress(float progress, String message) {
                    updateSepJob(job, "running", 0.2f + progress * 0.8f, message, 0);
                }
            });
            JSONArray arr = new JSONArray();
            for (String name : res.names) {
                JSONObject s = new JSONObject();
                s.put("id", name);
                s.put("url", "/__local/stem?id=" + id + "&name=" + name);
                s.put("seconds", res.seconds);
                arr.put(s);
            }
            synchronized (job) {
                job.put("state", "done");
                job.put("progress", 1.0);
                job.put("ms", res.ms);
                job.put("stems", arr);
                job.put("message", "分轨完成");
            }
        } catch (Exception e) {
            synchronized (job) {
                try {
                    job.put("state", "error");
                    job.put("message", e.getMessage() == null ? e.toString() : e.getMessage());
                } catch (Exception ignored) {
                }
            }
        } finally {
            try { pcmFile.delete(); } catch (Exception ignored) { }
        }
    }

    private static void deleteDir(File dir) {
        File[] list = dir.listFiles();
        if (list != null) {
            for (File f : list) {
                if (f.isDirectory()) deleteDir(f); else f.delete();
            }
        }
        dir.delete();
    }

    private static String isoNow() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    /* ---------- 响应输出 ---------- */
    private static void sendJson(OutputStream out, int status, JSONObject obj, String extraAllow) throws IOException {
        byte[] body = obj.toString().getBytes(StandardCharsets.UTF_8);
        StringBuilder head = new StringBuilder();
        head.append("HTTP/1.1 ").append(status).append(' ').append(statusText(status)).append("\r\n");
        head.append("Content-Type: application/json; charset=utf-8\r\n");
        head.append("Content-Length: ").append(body.length).append("\r\n");
        head.append("Cache-Control: no-store\r\n");
        head.append("X-Content-Type-Options: nosniff\r\n");
        if (extraAllow != null) head.append("Allow: ").append(extraAllow).append("\r\n");
        head.append("Connection: close\r\n\r\n");
        out.write(head.toString().getBytes(StandardCharsets.ISO_8859_1));
        out.write(body);
    }

    private static void sendText(OutputStream out, int status, String mime, String text) throws IOException {
        sendBytes(out, status, mime, text.getBytes(StandardCharsets.UTF_8), "no-store", false);
    }

    private static void sendBytes(OutputStream out, int status, String mime, byte[] data, String cache, boolean headOnly) throws IOException {
        StringBuilder head = new StringBuilder();
        head.append("HTTP/1.1 ").append(status).append(' ').append(statusText(status)).append("\r\n");
        head.append("Content-Type: ").append(mime).append("\r\n");
        head.append("Content-Length: ").append(data.length).append("\r\n");
        head.append("Cache-Control: ").append(cache).append("\r\n");
        head.append("X-Content-Type-Options: nosniff\r\n");
        head.append("Connection: close\r\n\r\n");
        out.write(head.toString().getBytes(StandardCharsets.ISO_8859_1));
        if (!headOnly) out.write(data);
    }

    private static String statusText(int status) {
        switch (status) {
            case 200: return "OK";
            case 400: return "Bad Request";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 413: return "Payload Too Large";
            case 502: return "Bad Gateway";
            default: return "Status";
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        if (in == null) return new byte[0];
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
        in.close();
        return bos.toByteArray();
    }
}
