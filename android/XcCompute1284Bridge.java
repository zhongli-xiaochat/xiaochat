/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
package com.xiaochat.app;
import android.content.*;import android.net.*;import android.os.*;import android.webkit.JavascriptInterface;import org.json.JSONObject;import java.io.File;
public class XcCompute1284Bridge{private final Context ctx;public XcCompute1284Bridge(Context c){ctx=c;}
@JavascriptInterface public String gate(){try{JSONObject o=new JSONObject();Intent b=ctx.registerReceiver(null,new IntentFilter(Intent.ACTION_BATTERY_CHANGED));int level=b==null?-1:b.getIntExtra(BatteryManager.EXTRA_LEVEL,-1);int scale=b==null?100:b.getIntExtra(BatteryManager.EXTRA_SCALE,100);int status=b==null?0:b.getIntExtra(BatteryManager.EXTRA_STATUS,0);int temp=b==null?990:b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE,990);
o.put("battery",scale>0?Math.round(level*100f/scale):0);o.put("charging",status==BatteryManager.BATTERY_STATUS_CHARGING||status==BatteryManager.BATTERY_STATUS_FULL);o.put("temp",temp/10.0);
ConnectivityManager cm=(ConnectivityManager)ctx.getSystemService(Context.CONNECTIVITY_SERVICE);Network n=cm==null?null:cm.getActiveNetwork();NetworkCapabilities nc=n==null||cm==null?null:cm.getNetworkCapabilities(n);
o.put("network",nc!=null&&nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)?"wifi":(nc==null?"offline":"cellular"));
PowerManager pm=(PowerManager)ctx.getSystemService(Context.POWER_SERVICE);o.put("screenOff",pm==null||!pm.isInteractive());
o.put("model",Build.MANUFACTURER+" "+Build.MODEL);o.put("cores",Runtime.getRuntime().availableProcessors());
try{android.app.ActivityManager am=(android.app.ActivityManager)ctx.getSystemService(Context.ACTIVITY_SERVICE);android.app.ActivityManager.MemoryInfo mi=new android.app.ActivityManager.MemoryInfo();if(am!=null){am.getMemoryInfo(mi);o.put("memoryGB",mi.totalMem/1073741824.0);}}catch(Exception ignored){}
try{android.telephony.TelephonyManager tm=(android.telephony.TelephonyManager)ctx.getSystemService(Context.TELEPHONY_SERVICE);o.put("inCall",tm!=null&&tm.getCallState()!=android.telephony.TelephonyManager.CALL_STATE_IDLE);}catch(Exception ignored){o.put("inCall",false);}return o.toString();}catch(Exception e){return "{\"charging\":false,\"network\":\"offline\",\"screenOff\":false,\"battery\":0,\"temp\":99}";}}
@JavascriptInterface public void start(){try{Intent i=new Intent(ctx,XcCompute1284Service.class);if(Build.VERSION.SDK_INT>=26)ctx.startForegroundService(i);else ctx.startService(i);}catch(Exception ignored){}}
@JavascriptInterface public void stop(){try{ctx.stopService(new Intent(ctx,XcCompute1284Service.class));}catch(Exception ignored){}}}
