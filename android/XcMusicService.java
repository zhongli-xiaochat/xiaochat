/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
package com.xiaochat.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.view.KeyEvent;

import org.json.JSONObject;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * (v1.23.44) 音乐锁屏控制：原生 MediaSession + mediaPlayback 前台服务。
 * 锁屏/通知栏显示歌名/作者/专辑/封面，可暂停/播放/上一首/下一首/拖进度；
 * 播放中持部分唤醒锁 + 前台服务，熄屏续播不被系统轻易杀掉。
 * 实际解码仍在 WebView 的 audio 元素（与页面播放器同一队列/歌词/音质），
 * 本服务只做系统媒体会话与通知，控制指令经 MainActivity 回投页面
 * window.__xcMusicBridgeEvent({action:...})，不另起一套播放队列。
 */
public class XcMusicService extends Service {
    static final String ACTION_UPDATE = "xc.music.UPDATE";
    static final String ACTION_CMD = "xc.music.CMD";
    static final String ACTION_STOP = "xc.music.STOP";
    private static final String CH = "xiaochat_music";
    private static final int NOTIF_ID = 7302;

    private static volatile XcMusicService instance;
    private MediaSession session;
    private PowerManager.WakeLock wakeLock;
    private final Handler main = new Handler(Looper.getMainLooper());

    private String title = "", artist = "", album = "", coverUrl = "";
    private boolean playing = false;
    private long durationMs = 0, positionMs = 0;
    private Bitmap coverBmp;
    private String coverBmpUrl = "";

