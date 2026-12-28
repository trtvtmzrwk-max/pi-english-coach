# pi-english-coach

在終端機裡練英文讀寫的 AI 教練。只連接你自己的 LLM API，適合公司私有部署的模型。

*An English reading and writing coach for the terminal, for Chinese-speaking learners. It runs on [pi](https://github.com/earendil-works/pi) and talks only to the LLM endpoint you configure. The Linux x86-64 package includes everything it needs.*

## 開始使用

1. 到 [Releases](https://github.com/trtvtmzrwk-max/pi-english-coach/releases/latest) 下載 `pi-english-coach-<版本>-linux-x64.tar.gz`。
2. 解壓並執行：

```bash
tar -xzf pi-english-coach-*-linux-x64.tar.gz
cd pi-english-coach-*-linux-x64
./bin/english-coach
```

第一次執行會問你 API 的格式、網址、模型名稱和金鑰。不需要安裝 Node、Python 或其他套件，目標機器也不需要連外網。

**系統需求**：x86-64 Linux，glibc 2.17 以上。Alpine 這類使用 musl 的系統不能直接執行。

## 上課

| 輸入 | 做什麼 |
|---|---|
| `/test` | 測程度，建議第一次先做 |
| `/write` | 給題目，改你寫的句子 |
| `/read` | 一篇短文和 3 個問題 |
| `/review` | 重練以前的錯誤 |
| `/progress` | 看學習紀錄 |
| `/profile` | 改程度、目標和解釋用的語言 |
| `/new`、`/quit` | 開新對話、離開 |

也可以直接貼上英文請它改，或用中文提問。它只改錯誤，不會把整篇重寫，每次最多講 3 個重點。

改過的錯誤會自動存下來，答對後在 1、2、4、7、15、30 天的間隔再出現，答錯就從頭開始。每次回覆後，程式會在背景再問一次模型，把剛才講的錯誤整理成紀錄，所以伺服器不需要支援工具呼叫（tool calling）。

其他指令：

```bash
./bin/english-coach -c                       # 繼續上次的對話
./bin/english-coach ask "改這句：He go home."  # 問一句就結束
./bin/english-coach @essay.txt               # 帶一個文字檔開始
./bin/english-coach check                    # 測試 API 和自動記錄
```

## 接上 API

執行 `english-coach setup`，或設定環境變數。環境變數優先。

| 變數 | 說明 |
|---|---|
| `COACH_API` | `openai-completions`（預設）、`openai-responses` 或 `anthropic-messages` |
| `COACH_BASE_URL` | OpenAI 格式通常以 `/v1` 結尾，例如 `http://10.0.0.5:8000/v1`；Anthropic 格式不含 `/v1/messages` |
| `COACH_MODEL` | 伺服器上的模型名稱 |
| `COACH_API_KEY` | 金鑰，不需要驗證就留空 |
| `COACH_CONTEXT_WINDOW` | 上下文長度，預設 `65536` |
| `COACH_MAX_TOKENS` | 每次回覆上限，預設 `8192`，包含模型的思考過程 |
| `COACH_IMAGES` | 模型能看圖片時設成 `1`，就能用 `@photo.jpg` 改手寫作文 |

**公司自簽憑證**：設定 `NODE_EXTRA_CA_CERTS=/path/to/ca.pem`。

## 資料和隱私

- 你寫的內容會送到你設定的 LLM API，不會送到其他地方。自動測試會在沒有外網的環境跑完整流程，並檢查程式沒有嘗試連接其他位址。
- 設定、金鑰、對話和學習紀錄都存在 `~/.pi-english-coach`，只有你的帳號能讀。金鑰是明文儲存的。
- pi 內建的檔案和指令工具都關閉了，模型不能讀寫你的檔案或執行指令。會上傳資料的 `/share` 和 `/bug` 也關閉了。
- 要刪除所有紀錄，刪掉 `~/.pi-english-coach` 就可以。

## 限制

- 只練讀和寫，沒有語音。
- 教學品質取決於你接的模型。實測 DeepSeek V4.1 Flash 改得穩定；太小的模型不適合，例如 Llama 3.1 8B 有時會把對的句子改成錯的。
- 程度和分數只是粗略估計。

## 自己打包

需要 `curl` 和 `tar`。腳本會下載 `pi.lock` 指定的 pi 版本並核對 SHA-256。

```bash
./scripts/build.sh
```

測試需要 Node 24 以上，互動測試另外需要 Python 和 `pyte`：

```bash
export COACH_BIN="$PWD/dist/pi-english-coach-$(cat VERSION)-linux-x64/bin/english-coach"
node --test test/*.test.ts
python3 test/tui.py
```

## 授權

[MIT](LICENSE)。套件內含的 pi 和其他元件見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
