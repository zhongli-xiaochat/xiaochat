/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
package com.xiaochat.app;
import android.app.*;import android.content.*;import android.os.*;
public class XcCompute1284Service extends Service{private BroadcastReceiver yieldReceiver;
public IBinder onBind(Intent i){return null;}
public void onCreate(){super.onCreate();/* v1.23.53 不要求息屏：亮屏/解锁不停止，用户可在算力中心随时停止 */}
public void onDestroy(){try{if(yieldReceiver!=null)unregisterReceiver(yieldReceiver);}catch(Exception ignored){}super.onDestroy();}
public int onStartCommand(Intent intent,int flags,int startId){String ch="xc_compute1284";NotificationManager nm=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
if(Build.VERSION.SDK_INT>=26&&nm!=null)nm.createNotificationChannel(new NotificationChannel(ch,"算力共享",NotificationManager.IMPORTANCE_LOW));
Intent open=new Intent(this,MainActivity.class);PendingIntent pi=PendingIntent.getActivity(this,1284,open,PendingIntent.FLAG_UPDATE_CURRENT|(Build.VERSION.SDK_INT>=23?PendingIntent.FLAG_IMMUTABLE:0));
Notification.Builder b=Build.VERSION.SDK_INT>=26?new Notification.Builder(this,ch):new Notification.Builder(this);
Notification n=b.setContentTitle("算力共享运行中").setContentText("不要求息屏，电量不低于20%即可运行，可在小聊算力中心停止").setSmallIcon(android.R.drawable.stat_notify_sync).setContentIntent(pi).setOngoing(true).build();
try{if(Build.VERSION.SDK_INT>=29)startForeground(1284,n,android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);else startForeground(1284,n);}catch(Exception e){try{startForeground(1284,n);}catch(Exception ignored){}}
return START_STICKY;}}
