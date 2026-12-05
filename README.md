# YTM 靈動歌詞 — iPhone PWA 版 YouTube Music 同步歌詞播放器

> 免安裝、開啟 Safari「加入主畫面」即可享受全螢幕原生級體驗的 YouTube Music 靈動歌詞介面。

🌐 **線上立即體驗（GitHub Pages）**：https://k9669.github.io/ytmusic-lyrics-pwa/

---

## 核心功能

- **Google / YouTube 帳號連結（OAuth 2.0 + YouTube Data API v3）**：免後端伺服器，直接連結您的 Google / YouTube 帳號同步**公開、不公開與私人歌單**、「喜歡的音樂」清單，並可在頁內直接搜尋音樂播放或加入待播（附 3 分鐘免費 Client ID 設定精靈與 iPhone 彈窗／跳轉雙模式登入）。
- **YouTube Music 單曲與歌單連結播放**：支援直接貼上 `music.youtube.com/watch?v=...`、`music.youtube.com/playlist?list=...`、`music.youtube.com/browse/VL...`、`youtu.be/...` 以及 iOS 分享選單整段文字，同時支援多曲目歌單切換與自訂待播清單。
- **LRCLIB 智慧同步歌詞匹配**：自動清理 YouTube 影片標題雜訊、依據曲長精準匹配最合拍的同步版本，支援標準 LRC 與 Enhanced LRC 逐字時間軸，並內建手動搜尋與多版本歌詞切換。
- **自動繁體中文雙語翻譯與日 / 韓 / 華羅馬拼音**：智慧判斷整曲與單行語種（日文、韓文、華語、英語等），自動呈現繁體中文翻譯以及日文 Romaji、韓文羅馬拼音與漢語拼音，支援獨立開關與離線本地快取。
- **專輯封面流光背景**：透過 Canvas 即時萃取專輯主色調與雙層柔焦封面軌道，搭配微顆粒質感與動態狀態列色彩（`theme-color`）。
- **景深模糊（Depth of Field）**：非演唱行依距離自動層級虛化，聚焦正在演唱的歌詞；手指滑動瀏覽時即時清晰解除模糊，點擊任意行即可跳轉播放。
- **60fps 逐字卡拉 OK 輝光掃描**：內建高精度時間軸插值器，克服 YouTube IFrame 進度更新間隔，流暢呈現逐字柔光推進與間奏呼吸三點指示。
- **歌詞時間偏移微調（±10s）**：支援 `±0.1s` / `±0.5s` 快捷微調與滑桿，並依曲目獨立記憶偏移設定。
- **頁內可展開靈動膠囊（Dynamic Capsule）**：收合時呈現即時四段波形與目前曲目資訊，展開後可直接貼上連結、瀏覽「我的音樂（歌單／喜歡／搜歌）」、切換待播／最近播放、開啟迷你影片預覽與一鍵分享。
- **iOS 加入主畫面全螢幕 PWA**：完整支援 `viewport-fit=cover`、安全區自適應、離線殼層快取（Service Worker）、Media Session 鎖定畫面資訊與螢幕恆亮（Screen Wake Lock）。

---

## 連結您的 Google / YouTube 帳號（3 分鐘免費設定）

1. 前往 [Google Cloud Console](https://console.cloud.google.com/apis/library/youtube.googleapis.com) 建立免費專案並啟用 **YouTube Data API v3**。
2. 到 **API 和服務 → OAuth 同意畫面** 選擇「外部（External）」，將您自己的 Gmail 加入「**測試使用者**」（不需發布送審，永久免費自用）。
3. 到 [憑證頁面](https://console.cloud.google.com/apis/credentials) 建立「**OAuth 用戶端 ID**」（類型選「網頁應用程式」），分別填入：
   - **已授權的 JavaScript 來源**：`https://k9669.github.io`
   - **已授權的重新導向 URI**：`https://k9669.github.io/ytmusic-lyrics-pwa/`
4. 複製產生的 `...apps.googleusercontent.com` 用戶端 ID，回到本 PWA 點擊「**連結 Google / YouTube 帳號**」貼上並登入即可同步所有公開／私人歌單與喜歡的音樂！

---

## iPhone 全螢幕 PWA 使用方式

1. 使用 iPhone **Safari** 開啟：https://k9669.github.io/ytmusic-lyrics-pwa/
2. 點擊底部工具列的 **分享** 按鈕。
3. 選擇 **「加入主畫面」** → 點擊右上角 **「新增」**。
4. 從主畫面啟動「靈動歌詞」，可直接登入 Google 帳號瀏覽自己的歌單，或在 YouTube Music 複製連結後點上方靈動膠囊「貼上」播放。

> 💡 **iOS 捷徑與免重填小技巧**：本網站支援 `?url=<YouTube Music 連結>`、`?v=<VideoID>`、`?list=<PlaylistID>` 以及 `?client_id=<ClientID>`（登入後可在帳號頁一鍵複製免重填網址給主畫面 PWA 使用）。

---

## 技術架構

純靜態前端（Zero-build Vanilla HTML / CSS / ES Modules），直接由 GitHub Pages 部署：

- `index.html` / `css/styles.css`：iOS Liquid Glass 介面、流光背景、靈動膠囊與 60fps 卡拉 OK 樣式系統
- `js/youtube-auth.js`：Google OAuth 2.0（GIS 彈窗＋iOS 跳轉雙模式）與 YouTube Data API v3 歌單／喜歡／搜歌客戶端
- `js/url-parser.js`：YouTube / YouTube Music 單曲、歌單與分享文字解析器
- `js/color-engine.js`：高畫質封面解析與 Canvas 色彩萃取引擎
- `js/lrc-engine.js`：LRCLIB 曲長加權匹配、LRC / Enhanced-LRC 解析與卡拉 OK 分詞引擎
- `js/translate-engine.js`：多語偵測、批次繁體中文翻譯、日韓華羅馬拼音、離線韓／假名回退與本地 LRU 快取
- `js/player-engine.js`：YouTube IFrame API 封裝、歌單待播管理、60fps 時鐘插值、iOS 音訊解鎖提示與 Wake Lock
- `js/renderer.js`：景深模糊、逐字卡拉 OK 掃描與觸控自動清晰瀏覽渲染器
- `manifest.webmanifest` / `sw.js` / `icons/`：完整 iOS & 標準 PWA 清單與高解析圖示
