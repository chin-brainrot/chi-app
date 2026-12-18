# PWA 圖示說明

本資料夾包含「西英中文科助手」Web App 的圖示（深綠底金邊書卷「文」字設計）：

- `icon.svg`：向量原檔（圓角）
- `icon-maskable.svg`：Android 自適應圖示向量原檔（無圓角、留有安全邊距）
- `icon-192.png`：192×192 PNG（Android／一般 PWA）
- `icon-512.png`：512×512 PNG（啟動畫面／高解像度）
- `icon-maskable-512.png`：512×512 PNG（Android maskable 圖示）
- `apple-touch-icon-180.png`：180×180 PNG（iPhone／iPad 主畫面圖示）

## 如何更換圖示

1. 準備一張 512×512 的正方形 PNG 圖片（例如校徽或中文科標誌）。
2. 如使用 macOS，可先覆蓋 `icon-512.png`，再在終端機執行：
   ```bash
   sips -z 192 192 icon-512.png --out icon-192.png
   sips -z 180 180 icon-512.png --out apple-touch-icon-180.png
   cp icon-512.png icon-maskable-512.png
   ```
3. 更換後，記得同步更新 `config.js` 的 `APP_VERSION` 與 `sw.js` 的 `SW_VERSION`，讓學生手機重新下載新圖示。
