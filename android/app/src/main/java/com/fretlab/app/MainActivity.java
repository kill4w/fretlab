package com.fretlab.app;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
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

import java.util.Locale;

/**
 * 入口：起一个只监听 127.0.0.1 的本地 HTTP 服务（网页 + 找谱爬虫接口），
 * 然后让 WebView 加载 http://127.0.0.1:端口/ —— 页面和爬虫全部在包内，离线也能开。
 */
public class MainActivity extends Activity {

    private static final String TAG = "FretLab";
    private static final int REQ_MIC = 101;
    private static final int REQ_FILE = 102;

    private WebView webView;
    private LocalServer server;
    private PermissionRequest pendingAudioRequest;
    private ValueCallback<Uri[]> filePathCallback;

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

    /** 给网页用的原生小桥：保存谱图 / 弹提示 */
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
