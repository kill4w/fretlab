package com.fretlab.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.ConsoleMessage;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 入口：起一个只监听 127.0.0.1 的本地 HTTP 服务（网页 + 找谱爬虫接口），
 * 然后让 WebView 加载 http://127.0.0.1:端口/ —— 页面和爬虫全部在包内，离线也能开。
 */
public class MainActivity extends Activity {

    private static final String TAG = "FretLab";
    private static final int REQ_MIC = 101;
    private static final int REQ_FILE = 102;
    private static final int REQ_AUDIO_PERM = 103;

    private WebView webView;
    private LocalServer server;
    private PermissionRequest pendingAudioRequest;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean pendingAudioPick = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 21) {
            getWindow().setStatusBarColor(Color.parseColor("#101013"));
            getWindow().setNavigationBarColor(Color.parseColor("#101013"));
        }
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable && Build.VERSION.SDK_INT >= 19) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        server = new LocalServer(getApplicationContext(), new LocalServer.UpdateListener() {
            @Override
            public void onUpdateReady() {
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        installUpdateApk();
                    }
                });
            }
        });
        int port;
        try {
            port = server.start();
        } catch (Exception e) {
            showFatal("本地服务启动失败：" + e.getMessage());
            return;
        }
        Log.i(TAG, "local server on 127.0.0.1:" + port);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#101013"));
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setSupportZoom(false);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        ws.setLoadWithOverviewMode(false);
        ws.setUseWideViewPort(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String host = uri.getHost();
                if (host != null && (host.equals("127.0.0.1") || host.equals("localhost"))) {
                    return false; // 本地页面正常加载
                }
                // 外部链接（打开原页面等）交给系统浏览器
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        // 网页里的下载链接 / 谱图保存 → 系统下载管理器（保存到“下载”文件夹）
        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                handleWebDownload(url);
            }
        });
        webView.addJavascriptInterface(new NativeBridge(), "FretLabNative");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    try { filePathCallback.onReceiveValue(null); } catch (Exception ignored) { /* ignore */ }
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    String accept0 = "";
                    if (params != null) {
                        String[] accept = params.getAcceptTypes();
                        if (accept != null && accept.length > 0 && accept[0] != null) {
                            accept0 = accept[0].toLowerCase(Locale.ROOT);
                        }
                    }
                    if (accept0.contains("audio/")) intent.setType("audio/*");
                    else if (accept0.contains("image/")) intent.setType("image/*");
                    else intent.setType("*/*");
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivityForResult(intent, REQ_FILE);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    Log.e(TAG, "file chooser failed", e);
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                boolean wantsAudio = false;
                for (String res : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                        wantsAudio = true;
                        break;
                    }
                }
                if (!wantsAudio) {
                    request.deny();
                    return;
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                } else {
                    pendingAudioRequest = request;
                    requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                }
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage msg) {
                Log.i(TAG + "Web", msg.message() + " @" + msg.sourceId() + ":" + msg.lineNumber());
                return true;
            }
        });

        setContentView(webView, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.loadUrl("http://127.0.0.1:" + port + "/index.html");

        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }
    }

    /** 网页选文件（扒歌室选本地音频、曲库导入 .gp/.pdf 等）回调给 WebView */
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                } else if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                    result = new Uri[]{data.getClipData().getItemAt(0).getUri()};
                }
            }
            ValueCallback<Uri[]> cb = filePathCallback;
            filePathCallback = null;
            if (cb != null) {
                try { cb.onReceiveValue(result); } catch (Exception ignored) { /* ignore */ }
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    /** 给网页用的原生小桥：保存谱图 / 弹提示 / 选本机音频 */
    public class NativeBridge {
        @JavascriptInterface
        public void saveImage(final String url) {
            handleWebDownload(url);
        }

        @JavascriptInterface
        public void toast(final String msg) {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    Toast.makeText(getApplicationContext(), msg, Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void pickAudio() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    doPickAudio();
                }
            });
        }

        @JavascriptInterface
        public boolean hasSeparator() {
            return true;
        }
    }

    /* ============================================================
       本机音频选择（系统文件选择器的“最近”经常是空的，这里直接列 MediaStore 里的歌）
       ============================================================ */
    private static final class AudioItem {
        String title;
        String artist;
        String name;
        long durationMs;
        Uri uri;
    }

    private void doPickAudio() {
        String perm = Build.VERSION.SDK_INT >= 33
                ? Manifest.permission.READ_MEDIA_AUDIO
                : Manifest.permission.READ_EXTERNAL_STORAGE;
        if (checkSelfPermission(perm) != PackageManager.PERMISSION_GRANTED) {
            pendingAudioPick = true;
            requestPermissions(new String[]{perm}, REQ_AUDIO_PERM);
        } else {
            showAudioChooser();
        }
    }

    private void showAudioChooser() {
        final List<AudioItem> items = new ArrayList<>();
        try {
            Uri collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
            String[] proj = {
                    MediaStore.Audio.Media._ID,
                    MediaStore.Audio.Media.TITLE,
                    MediaStore.Audio.Media.ARTIST,
                    MediaStore.Audio.Media.DURATION,
                    MediaStore.Audio.Media.DISPLAY_NAME,
            };
            String sel = MediaStore.Audio.Media.DURATION + " >= 3000";
            Cursor c = getContentResolver().query(collection, proj, sel, null,
                    MediaStore.Audio.Media.DATE_MODIFIED + " DESC");
            if (c != null) {
                int idCol = c.getColumnIndex(MediaStore.Audio.Media._ID);
                int titleCol = c.getColumnIndex(MediaStore.Audio.Media.TITLE);
                int artistCol = c.getColumnIndex(MediaStore.Audio.Media.ARTIST);
                int durCol = c.getColumnIndex(MediaStore.Audio.Media.DURATION);
                int nameCol = c.getColumnIndex(MediaStore.Audio.Media.DISPLAY_NAME);
                while (c.moveToNext() && items.size() < 120) {
                    AudioItem it = new AudioItem();
                    it.uri = Uri.withAppendedPath(collection, String.valueOf(c.getLong(idCol)));
                    String title = c.getString(titleCol);
                    String name = c.getString(nameCol);
                    it.title = (title == null || title.trim().isEmpty()) ? (name == null ? "未命名音频" : name) : title.trim();
                    it.artist = c.getString(artistCol) == null ? "" : c.getString(artistCol);
                    it.name = name == null ? "audio.mp3" : name;
                    it.durationMs = c.getLong(durCol);
                    items.add(it);
                }
                c.close();
            }
        } catch (Exception e) {
            Log.e(TAG, "query audio failed", e);
        }
        if (items.isEmpty()) {
            new AlertDialog.Builder(this)
                    .setTitle("没有找到本机音频")
                    .setMessage("手机里还没有 mp3 / wav / m4a 等歌曲文件。\n\n可以把歌曲放进手机的「下载 / Music」文件夹后再试；或者点“选择本地音频（系统文件）”，在系统选择器左上角菜单里切到“内部存储 → Download”。注意：ncm / qmc / kgm 等加密格式无法导入。")
                    .setPositiveButton("知道了", null)
                    .show();
            return;
        }
        final String[] labels = new String[items.size()];
        for (int i = 0; i < items.size(); i++) {
            AudioItem it = items.get(i);
            long sec = it.durationMs / 1000;
            String dur = String.format(Locale.US, "%d:%02d", sec / 60, sec % 60);
            String artist = (it.artist == null || it.artist.isEmpty() || "<unknown>".equals(it.artist)) ? "" : " — " + it.artist;
            labels[i] = it.title + artist + "  [" + dur + "]";
        }
        new AlertDialog.Builder(this)
                .setTitle("选择手机里的音频（" + items.size() + " 首）")
                .setItems(labels, (dialog, which) -> importAudioItem(items.get(which)))
                .setNegativeButton("取消", null)
                .show();
    }

    private void importAudioItem(final AudioItem it) {
        Toast.makeText(getApplicationContext(), "正在导入：" + it.title, Toast.LENGTH_SHORT).show();
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    InputStream in = getContentResolver().openInputStream(it.uri);
                    if (in == null) throw new Exception("打不开文件");
                    File out = new File(getCacheDir(), "import-audio.bin");
                    FileOutputStream fos = new FileOutputStream(out);
                    byte[] buf = new byte[16384];
                    long total = 0;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        total += n;
                        if (total > 150L * 1024 * 1024) {
                            fos.close();
                            in.close();
                            out.delete();
                            throw new Exception("文件太大（超过 150MB）");
                        }
                        fos.write(buf, 0, n);
                    }
                    fos.close();
                    in.close();
                    final String url = "http://127.0.0.1:" + server.getPort() + "/__local/audio";
                    final String js = "window.__onNativeAudio && window.__onNativeAudio("
                            + JSONObject.quote(url) + "," + JSONObject.quote(it.name) + ");";
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            if (webView != null) webView.evaluateJavascript(js, null);
                        }
                    });
                } catch (final Exception e) {
                    Log.e(TAG, "import audio failed", e);
                    runOnUiThread(new Runnable() {
                        @Override
                        public void run() {
                            Toast.makeText(getApplicationContext(), "导入失败：" + (e.getMessage() == null ? "未知错误" : e.getMessage()), Toast.LENGTH_LONG).show();
                        }
                    });
                }
            }
        }, "fretlab-import-audio").start();
    }

    /** 下载谱图等到系统“下载”文件夹（DownloadManager 负责通知栏进度） */
    private void handleWebDownload(String rawUrl) {
        try {
            String target = rawUrl == null ? "" : rawUrl;
            if (target.startsWith("http://127.0.0.1") || target.startsWith("http://localhost")) {
                Uri local = Uri.parse(target);
                String inner = local.getQueryParameter("url");
                if (inner != null && (inner.startsWith("https://") || inner.startsWith("http://"))) {
                    target = inner;
                }
            }
            Uri uri = Uri.parse(target);
            String host = uri.getHost();
            String h = host == null ? "" : host.toLowerCase(Locale.ROOT);
            if (!(h.endsWith("jitashe.org") || h.endsWith("ultimate-guitar.com"))) {
                Toast.makeText(getApplicationContext(), "不支持的下载地址", Toast.LENGTH_SHORT).show();
                return;
            }
            String ext = target.toLowerCase(Locale.ROOT).matches(".*\\.png(\\?.*)?$") ? ".png" : ".jpg";
            String name = "FretLab_tab_" + System.currentTimeMillis() + ext;
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            DownloadManager.Request req = new DownloadManager.Request(uri);
            req.setTitle("FretLab 谱图");
            req.setDescription("保存到“下载”文件夹");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            req.addRequestHeader("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36");
            req.addRequestHeader("Referer", "https://www.jitashe.org/");
            dm.enqueue(req);
            Toast.makeText(getApplicationContext(), "开始下载谱图，保存到“下载”文件夹", Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            Log.e(TAG, "download failed", e);
            Toast.makeText(getApplicationContext(), "下载失败，请重试", Toast.LENGTH_SHORT).show();
        }
    }

    /** 下载完成后拉起系统安装器安装新版 APK */
    private void installUpdateApk() {
        try {
            java.io.File apk = new java.io.File(getCacheDir(), "update.apk");
            if (!apk.exists()) return;
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(ApkProvider.UPDATE_URI, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            Log.e(TAG, "installUpdateApk failed", e);
        }
    }

    private void showFatal(String text) {
        TextView tv = new TextView(this);
        tv.setText(text);
        tv.setTextColor(Color.parseColor("#f4f1ea"));
        tv.setBackgroundColor(Color.parseColor("#101013"));
        tv.setGravity(Gravity.CENTER);
        tv.setPadding(48, 48, 48, 48);
        setContentView(tv);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_AUDIO_PERM) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted) {
                if (pendingAudioPick) showAudioChooser();
            } else {
                Toast.makeText(getApplicationContext(), "没有“音乐和音频”权限，无法列出本机歌曲；也可以点“选择本地音频”用系统文件选择器", Toast.LENGTH_LONG).show();
            }
            pendingAudioPick = false;
            return;
        }
        if (requestCode != REQ_MIC) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        PermissionRequest req = pendingAudioRequest;
        pendingAudioRequest = null;
        if (req != null) {
            try {
                if (granted) req.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                else req.deny();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (server != null) server.stop();
        if (webView != null) {
            try {
                webView.loadUrl("about:blank");
                webView.destroy();
            } catch (Exception ignored) {
            }
            webView = null;
        }
        super.onDestroy();
    }
}