    /** 桥入口：服务已在跑就直接更新（后台/锁屏恢复时不再 startForegroundService，
     *  避免 Android 12+ 后台启动前台服务被拒）；没跑才前台启动。 */
    static boolean updateFromBridge(Context ctx, String title, String artist, String album,
                                    String cover, boolean playing, long durSec, long posSec) {
        XcMusicService s = instance;
        if (s != null) {
            s.main.post(() -> s.applyUpdate(title, artist, album, cover, playing, durSec, posSec));
            return true;
        }
        try {
            Intent i = new Intent(ctx, XcMusicService.class).setAction(ACTION_UPDATE)
                    .putExtra("title", title).putExtra("artist", artist)
                    .putExtra("album", album).putExtra("cover", cover)
                    .putExtra("playing", playing)
                    .putExtra("duration", durSec).putExtra("position", posSec);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    static void stopFromBridge(Context ctx) {
        XcMusicService s = instance;
        if (s != null) s.main.post(s::shutdown);
        else try { ctx.stopService(new Intent(ctx, XcMusicService.class)); } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        ensureChannel();
        session = new MediaSession(this, "XiaoChatMusic");
        session.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { dispatch("play", -1); }
            @Override public void onPause() { dispatch("pause", -1); }
            @Override public void onSkipToNext() { dispatch("next", -1); }
            @Override public void onSkipToPrevious() { dispatch("prev", -1); }
            @Override public void onStop() { dispatch("stop", -1); }
            @Override public void onSeekTo(long pos) { dispatch("seek", pos / 1000); }
        });
        session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS
                | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
        try {
            Intent mb = new Intent(this, XcMusicService.class).setAction(Intent.ACTION_MEDIA_BUTTON);
            PendingIntent mbi = PendingIntent.getService(this, 71, mb,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            session.setMediaButtonReceiver(mbi);
        } catch (Exception ignored) {}
        session.setActive(true);
        /* 前台服务必须尽快 startForeground，先以当前状态占位，update 紧随其后刷新 */
        startForegroundCompat(buildNotification());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            String a = intent.getAction();
            if (ACTION_UPDATE.equals(a)) {
                applyUpdate(intent.getStringExtra("title"), intent.getStringExtra("artist"),
                        intent.getStringExtra("album"), intent.getStringExtra("cover"),
                        intent.getBooleanExtra("playing", false),
                        intent.getLongExtra("duration", 0), intent.getLongExtra("position", 0));
            } else if (ACTION_CMD.equals(a)) {
                String cmd = intent.getStringExtra("cmd");
                if ("toggle".equals(cmd)) dispatch(playing ? "pause" : "play", -1);
                else if (cmd != null) dispatch(cmd, -1);
            } else if (ACTION_STOP.equals(a)) {
                shutdown();
                return START_NOT_STICKY;
            } else if (Intent.ACTION_MEDIA_BUTTON.equals(a)) {
                KeyEvent ke = intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT);
                if (ke != null && ke.getAction() == KeyEvent.ACTION_DOWN) {
                    switch (ke.getKeyCode()) {
                        case KeyEvent.KEYCODE_MEDIA_PLAY: dispatch("play", -1); break;
                        case KeyEvent.KEYCODE_MEDIA_PAUSE: dispatch("pause", -1); break;
                        case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
                        case KeyEvent.KEYCODE_HEADSETHOOK:
                            dispatch(playing ? "pause" : "play", -1); break;
                        case KeyEvent.KEYCODE_MEDIA_NEXT: dispatch("next", -1); break;
                        case KeyEvent.KEYCODE_MEDIA_PREVIOUS: dispatch("prev", -1); break;
                        case KeyEvent.KEYCODE_MEDIA_STOP: dispatch("stop", -1); break;
                        default: break;
                    }
                }
            }
        }
        return START_STICKY;
    }

    private void applyUpdate(String t, String ar, String al, String cover,
                             boolean pl, long durSec, long posSec) {
        title = t == null ? "" : t;
        artist = ar == null ? "" : ar;
        album = al == null ? "" : al;
        playing = pl;
        durationMs = Math.max(0, durSec) * 1000;
        positionMs = Math.max(0, posSec) * 1000;
        String c = cover == null ? "" : cover.trim();
        if (c.startsWith("/")) c = "https://example.com" + c; // 开源占位：改成你自己的服务器地址
        coverUrl = c;
        if (!c.isEmpty() && !c.equals(coverBmpUrl)) loadCover(c);
        else if (c.isEmpty()) { coverBmp = null; coverBmpUrl = ""; }
        pushSessionState();
        startForegroundCompat(buildNotification());
        updateWakeLock();
    }

    private void pushSessionState() {
        if (session == null) return;
        try {
            MediaMetadata.Builder mb = new MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, title.isEmpty() ? "小聊音乐" : title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, artist)
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, album.isEmpty() ? "小聊音乐" : album)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, durationMs);
            if (coverBmp != null) {
                mb.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, coverBmp);
                mb.putBitmap(MediaMetadata.METADATA_KEY_ART, coverBmp);
            }
            session.setMetadata(mb.build());
            long actions = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE
                    | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_SKIP_TO_NEXT
                    | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_STOP
                    | PlaybackState.ACTION_SEEK_TO;
            session.setPlaybackState(new PlaybackState.Builder()
                    .setActions(actions)
                    .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                            positionMs, playing ? 1f : 0f)
                    .build());
        } catch (Exception ignored) {}
    }

    private Notification buildNotification() {
        Intent open = new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent content = PendingIntent.getActivity(this, 72, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, CH) : new Notification.Builder(this);
        b.setSmallIcon(android.R.drawable.ic_media_play)
                .setContentTitle(title.isEmpty() ? "小聊音乐" : title)
                .setContentText(artist.isEmpty() ? (playing ? "播放中" : "已暂停") : artist)
                .setSubText(album.isEmpty() ? null : album)
                .setContentIntent(content)
                .setVisibility(Notification.VISIBILITY_PUBLIC) /* 锁屏可见可控 */
                .setOngoing(playing)
                .setShowWhen(false)
                .addAction(android.R.drawable.ic_media_previous, "上一首", cmdIntent("prev", 73))
                .addAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                        playing ? "暂停" : "播放", cmdIntent("toggle", 74))
                .addAction(android.R.drawable.ic_media_next, "下一首", cmdIntent("next", 75));
        if (coverBmp != null) b.setLargeIcon(coverBmp);
        if (session != null) {
            b.setStyle(new Notification.MediaStyle()
                    .setMediaSession(session.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2));
        }
        return b.build();
    }

    private PendingIntent cmdIntent(String cmd, int req) {
        Intent i = new Intent(this, XcMusicService.class).setAction(ACTION_CMD).putExtra("cmd", cmd);
        return PendingIntent.getService(this, req, i,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void startForegroundCompat(Notification n) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIF_ID, n);
            }
        } catch (Exception e) {
            /* 通知权限被拒等极端情况：退普通通知保会话，不闪退 */
            try {
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(NOTIF_ID, n);
            } catch (Exception ignored) {}
        }
    }

    private void loadCover(final String url) {
        new Thread(() -> {
            Bitmap bmp = null;
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(8000);
                conn.setRequestProperty("User-Agent", "XiaoChatApp");
                try (InputStream in = conn.getInputStream()) {
                    Bitmap raw = BitmapFactory.decodeStream(in);
                    if (raw != null) {
                        int max = 512;
                        float scale = Math.min(1f, (float) max / Math.max(raw.getWidth(), raw.getHeight()));
                        bmp = scale < 1f
                                ? Bitmap.createScaledBitmap(raw,
                                        Math.max(1, Math.round(raw.getWidth() * scale)),
                                        Math.max(1, Math.round(raw.getHeight() * scale)), true)
                                : raw;
                    }
                }
            } catch (Exception ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
            final Bitmap got = bmp;
            main.post(() -> {
                if (!url.equals(coverUrl)) return; /* 已切歌，丢弃旧封面 */
                coverBmp = got;
                coverBmpUrl = url;
                pushSessionState();
                startForegroundCompat(buildNotification());
            });
        }, "xc-music-cover").start();
    }

    private void updateWakeLock() {
        try {
            if (playing) {
                if (wakeLock == null) {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm == null) return;
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "xiaochat:music");
                    wakeLock.setReferenceCounted(false);
                }
                wakeLock.acquire(30 * 60 * 1000L); /* 熄屏续播；每次更新续期 */
            } else if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {}
    }

    private void dispatch(String action, long seekSec) {
        try {
            JSONObject o = new JSONObject();
            o.put("action", action);
            if (seekSec >= 0) o.put("position", seekSec);
            MainActivity.dispatchMusicEvent(o.toString());
        } catch (Exception ignored) {}
    }

    private void shutdown() {
        playing = false;
        updateWakeLock();
        try { if (session != null) { session.setActive(false); session.release(); } } catch (Exception ignored) {}
        session = null;
        try { stopForeground(true); } catch (Exception ignored) {}
        stopSelf();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CH, "音乐播放", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("锁屏与通知栏音乐控制");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        /* 划掉最近任务不杀音乐（前台服务继续），用户在通知/应用内停止 */
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        updateWakeLock();
        try { if (session != null) session.release(); } catch (Exception ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
/* 小聊源流 · 山高水长，源头有记。⁠​‌​‌‌​​​​‌​​​​‌‌​​‌​‌‌​‌​‌​​‌‌‌‌​‌​‌​​‌​​‌​​‌​​‌​‌​​​‌‌‌​‌​​‌​​‌​‌​​‌‌‌​​​‌​‌‌​‌​​‌‌​​‌​​​‌‌​​​​​​‌‌​​‌​​​‌‌​‌‌​​​‌​‌‌​‌​‌​‌‌​‌​​‌​​‌‌​​​​‌​‌‌​‌​​‌‌​‌‌‌​‌​​​‌‌​​​‌‌​​‌‌​‌​​​​​‌⁠ */
