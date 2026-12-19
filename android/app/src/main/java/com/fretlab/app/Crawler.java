package com.fretlab.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/**
 * 找谱爬虫：与站点 Edge Function（functions/handler.ts）同一套逻辑，搬到 App 内执行。
 * 只用 java.net / org.json，无第三方依赖。
 */
public final class Crawler {

    private static final String UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static final Pattern P_TITLE = Pattern.compile("<title>([^<]*)</title>");
    private static final Pattern P_META_DESC = Pattern.compile("<meta name=\"description\" content=\"([^\"]*)\"");
    private static final Pattern P_JS_STORE = Pattern.compile("class=\"js-store\"[^>]*data-content=\"([^\"]+)\"");
    private static final Pattern P_UG_CONTENT_FLAG = Pattern.compile("\\[(ch|tab|verse|intro|chorus|solo|bridge)", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_JITA_TITLE1 = Pattern.compile("<a[^>]*class=\"title\"[^>]*href=\"(/tab/\\d+/)\"[^>]*>([\\s\\S]*?)</a>");
    private static final Pattern P_JITA_TITLE2 = Pattern.compile("<a[^>]*href=\"(/tab/\\d+/)\"[^>]*class=\"title\"[^>]*>([\\s\\S]*?)</a>");
    private static final Pattern P_JITA_TYPE = Pattern.compile("(GTP谱|PDF谱|图片谱|和弦谱|文字谱|弹唱谱)");
    private static final Pattern P_JITA_TAG = Pattern.compile("<a[^>]*class=\"tag\"[^>]*>([\\s\\S]*?)</a>");
    private static final Pattern P_JITA_ANYTAB = Pattern.compile("<a[^>]*href=\"(/tab/\\d+/)\"[^>]*>([\\s\\S]*?)</a>");
    private static final Pattern P_JITA_IMG = Pattern.compile("<img[^>]*?(?:data-src|src)=\"(https?://att\\.jitashe\\.org/data/attachment/forum/[^\"]+)\"");
    private static final Pattern P_PRE = Pattern.compile("<pre[^>]*>([\\s\\S]*?)</pre>", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_FILE = Pattern.compile(">([^<>]+\\.(?:gp5|gp4|gp3|gpx|gtp|pdf))<", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_HEX_ENTITY = Pattern.compile("&#x([0-9a-fA-F]+);");
    private static final Pattern P_DEC_ENTITY = Pattern.compile("&#(\\d+);");
    private static final Pattern P_SCRIPT_STYLE = Pattern.compile("<(script|style)[^>]*>[\\s\\S]*?</\\1>", Pattern.CASE_INSENSITIVE);
    private static final Pattern P_TAGS = Pattern.compile("<[^>]*>");

    private Crawler() {}

    /* ---------- 错误类型 ---------- */
    public static final class CrawlerError extends Exception {
        public final String code;
        public final int status;

        public CrawlerError(String code, int status, String message) {
            super(message == null ? code : message);
            this.code = code;
            this.status = status;
        }
    }

    public static final class HttpResult {
        public int status;
        public String finalUrl;
        public String text;
        public byte[] bytes;
        public String contentType;
    }

    /* ============================================================
       基础工具
       ============================================================ */
    private static String enc(String s) throws Exception {
        return java.net.URLEncoder.encode(s, "UTF-8");
    }

    private static String safeMsg(Throwable err) {
        String m = String.valueOf(err.getMessage() == null ? err.toString() : err.getMessage());
        if (m.toLowerCase(Locale.ROOT).contains("abort") || m.toLowerCase(Locale.ROOT).contains("timeout")
                || m.toLowerCase(Locale.ROOT).contains("timed out")) {
            return "请求超时";
        }
        return m.length() > 100 ? m.substring(0, 100) : m;
    }

    private static String decodeNumeric(String s, boolean hex) {
        Matcher m = (hex ? P_HEX_ENTITY : P_DEC_ENTITY).matcher(s);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            try {
                int cp = hex ? Integer.parseInt(m.group(1), 16) : Integer.parseInt(m.group(1));
                m.appendReplacement(sb, Matcher.quoteReplacement(new String(Character.toChars(cp))));
            } catch (Exception e) {
                m.appendReplacement(sb, Matcher.quoteReplacement(m.group(0)));
            }
        }
        m.appendTail(sb);
        return sb.toString();
    }

    static String decodeEntities(String s) {
        if (s == null) return "";
        String t = s.replace("&quot;", "\"").replace("&#34;", "\"").replace("&#x22;", "\"").replace("&#X22;", "\"")
                .replace("&#39;", "'").replace("&#x27;", "'").replace("&#X27;", "'").replace("&apos;", "'")
                .replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ")
                .replace("&rsquo;", "'").replace("&lsquo;", "'").replace("&ldquo;", "\"").replace("&rdquo;", "\"")
                .replace("&hellip;", "…").replace("&mdash;", "—").replace("&ndash;", "–");
        t = decodeNumeric(t, true);
        t = decodeNumeric(t, false);
        return t.replace("&amp;", "&");
    }

    static String stripTags(String s) {
        if (s == null) return "";
        String t = P_SCRIPT_STYLE.matcher(s).replaceAll(" ");
        t = P_TAGS.matcher(t).replaceAll(" ");
        t = decodeEntities(t);
        return t.replaceAll("\\s+", " ").trim();
    }

    static String stripTagsKeepLines(String s) {
        if (s == null) return "";
        String t = s.replaceAll("(?i)<br\\s*/?>", "\n").replaceAll("(?i)</p>", "\n");
        t = P_TAGS.matcher(t).replaceAll("");
        return decodeEntities(t);
    }

    static String truncate(String s, int max) {
        if (s == null) return "";
        return s.length() > max ? s.substring(0, max) + "\n…（内容过长已截断）" : s;
    }

    static String hostOf(String raw) {
        try {
            URL u = new URL(raw);
            String proto = u.getProtocol();
            if (!"https".equalsIgnoreCase(proto) && !"http".equalsIgnoreCase(proto)) return "";
            String h = u.getHost();
            return h == null ? "" : h.toLowerCase(Locale.ROOT);
        } catch (Exception e) {
            return "";
        }
    }

    static boolean isJitasheHost(String h) {
        return "jitashe.org".equals(h) || h.endsWith(".jitashe.org");
    }

    static boolean isUgHost(String h) {
        return "ultimate-guitar.com".equals(h) || h.endsWith(".ultimate-guitar.com");
    }

    private static byte[] readAll(InputStream in, long maxBytes) throws Exception {
        if (in == null) return new byte[0];
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        long total = 0;
        int n;
        while ((n = in.read(buf)) > 0) {
            total += n;
            if (total > maxBytes) throw new Exception("response too large");
            bos.write(buf, 0, n);
        }
        in.close();
        return bos.toByteArray();
    }

    /** GET 请求（自动跟 3xx 跳转，最多 5 跳），返回文本或二进制 */
    private static HttpResult fetch(String url, int timeoutMs, String referer, boolean wantBytes) throws Exception {
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setRequestMethod("GET");
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(timeoutMs);
            conn.setReadTimeout(timeoutMs + 3000);
            conn.setRequestProperty("User-Agent", UA);
            conn.setRequestProperty("Accept", wantBytes ? "image/*,*/*;q=0.8"
                    : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
            conn.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.6");
            if (referer != null) conn.setRequestProperty("Referer", referer);
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) throw new Exception("redirect without location");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String ce = conn.getContentEncoding();
            if (in != null && ce != null && ce.toLowerCase(Locale.ROOT).contains("gzip")) {
                in = new GZIPInputStream(in);
            }
            HttpResult r = new HttpResult();
            r.status = code;
            r.finalUrl = current;
            r.contentType = conn.getContentType();
            byte[] data = readAll(in, wantBytes ? 14L * 1024 * 1024 : 4L * 1024 * 1024);
            if (wantBytes) r.bytes = data;
            else r.text = new String(data, StandardCharsets.UTF_8);
            conn.disconnect();
            return r;
        }
        throw new Exception("too many redirects");
    }

    /* ============================================================
       吉他社
       ============================================================ */
    private static JSONArray jitasheSearch(String q) throws Exception {
        String url = "https://www.jitashe.org/search.php?searchsubmit=yes&srchtxt=" + enc(q)
                + "&srhlocality=" + enc("search::tab");
        HttpResult r = fetch(url, 9000, null, false);
        if (r.status != 200) throw new Exception("HTTP " + r.status);
        String html = r.text;
        JSONArray out = new JSONArray();
        Set<String> seen = new HashSet<>();
        String[] blocks = html.split("<div class=\"tab-item\">");
        for (int i = 1; i < blocks.length && out.length() < 12; i++) {
            String block = blocks[i];
            Matcher m = P_JITA_TITLE1.matcher(block);
            if (!m.find()) {
                m = P_JITA_TITLE2.matcher(block);
                if (!m.find()) continue;
            }
            String tabUrl = "https://www.jitashe.org" + m.group(1);
            if (!seen.add(tabUrl)) continue;
            String title = stripTags(m.group(2));
            Matcher tm = P_JITA_TYPE.matcher(block);
            String type = tm.find() ? tm.group(1) : "";
            JSONArray tags = new JSONArray();
            Matcher gm = P_JITA_TAG.matcher(block);
            while (gm.find() && tags.length() < 3) {
                String tg = stripTags(gm.group(1));
                if (!tg.isEmpty()) tags.put(tg);
            }
            JSONObject o = new JSONObject();
            o.put("source", "jitashe");
            o.put("title", title.isEmpty() ? "未命名" : title);
            o.put("artist", "");
            o.put("type", type);
            o.put("tags", tags);
            o.put("url", tabUrl);
            out.put(o);
        }
        if (out.length() == 0) {
            Matcher m = P_JITA_ANYTAB.matcher(html);
            while (m.find() && out.length() < 10) {
                String tabUrl = "https://www.jitashe.org" + m.group(1);
                if (!seen.add(tabUrl)) continue;
                String title = stripTags(m.group(2));
                if (title.isEmpty()) continue;
                JSONObject o = new JSONObject();
                o.put("source", "jitashe");
                o.put("title", title);
                o.put("artist", "");
                o.put("type", "");
                o.put("tags", new JSONArray());
                o.put("url", tabUrl);
                out.put(o);
            }
        }
        return out;
    }

    private static JSONObject jitasheTab(String id) throws Exception {
        String url = "https://www.jitashe.org/tab/" + id + "/";
        HttpResult r = fetch(url, 10000, "https://www.jitashe.org/", false);
        if (r.status != 200) throw new Exception("HTTP " + r.status);
        String html = r.text;
        Matcher mt = P_TITLE.matcher(html);
        String titleTag = mt.find() ? mt.group(1) : "";
        String title = decodeEntities(titleTag).replaceAll("\\s*-\\s*吉他社\\s*$", "").trim();
        if (title.isEmpty()) title = "吉他社谱 #" + id;
        Matcher md = P_META_DESC.matcher(html);
        String summary = md.find() ? decodeEntities(md.group(1)) : "";

        // 图片谱：att.jitashe.org/data/attachment/forum/ 去掉 !tab_thumb 拿原图
        JSONArray images = new JSONArray();
        Set<String> seen = new HashSet<>();
        Matcher mi = P_JITA_IMG.matcher(html);
        while (mi.find() && images.length() < 24) {
            String u = decodeEntities(mi.group(1)).trim();
            if (u.isEmpty()) continue;
            u = u.replaceAll("![^/?#]+$", "");
            if (!seen.add(u)) continue;
            images.put(u);
        }
        JSONObject out = new JSONObject();
        if (images.length() > 0) {
            out.put("ok", true);
            out.put("kind", "images");
            out.put("source", "jitashe");
            out.put("title", title);
            out.put("summary", summary);
            out.put("images", images);
            out.put("sourceUrl", url);
            return out;
        }

        // 文字谱：<pre> 里的六线谱
        StringBuilder pres = new StringBuilder();
        Matcher mp = P_PRE.matcher(html);
        while (mp.find()) {
            String t = stripTagsKeepLines(mp.group(1));
            if (t.matches("(?s).*[eEBGDAe]\\s*\\|.*") || t.matches("(?s).*[-h/\\\\p|]{6,}.*")) {
                if (pres.length() > 0) pres.append("\n\n");
                pres.append(t);
            }
        }
        if (pres.length() > 0) {
            out.put("ok", true);
            out.put("kind", "text");
            out.put("source", "jitashe");
            out.put("title", title);
            out.put("summary", summary);
            out.put("text", truncate(pres.toString(), 60000));
            out.put("sourceUrl", url);
            return out;
        }

        // GTP / PDF 等文件谱
        Set<String> files = new LinkedHashSet<>();
        Matcher mf = P_FILE.matcher(html);
        while (mf.find() && files.size() < 6) files.add(mf.group(1).trim());
        JSONArray fa = new JSONArray();
        for (String f : files) fa.put(f);
        out.put("ok", true);
        out.put("kind", "link");
        out.put("source", "jitashe");
        out.put("title", title);
        out.put("summary", summary);
        out.put("files", fa);
        out.put("sourceUrl", url);
        out.put("note", "这份是 GTP / PDF 文件谱，谱面文件需要到吉他社原页面下载（可能要登录或积分）；也可以回搜索页换一份“图片谱”。");
        return out;
    }

    /* ============================================================
       Ultimate Guitar
       ============================================================ */
    private static JSONObject extractJsStore(String html) {
        Matcher m = P_JS_STORE.matcher(html);
        if (!m.find()) return null;
        try {
            return new JSONObject(decodeEntities(m.group(1)));
        } catch (Exception e) {
            return null;
        }
    }

    private static final Set<String> UG_OK_TYPES = new HashSet<>(
            Arrays.asList("Chords", "Tabs", "Power", "Bass Tabs", "Ukulele Chords", "Pro"));

    private static JSONArray ugSearch(String q) throws Exception {
        String url = "https://www.ultimate-guitar.com/search.php?search_type=title&value=" + enc(q);
        HttpResult r = fetch(url, 9000, null, false);
        if (r.status != 200) throw new Exception("HTTP " + r.status);
        JSONObject storeData = extractJsStore(r.text);
        if (storeData == null) throw new Exception("页面结构无法解析");
        JSONObject data = dig(storeData, "store", "page", "data");
        if (data == null) data = dig(storeData, "page", "data");
        JSONArray rows = data == null ? null : data.optJSONArray("results");
        JSONArray out = new JSONArray();
        if (rows == null) return out;
        for (int i = 0; i < rows.length() && out.length() < 10; i++) {
            JSONObject x = rows.optJSONObject(i);
            if (x == null) continue;
            String tabUrl = x.optString("tab_url", "");
            String type = x.optString("type", "");
            if (tabUrl.isEmpty() || !UG_OK_TYPES.contains(type)) continue;
            String song = x.optString("song_name", "").trim();
            JSONObject o = new JSONObject();
            o.put("source", "ug");
            o.put("title", song.isEmpty() ? "未命名" : song);
            o.put("artist", x.optString("artist_name", "").trim());
            o.put("type", type);
            o.put("tags", new JSONArray());
            o.put("url", tabUrl);
            out.put(o);
        }
        return out;
    }

    private static JSONObject dig(JSONObject o, String... keys) {
        JSONObject cur = o;
        for (String k : keys) {
            if (cur == null) return null;
            cur = cur.optJSONObject(k);
        }
        return cur;
    }

    private static String findUgContent(Object node, int depth) {
        if (node == null || depth > 7) return null;
        if (node instanceof JSONObject) {
            JSONObject o = (JSONObject) node;
            String c = o.optString("content", null);
            if (c != null && c.length() > 30 && P_UG_CONTENT_FLAG.matcher(c).find()) return c;
            Iterator<String> it = o.keys();
            while (it.hasNext()) {
                Object v = o.opt(it.next());
                if (v instanceof JSONObject || v instanceof JSONArray) {
                    String r = findUgContent(v, depth + 1);
                    if (r != null) return r;
                }
            }
        } else if (node instanceof JSONArray) {
            JSONArray a = (JSONArray) node;
            for (int i = 0; i < a.length(); i++) {
                String r = findUgContent(a.opt(i), depth + 1);
                if (r != null) return r;
            }
        }
        return null;
    }

    private static String cleanUgContent(String raw) {
        String t = raw;
        t = t.replaceAll("(?i)\\[/?ch\\]", "");
        t = t.replaceAll("(?i)\\[/?tab\\]", "\n");
        t = t.replaceAll("(?i)<br\\s*/?>", "\n");
        t = decodeEntities(t);
        t = t.replace("\r\n", "\n").replace("\r", "\n");
        t = t.replaceAll("[ \\t]+\\n", "\n");
        t = t.replaceAll("\\n{3,}", "\n\n");
        return t.trim();
    }

    private static JSONObject ugTab(String url) throws Exception {
        HttpResult r = fetch(url, 10000, null, false);
        if (r.status != 200) throw new Exception("HTTP " + r.status);
        JSONObject storeData = extractJsStore(r.text);
        if (storeData == null) throw new Exception("页面结构无法解析");
        JSONObject data = dig(storeData, "store", "page", "data");
        if (data == null) data = dig(storeData, "page", "data");
        JSONObject tab = data == null ? null : data.optJSONObject("tab");
        Matcher mt = P_TITLE.matcher(r.text);
        String titleTag = mt.find() ? mt.group(1) : "";
        String title = tab == null ? "" : tab.optString("song_name", "");
        if (title == null || title.trim().isEmpty()) title = decodeEntities(titleTag).trim();
        if (title.isEmpty()) title = "Ultimate Guitar 谱";
        title = decodeEntities(title).trim();
        String artist = tab == null ? "" : decodeEntities(tab.optString("artist_name", "")).trim();
        String meta = tab == null ? "" : tab.optString("typeLabel", tab.optString("type", ""));

        String content = findUgContent(data, 0);
        if (content == null) content = findUgContent(storeData, 0);

        JSONObject out = new JSONObject();
        out.put("ok", true);
        out.put("source", "ug");
        out.put("title", title);
        out.put("artist", artist);
        out.put("sourceUrl", url);
        if (content == null) {
            out.put("kind", "link");
            out.put("summary", "");
            out.put("files", new JSONArray());
            out.put("note", "这份谱没有可直接读取的文本内容（可能是 Pro 付费谱），请打开原页面查看。");
        } else {
            out.put("kind", "text");
            out.put("meta", meta);
            out.put("text", truncate(cleanUgContent(content), 60000));
        }
        return out;
    }

    /* ============================================================
       对外入口（供 LocalServer 调用）
       ============================================================ */
    public static JSONObject handleSearch(String q) throws Exception {
        JSONArray results = new JSONArray();
        JSONArray errors = new JSONArray();

        try {
            JSONArray a = jitasheSearch(q);
            for (int i = 0; i < a.length(); i++) results.put(a.get(i));
        } catch (Exception e) {
            JSONObject err = new JSONObject();
            err.put("source", "jitashe");
            err.put("message", safeMsg(e));
            errors.put(err);
        }
        try {
            JSONArray b = ugSearch(q);
            for (int i = 0; i < b.length(); i++) results.put(b.get(i));
        } catch (Exception e) {
            JSONObject err = new JSONObject();
            err.put("source", "ug");
            err.put("message", safeMsg(e));
            errors.put(err);
        }

        JSONObject out = new JSONObject();
        out.put("ok", true);
        out.put("query", q);
        out.put("results", results);
        out.put("errors", errors);
        return out;
    }

    public static JSONObject handleFetch(String target) throws Exception {
        String h = hostOf(target);
        if (h.isEmpty()) throw new CrawlerError("invalid_url", 400, "invalid url");
        if (isJitasheHost(h)) {
            Matcher m = Pattern.compile("/tab/(\\d+)").matcher(new URL(target).getPath());
            if (!m.find()) throw new CrawlerError("unsupported_page", 400, "unsupported jitashe page");
            return jitasheTab(m.group(1));
        }
        if (isUgHost(h)) return ugTab(target);
        throw new CrawlerError("unsupported_source", 400, "unsupported source");
    }

    public static HttpResult handleImage(String target) throws Exception {
        if (!target.matches("(?i)^https://att\\.jitashe\\.org/data/attachment/forum/.+")) {
            throw new CrawlerError("invalid_image_url", 400, "invalid image url");
        }
        HttpResult r = fetch(target, 12000, "https://www.jitashe.org/", true);
        if (r.status != 200) throw new CrawlerError("upstream_" + r.status, 502, "upstream " + r.status);
        String ct = r.contentType == null ? "" : r.contentType.toLowerCase(Locale.ROOT);
        if (!ct.startsWith("image/")) throw new CrawlerError("not_image", 502, "not image");
        return r;
    }

    public static String contentTypeOf(HttpResult r) {
        return r.contentType == null ? "application/octet-stream" : r.contentType;
    }

    public static byte[] bytesOf(HttpResult r) {
        return r.bytes == null ? new byte[0] : r.bytes;
    }

    /* ============================================================
       App 内升级：读 GitHub 最新 Release + 下载 APK
       ============================================================ */
    private static boolean isGithubDownloadHost(String h) {
        return "github.com".equals(h) || h.endsWith(".github.com") || h.endsWith(".githubusercontent.com")
                || "gh-proxy.com".equals(h) || h.endsWith(".gh-proxy.com");
    }

    public static JSONObject checkGithubUpdate(String owner, String repo, String currentVersion) throws Exception {
        String url = "https://api.github.com/repos/" + owner + "/" + repo + "/releases/latest";
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(12000);
        conn.setRequestProperty("User-Agent", "FretLab-App");
        conn.setRequestProperty("Accept", "application/vnd.github+json");
        int code = conn.getResponseCode();
        JSONObject out = new JSONObject();
        out.put("ok", true);
        out.put("currentVersion", currentVersion);
        out.put("source", "github");
        if (code == 404) {
            // 还没有发布任何 Release
            out.put("hasUpdate", false);
            out.put("latestVersion", currentVersion);
            out.put("notes", "");
            out.put("apkUrl", "");
            conn.disconnect();
            return out;
        }
        if (code != 200) {
            conn.disconnect();
            throw new Exception("GitHub API HTTP " + code);
        }
        InputStream in = conn.getInputStream();
        String enc = conn.getContentEncoding();
        if (enc != null && enc.toLowerCase(Locale.ROOT).contains("gzip")) in = new GZIPInputStream(in);
        String body = new String(readAll(in, 1024 * 1024), StandardCharsets.UTF_8);
        conn.disconnect();
        JSONObject rel = new JSONObject(body);
        String tag = rel.optString("tag_name", "");
        String latest = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
        String notes = rel.optString("body", "");
        String apkUrl = "";
        long size = 0;
        JSONArray assets = rel.optJSONArray("assets");
        if (assets != null) {
            for (int i = 0; i < assets.length(); i++) {
                JSONObject a = assets.optJSONObject(i);
                if (a == null) continue;
                String name = a.optString("name", "");
                if (name.toLowerCase(Locale.ROOT).endsWith(".apk")) {
                    apkUrl = a.optString("browser_download_url", "");
                    size = a.optLong("size", 0);
                    break;
                }
            }
        }
        out.put("latestVersion", latest);
        out.put("hasUpdate", !latest.isEmpty() && !latest.equals(currentVersion) && !apkUrl.isEmpty());
        out.put("notes", notes.length() > 2000 ? notes.substring(0, 2000) : notes);
        out.put("apkUrl", apkUrl);
        out.put("size", size);
        return out;
    }

    /** 备用更新源：自家站点的 update.json（GitHub 被网络挡住时用） */
    public static JSONObject checkSiteUpdate(String siteBase, String currentVersion) throws Exception {
        String url = siteBase + "/update.json?ts=" + System.currentTimeMillis();
        HttpResult r = fetch(url, 8000, null, false);
        if (r.status != 200) throw new Exception("HTTP " + r.status);
        JSONObject m = new JSONObject(r.text);
        String latest = m.optString("version", "");
        String apkPath = m.optString("apkPath", "/download/FretLab.apk");
        String apkUrl;
        if (apkPath.startsWith("http://") || apkPath.startsWith("https://")) {
            apkUrl = apkPath;
        } else {
            if (!apkPath.startsWith("/")) apkPath = "/" + apkPath;
            apkUrl = siteBase + apkPath;
        }
        JSONObject out = new JSONObject();
        out.put("ok", true);
        out.put("currentVersion", currentVersion);
        out.put("latestVersion", latest);
        out.put("hasUpdate", !latest.isEmpty() && !latest.equals(currentVersion));
        out.put("notes", m.optString("notes", ""));
        out.put("apkUrl", apkUrl);
        out.put("size", m.optLong("size", 0));
        out.put("source", "site");
        return out;
    }

    private static boolean isJsdelivrHost(String h) {
        return "jsdelivr.net".equals(h) || h.endsWith(".jsdelivr.net");
    }

    private static boolean isAllowedUpdateHost(String h) {
        return isGithubDownloadHost(h) || isJsdelivrHost(h) || "qoder.zone".equals(h) || h.endsWith(".qoder.zone");
    }

    /** APK 的 jsDelivr 镜像（GitHub 仓库 apk/FretLab.apk 文件，国内一般可直连；站点包体受限时作主力下载源） */
    private static final String[] JSDELIVR_APK_URLS = new String[]{
            "https://cdn.jsdelivr.net/gh/kill4w/fretlab@main/apk/FretLab.apk",
            "https://fastly.jsdelivr.net/gh/kill4w/fretlab@main/apk/FretLab.apk",
            "https://gcore.jsdelivr.net/gh/kill4w/fretlab@main/apk/FretLab.apk",
    };

    /** 下载新版 APK：按 原地址(直连) → gh-proxy → jsDelivr 多镜像 → 自家站点 依次尝试 */
    public static long downloadUpdateApk(String url, java.io.File dest) throws Exception {
        if (url == null || !url.toLowerCase(Locale.ROOT).startsWith("https://")) {
            throw new CrawlerError("invalid_update_url", 400, "更新地址必须是 https");
        }
        String h0 = hostOf(url);
        boolean isSite = "qoder.zone".equals(h0) || h0.endsWith(".qoder.zone") || isJsdelivrHost(h0);
        boolean isGithub = "github.com".equals(h0) || h0.endsWith(".github.com") || h0.endsWith(".githubusercontent.com");
        if (h0.isEmpty() || (!isGithub && !isSite)) {
            throw new CrawlerError("invalid_update_url", 400, "只允许从 GitHub / jsDelivr 镜像或自家更新站点下载更新");
        }
        Exception lastErr = null;
        java.util.List<String> cands = new java.util.ArrayList<>();
        if (isGithub) {
            cands.add(url);
            cands.add("https://gh-proxy.com/" + url);
            for (String u : JSDELIVR_APK_URLS) cands.add(u);
            cands.add("https://fretlab-5gp9ak1rbxj.qoder.zone/download/FretLab.apk");
        } else {
            cands.add(url);
        }
        for (String cand : cands) {
            try {
                long size = downloadOnce(cand, dest);
                java.io.RandomAccessFile raf = new java.io.RandomAccessFile(dest, "r");
                byte[] head = new byte[2];
                raf.readFully(head);
                raf.close();
                if (head[0] != 'P' || head[1] != 'K') {
                    dest.delete();
                    throw new Exception("下载的文件不是有效的 APK");
                }
                return size;
            } catch (Exception e) {
                lastErr = e;
                try { new java.io.File(dest.getAbsolutePath() + ".part").delete(); } catch (Exception ignore) { /* ignore */ }
            }
        }
        throw new Exception("所有下载源（GitHub / gh-proxy / jsDelivr 镜像 / 备用站点）都失败了，请检查网络后重试"
                + (lastErr != null && lastErr.getMessage() != null ? "（" + lastErr.getMessage() + "）" : ""));
    }

    /** 下载新版 APK 到缓存目录；只允许从 GitHub / gh-proxy / 自家站点下载（含跳转后的域名检查） */
    private static long downloadOnce(String url, java.io.File dest) throws Exception {
        if (url == null || !url.toLowerCase(Locale.ROOT).startsWith("https://")) {
            throw new CrawlerError("invalid_update_url", 400, "更新地址必须是 https");
        }
        String h0 = hostOf(url);
        if (h0.isEmpty() || !isAllowedUpdateHost(h0)) {
            throw new CrawlerError("invalid_update_url", 400, "只允许从 GitHub / gh-proxy / 自家更新站点下载更新");
        }
        String current = url;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setRequestMethod("GET");
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", "FretLab-App");
            conn.setRequestProperty("Accept", "application/octet-stream");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) throw new Exception("redirect without location");
                String next = new URL(new URL(current), loc).toString();
                String nh = hostOf(next);
                if (nh.isEmpty() || !isAllowedUpdateHost(nh)) throw new CrawlerError("invalid_update_url", 400, "跳转到了非更新域名");
                current = next;
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new Exception("下载失败 HTTP " + code);
            }
            InputStream in = conn.getInputStream();
            String enc = conn.getContentEncoding();
            if (enc != null && enc.toLowerCase(Locale.ROOT).contains("gzip")) in = new GZIPInputStream(in);
            java.io.File tmp = new java.io.File(dest.getAbsolutePath() + ".part");
            java.io.FileOutputStream fos = new java.io.FileOutputStream(tmp);
            byte[] buf = new byte[16384];
            long total = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > 120L * 1024 * 1024) {
                    fos.close();
                    in.close();
                    conn.disconnect();
                    tmp.delete();
                    throw new Exception("APK 太大");
                }
                fos.write(buf, 0, n);
            }
            fos.flush();
            fos.close();
            in.close();
            conn.disconnect();
            if (dest.exists()) dest.delete();
            if (!tmp.renameTo(dest)) throw new Exception("保存更新文件失败");
            return total;
        }
        throw new Exception("跳转次数过多");
    }

    /* ---------- 桌面命令行自测入口（App 里不会调用） ---------- */
    public static void main(String[] args) {
        try {
            if (args.length >= 2 && "search".equals(args[0])) {
                JSONObject res = handleSearch(args[1]);
                JSONArray results = res.getJSONArray("results");
                System.out.println("results=" + results.length() + " errors=" + res.get("errors"));
                for (int i = 0; i < Math.min(4, results.length()); i++) {
                    JSONObject o = results.getJSONObject(i);
                    System.out.println("  [" + o.optString("source") + "] " + o.optString("title") + " | " + o.optString("type") + " | " + o.optString("url"));
                }
            } else if (args.length >= 2 && "fetch".equals(args[0])) {
                JSONObject res = handleFetch(args[1]);
                System.out.println("kind=" + res.optString("kind") + " title=" + res.optString("title"));
                if (res.has("images")) System.out.println("images=" + res.getJSONArray("images").length() + " first=" + res.getJSONArray("images").optString(0));
                if (res.has("text")) System.out.println("textLen=" + res.getString("text").length() + " head=" + res.getString("text").substring(0, Math.min(60, res.getString("text").length())).replace("\n", " "));
                if (res.has("files")) System.out.println("files=" + res.get("files"));
            } else if (args.length >= 2 && "image".equals(args[0])) {
                HttpResult r = handleImage(args[1]);
                System.out.println("image status=" + r.status + " ct=" + r.contentType + " bytes=" + r.bytes.length);
            } else {
                System.out.println("usage: Crawler search|fetch|image <arg>");
            }
        } catch (Exception e) {
            System.out.println("ERROR: " + safeMsg(e));
            e.printStackTrace();
        }
    }
}
