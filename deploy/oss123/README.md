# v1.23 独立服务部署
按需启动，不用不启动：`bash install.sh cache`（Valkey）/ `turn`（coturn）/ `storage`（SeaweedFS）/ `im`（WuKongIM/OpenIM）/ `ai`（vLLM，需 GPU，2核2G 跑不了大模型）/ `chess`（Pikafish 占位，GPL 服务器可选）。
启动后到后台开源工坊给模块填地址，工坊健康检查变绿即接通；未部署时本地降级真跑，不影响现行功能。
