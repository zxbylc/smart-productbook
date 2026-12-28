# 第三方组件说明

本仓库提供项目源码，第三方运行时、构建工具和依赖在安装时获取。直接依赖的精确版本、来源和完整性校验值记录于 [package-lock.json](package-lock.json)。下游打包分发时请保留各依赖要求的许可证、声明及对应源码获取方式。

| 组件 | 用途 | 许可 |
| --- | --- | --- |
| React、React DOM、Three.js | 阅读器与三维交互 | MIT |
| Fastify、@fastify/cookie、@fastify/multipart、archiver | 服务、上传、压缩 | MIT |
| Vite、@vitejs/plugin-react | 构建 | MIT |
| @google/model-viewer、docx-preview、pdfjs-dist | 三维及文档预览 | Apache-2.0 |
| [occt-import-js](https://github.com/kovacsv/occt-import-js) | CAD 格式转换 | LGPL-2.1，另见包内 Open CASCADE 许可及例外 |

浏览器及服务器从 `node_modules/occt-import-js/dist` 加载独立的 JS 与 WASM 文件，未将该引擎合并进项目源码。该目录下的 `license.occt-import-js.txt` 与 `license.occt.txt` 随依赖安装。可替换为接口兼容的自行编译版本。

Windows 启动脚本从 [Node.js 官方发布目录](https://nodejs.org/dist/v24.22.3/) 获取便携运行时，其许可与第三方声明见运行时目录中的 LICENSE。可选的原生 Python 转换器需要另行准备兼容的 OCP 环境，默认使用 WASM 转换。
