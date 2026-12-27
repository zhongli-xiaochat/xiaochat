#!/bin/bash
# 独立服务健康检查（没装的跳过不报错）
check(){ name="$1"; url="$2"; if curl -s -m 3 -o /dev/null -w "%{http_code}" "$url" | grep -qE '^[23]'; then echo "OK   $name $url"; else echo "DOWN $name $url（未部署或未启动，本地降级运行）"; fi; }
check valkey-http http://127.0.0.1:6379/ || true
check seaweedfs http://127.0.0.1:9333/cluster/status
check wukongim http://127.0.0.1:5100/health
check openim http://127.0.0.1:10002/
check vllm-moss http://127.0.0.1:8000/health
echo "coturn: 用 turnutils_uclient 或后台填 turn:域名:3478 后在工坊健康检查"
