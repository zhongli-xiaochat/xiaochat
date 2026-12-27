/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
package com.xiaochat.app;

/* v1.23.45 小聊内置浏览器（自研，参考 Via 类浏览器的功能清单，未复制其代码/素材/商标）：
   多标签、书签、历史、下载（系统 DownloadManager）、桌面版 UA、文件选择、复制链接。
   原生 WebView 打开网页，不受网页 iframe 嵌入拦截限制；数据只存本机 SharedPreferences。 */
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.UnsupportedEncodingException;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;

public class Browser1276Activity extends Activity {
    private static final String PREF = "xc_browser1276";
    private final List<WebView> tabs = new ArrayList<>();
    private int current = 0;
    private FrameLayout container;
    private EditText address;
    private ProgressBar progress;
    private Button tabsBtn;
    private boolean desktopUa = false;
    private ValueCallback<Uri[]> fileCallback;

    private SharedPreferences sp() { return getSharedPreferences(PREF, MODE_PRIVATE); }
    private WebView web() { return tabs.isEmpty() ? null : tabs.get(current); }
    private int dp(int v) { return (int) (v * getResources().getDisplayMetrics().density); }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        desktopUa = sp().getBoolean("desktop", false);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(4), dp(6), dp(4), dp(6));
        bar.addView(navBtn("‹", v -> { if (web() != null && web().canGoBack()) web().goBack(); }));
        bar.addView(navBtn("›", v -> { if (web() != null && web().canGoForward()) web().goForward(); }));
        bar.addView(navBtn("↻", v -> { if (web() != null) web().reload(); }));
        address = new EditText(this);
        address.setSingleLine(true);
        address.setHint("输入网址或搜索");
        address.setTextSize(14);
        address.setImeOptions(EditorInfo.IME_ACTION_GO);
        address.setOnEditorActionListener((tv, actionId, ev) -> {
            if (actionId == EditorInfo.IME_ACTION_GO
                    || (ev != null && ev.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                navigate(address.getText().toString());
                return true;
            }
            return false;
        });
        bar.addView(address, new LinearLayout.LayoutParams(0, dp(42), 1f));
        tabsBtn = navBtn("1", v -> showTabs());
        bar.addView(tabsBtn);
        bar.addView(navBtn("☰", v -> showMenu()));
        bar.addView(navBtn("✕", v -> finish()));
        root.addView(bar);

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.GONE);
        root.addView(progress, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(3)));

        container = new FrameLayout(this);
        root.addView(container, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        setContentView(root);

        String url = getIntent() != null ? getIntent().getStringExtra("url") : null;
        newTab(url == null || url.isEmpty() ? "https://www.bing.com/" : url);
    }

    private Button navBtn(String text, View.OnClickListener click) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextSize(16);
        b.setMinWidth(dp(40));
        b.setPadding(dp(4), 0, dp(4), 0);
        b.setOnClickListener(click);
        return b;
    }

    private String normalize(String input) {
        String s = input == null ? "" : input.trim();
        if (s.isEmpty()) return "https://www.bing.com/";
        if (s.startsWith("http://") || s.startsWith("https://")) return s;
        if (!s.contains(" ") && s.contains(".") && !s.contains("。")) return "https://" + s;
        try { return "https://www.bing.com/search?q=" + URLEncoder.encode(s, "UTF-8"); }
        catch (UnsupportedEncodingException e) { return "https://www.bing.com/"; }
    }

    private void navigate(String input) {
        if (web() != null) web().loadUrl(normalize(input));
    }

    private WebView makeWebView() {
        WebView wv = new WebView(this);
        WebSettings st = wv.getSettings();
        st.setJavaScriptEnabled(true);
        st.setDomStorageEnabled(true);
        st.setDatabaseEnabled(true);
        st.setBuiltInZoomControls(true);
        st.setDisplayZoomControls(false);
        st.setLoadWithOverviewMode(true);
        st.setUseWideViewPort(true);
        st.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        st.setMediaPlaybackRequiresUserGesture(false);
        applyUa(wv);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(wv, true);
        wv.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                String u = req.getUrl() != null ? req.getUrl().toString() : "";
                if (u.startsWith("http://") || u.startsWith("https://")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(u))); }
                catch (Exception ignored) {}
                return true;
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (view == web()) address.setText(url);
                addHistory(view.getTitle(), url);
            }
        });
        wv.setWebChromeClient(new WebChromeClient() {
            @Override public void onProgressChanged(WebView view, int p) {
                if (view != web()) return;
                progress.setProgress(p);
                progress.setVisibility(p >= 100 ? View.GONE : View.VISIBLE);
            }
            @Override public boolean onShowFileChooser(WebView view,
                    ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                try {
                    startActivityForResult(params.createIntent(), 1276);
                    return true;
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
            }
        });
        wv.setDownloadListener((url, ua, disposition, mime, len) -> startDownload(url, disposition, mime));
        return wv;
    }

    private void applyUa(WebView wv) {
        if (desktopUa) {
            wv.getSettings().setUserAgentString(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                + "(KHTML, like Gecko) Chrome/126.0 Safari/537.36");
        } else {
            wv.getSettings().setUserAgentString(null);
        }
    }

    private void newTab(String url) {
        WebView wv = makeWebView();
        tabs.add(wv);
        current = tabs.size() - 1;
        showCurrent();
        wv.loadUrl(normalize(url));
    }

    private void showCurrent() {
        container.removeAllViews();
        if (web() != null) {
            container.addView(web(), new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            String u = web().getUrl();
            if (u != null) address.setText(u);
        }
        tabsBtn.setText(String.valueOf(tabs.size()));
    }

    private JSONArray list(String key) {
        try { return new JSONArray(sp().getString(key, "[]")); }
        catch (Exception e) { return new JSONArray(); }
    }
    private void saveList(String key, JSONArray arr) {
        sp().edit().putString(key, arr.toString()).apply();
    }
    private void addHistory(String title, String url) {
        if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) return;
        JSONArray arr = list("history");
        JSONArray out = new JSONArray();
        try {
            JSONObject item = new JSONObject();
            item.put("title", title == null || title.isEmpty() ? url : title);
            item.put("url", url);
            item.put("at", System.currentTimeMillis());
            out.put(item);
            for (int i = 0; i < arr.length() && out.length() < 200; i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o != null && !url.equals(o.optString("url"))) out.put(o);
            }
        } catch (Exception ignored) {}
        saveList("history", out);
    }

    private void startDownload(String url, String disposition, String mime) {
        try {
            String name = URLUtil.guessFileName(url, disposition, mime);
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            req.setTitle(name);
            req.setDescription("小聊浏览器下载");
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) req.addRequestHeader("Cookie", cookie);
            DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm != null) dm.enqueue(req);
            JSONArray arr = list("downloads");
            JSONObject item = new JSONObject();
            item.put("title", name);
            item.put("url", url);
            item.put("at", System.currentTimeMillis());
            JSONArray out = new JSONArray();
            out.put(item);
            for (int i = 0; i < arr.length() && out.length() < 100; i++) out.put(arr.opt(i));
            saveList("downloads", out);
            Toast.makeText(this, "开始下载：" + name + "（在系统下载/通知里看进度）", Toast.LENGTH_LONG).show();
        } catch (Exception e) {
            Toast.makeText(this, "下载失败：" + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void showTabs() {
        String[] names = new String[tabs.size()];
        for (int i = 0; i < tabs.size(); i++) {
            String t = tabs.get(i).getTitle();
            names[i] = (i == current ? "● " : "") + (t == null || t.isEmpty() ? tabs.get(i).getUrl() : t);
        }
        new AlertDialog.Builder(this)
            .setTitle("标签页（" + tabs.size() + "）")
            .setItems(names, (d, which) -> { current = which; showCurrent(); })
            .setPositiveButton("新标签", (d, w) -> newTab("https://www.bing.com/"))
            .setNegativeButton("关闭当前标签", (d, w) -> {
                if (tabs.size() <= 1) { finish(); return; }
                WebView old = tabs.remove(current);
                old.destroy();
                current = Math.max(0, current - 1);
                showCurrent();
            })
            .show();
    }

    private void showListDialog(String title, String key) {
        JSONArray arr = list(key);
        if (arr.length() == 0) {
            Toast.makeText(this, title + "还是空的", Toast.LENGTH_SHORT).show();
            return;
        }
        String[] names = new String[arr.length()];
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            names[i] = o == null ? "" : o.optString("title", o.optString("url"));
        }
        new AlertDialog.Builder(this)
            .setTitle(title)
            .setItems(names, (d, which) -> {
                JSONObject o = arr.optJSONObject(which);
                if (o != null && web() != null) web().loadUrl(o.optString("url"));
            })
            .setNegativeButton("清空", (d, w) -> saveList(key, new JSONArray()))
            .setPositiveButton("关闭", null)
            .show();
    }

    private void showMenu() {
        String[] items = {
            "新标签页", "加入书签", "书签", "历史记录", "下载记录",
            desktopUa ? "桌面版：开（点此关闭）" : "桌面版：关（点此打开）",
            "复制当前链接", "用系统浏览器打开", "清除历史记录"
        };
        new AlertDialog.Builder(this)
            .setTitle("浏览器菜单")
            .setItems(items, (d, which) -> {
                WebView wv = web();
                switch (which) {
                    case 0: newTab("https://www.bing.com/"); break;
                    case 1:
                        if (wv != null && wv.getUrl() != null) {
                            JSONArray arr = list("bookmarks");
                            try {
                                JSONObject o = new JSONObject();
                                o.put("title", wv.getTitle() == null ? wv.getUrl() : wv.getTitle());
                                o.put("url", wv.getUrl());
                                JSONArray out = new JSONArray();
                                out.put(o);
                                for (int i = 0; i < arr.length(); i++) {
                                    JSONObject x = arr.optJSONObject(i);
                                    if (x != null && !wv.getUrl().equals(x.optString("url"))) out.put(x);
                                }
                                saveList("bookmarks", out);
                                Toast.makeText(this, "已加入书签", Toast.LENGTH_SHORT).show();
                            } catch (Exception ignored) {}
                        }
                        break;
                    case 2: showListDialog("书签", "bookmarks"); break;
                    case 3: showListDialog("历史记录", "history"); break;
                    case 4: showListDialog("下载记录", "downloads"); break;
                    case 5:
                        desktopUa = !desktopUa;
                        sp().edit().putBoolean("desktop", desktopUa).apply();
                        for (WebView t : tabs) applyUa(t);
                        if (wv != null) wv.reload();
                        break;
                    case 6:
                        if (wv != null && wv.getUrl() != null) {
                            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("url", wv.getUrl()));
                            Toast.makeText(this, "链接已复制", Toast.LENGTH_SHORT).show();
                        }
                        break;
                    case 7:
                        if (wv != null && wv.getUrl() != null) {
                            try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(wv.getUrl()))); }
                            catch (Exception e) { Toast.makeText(this, "没有可用的系统浏览器", Toast.LENGTH_SHORT).show(); }
                        }
                        break;
                    case 8:
                        saveList("history", new JSONArray());
                        Toast.makeText(this, "历史记录已清除", Toast.LENGTH_SHORT).show();
                        break;
                }
            })
            .show();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == 1276 && fileCallback != null) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
        }
    }

    @Override public void onBackPressed() {
        if (web() != null && web().canGoBack()) web().goBack();
        else super.onBackPressed();
    }

    @Override protected void onDestroy() {
        for (WebView t : tabs) t.destroy();
        tabs.clear();
        super.onDestroy();
    }
}
/* 源流有记：桥通两岸，名归源头。 */
