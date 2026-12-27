/* Copyright (C) 2026 钟李 (XiaoChat)
 * SPDX-License-Identifier: AGPL-3.0-only
 * 小聊 XiaoChat 开源项目 · 原作者：钟李。保留本声明是许可证与 NOTICE 的要求；
 * “小聊/XiaoChat”名称与 Logo 商标不随代码许可证授权，见 TRADEMARK.md。 */
package com.xiaochat.app;

import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.util.Base64;
import android.webkit.SslErrorHandler;

import java.security.MessageDigest;
import java.security.cert.X509Certificate;

/**
 * v1.23.47 证书钉扎（双哈希备份）：当前证书 + 下一期证书两个 SPKI SHA-256。
 * 站长填入后生效：SSL 错误时仅当证书公钥哈希命中任一 pin 才放行，其余一律取消
 * （防中间人）。默认双 pin 为空 = 不启用（证书轮换期填错会全线断连，故不预置
 * 猜测值；填法：openssl s_client 取证书后算 SPKI sha256 base64，当前与备用各一）。
 * 令牌存储见 TokenStore：AndroidKeystore AES-256-GCM 加密 SharedPreferences
 * （EncryptedSharedPreferences 等价实现，无第三方依赖）。
 */
final class XcPinning1279 {
    private static final String PIN_CURRENT = ""; // 当前证书 SPKI SHA-256 (base64)
    private static final String PIN_NEXT = "";    // 下一期/备用证书 SPKI SHA-256 (base64)

    private XcPinning1279() {}

    static boolean enabled() { return !PIN_CURRENT.isEmpty() || !PIN_NEXT.isEmpty(); }

    static void onSslError(SslErrorHandler handler, SslError error) {
        try {
            if (enabled() && error != null) {
                SslCertificate cert = error.getCertificate();
                X509Certificate x509 = cert != null ? cert.getX509Certificate() : null;
                if (x509 != null) {
                    byte[] spki = x509.getPublicKey().getEncoded();
                    String pin = Base64.encodeToString(
                            MessageDigest.getInstance("SHA-256").digest(spki), Base64.NO_WRAP);
                    if (pin.equals(PIN_CURRENT) || pin.equals(PIN_NEXT)) { handler.proceed(); return; }
                }
            }
        } catch (Exception ignored) {}
        handler.cancel(); // 默认与不命中一律取消，绝不无条件 proceed
    }
}
