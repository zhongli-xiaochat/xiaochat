@echo off
chcp 65001 >nul
setlocal EnableExtensions
title 小聊 XiaoChat 一键部署（Windows）

rem Copyright (C) 2026 钟李 (XiaoChat) - AGPL-3.0-only
rem 双击本文件：输入服务器 IP、SSH 用户名、域名（可空），自动把代码传到服务器并远程安装。
rem 本文件不保存密码；密码只在 SSH 连接时由你亲自输入，输入时屏幕不显示字符是正常的。

echo ============================================================
echo   小聊 XiaoChat 一键部署（Windows 双击版）
echo ============================================================
echo.
echo 准备工作：
echo   1. 一台 Ubuntu 22.04/24.04 服务器（建议 2 核 2GB 起）
echo   2. 服务器公网 IP、SSH 用户名（常见 root 或 ubuntu）和密码
echo   3. 域名可填可不填；填了请先把域名 A 记录解析到服务器 IP
echo   4. 云厂商安全组放行 22、80、443（不用域名还要放行 3000）
echo.

where ssh >nul 2>nul || (
  echo [错误] 没找到 ssh。Windows 10/11 一般自带 OpenSSH：
  echo        设置 - 应用 - 可选功能 - 添加 OpenSSH 客户端，装完重新双击本文件。
  pause
  exit /b 1
)
where scp >nul 2>nul || (
  echo [错误] 没找到 scp，请先安装 OpenSSH 客户端。
  pause
  exit /b 1
)
where tar >nul 2>nul || (
  echo [错误] 没找到 tar。Windows 10/11 一般自带；没有请升级系统或改用服务器上 git clone 部署。
  pause
  exit /b 1
)

set "ROOT=%~dp0.."
pushd "%ROOT%" || (
  echo [错误] 找不到项目根目录，请确认本文件在 deploy 文件夹里、没有被单独拷走。
  pause
  exit /b 1
)
if not exist "package.json" (
  echo [错误] 上级目录里没有 package.json，请把整个小聊仓库下载完整再双击。
  popd
  pause
  exit /b 1
)

set /p SERVER_IP=请输入服务器公网 IP（例如 203.0.113.10）：
if "%SERVER_IP%"=="" (
  echo [错误] 服务器 IP 不能为空。
  popd
  pause
  exit /b 1
)
set /p SSH_USER=请输入 SSH 用户名（直接回车默认 root）：
if "%SSH_USER%"=="" set "SSH_USER=root"
set /p DOMAIN=请输入域名（例如 chat.example.com；没有就直接回车）：
set "CERT_EMAIL="
if not "%DOMAIN%"=="" set /p CERT_EMAIL=请输入 HTTPS 证书通知邮箱（可直接回车跳过）：

echo.
echo 即将部署：
echo   服务器：%SSH_USER%@%SERVER_IP%
if "%DOMAIN%"=="" (
  echo   域名：无（装完用 http://%SERVER_IP%:3000 访问，仅适合临时测试）
) else (
  echo   域名：%DOMAIN%（将自动配 Nginx + HTTPS）
)
echo.
set /p CONFIRM=确认开始吗？[y/N]
if /i not "%CONFIRM%"=="y" (
  echo 已取消。
  popd
  pause
  exit /b 0
)

set "PKG=%TEMP%\xiaochat-src.tar.gz"
echo.
echo [1/4] 正在打包代码（排除 .git、data、uploads、node_modules、.env）...
if exist "%PKG%" del /q "%PKG%"
tar -czf "%PKG%" --exclude=.git --exclude=data --exclude=uploads --exclude=node_modules --exclude=.env --exclude=backup .
if errorlevel 1 (
  echo [错误] 打包失败。
  popd
  pause
  exit /b 1
)

echo.
echo [2/4] 正在上传代码到服务器（接下来可能要输入服务器密码，输入时不显示字符）...
scp "%PKG%" "%SSH_USER%@%SERVER_IP%:/tmp/xiaochat-src.tar.gz"
if errorlevel 1 (
  echo [错误] 上传失败。检查：IP 对不对、安全组放行 22 没有、用户名密码对不对。
  popd
  pause
  exit /b 1
)

echo.
echo [3/4] 正在服务器上解压并运行一键安装（可能再次要输入密码；sudo 密码一般和登录密码相同）...
set "REMOTE_CMD=rm -rf ~/xiaochat-src && mkdir -p ~/xiaochat-src && tar -xzf /tmp/xiaochat-src.tar.gz -C ~/xiaochat-src && cd ~/xiaochat-src && sudo bash deploy/install.sh --yes"
if not "%DOMAIN%"=="" set "REMOTE_CMD=%REMOTE_CMD% --domain %DOMAIN%"
if not "%CERT_EMAIL%"=="" set "REMOTE_CMD=%REMOTE_CMD% --email %CERT_EMAIL%"
ssh -t "%SSH_USER%@%SERVER_IP%" "%REMOTE_CMD%"
set "RC=%ERRORLEVEL%"

echo.
if "%RC%"=="0" (
  echo [4/4] 部署完成！
  if "%DOMAIN%"=="" (
    echo   前台：http://%SERVER_IP%:3000
    echo   后台：http://%SERVER_IP%:3000/admin
  ) else (
    echo   前台：https://%DOMAIN%
    echo   后台：https://%DOMAIN%/admin
  )
  echo.
  echo 下一步：打开前台注册你的账号，再按安装输出的命令把它提升为站长，
  echo 然后进后台开启 TOTP 二次验证、配置 AI 和邮件。
) else (
  echo [失败] 远程安装退出码 %RC%。把上面最后几十行报错截图留好，
  echo        对照 deploy\README.md 的“常见报错排查”处理；不要把 .env 或密码发给任何人。
)
popd
echo.
pause
endlocal
