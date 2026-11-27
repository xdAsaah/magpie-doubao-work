# Magpie Doubao Work Plugin · 豆包工作插件

[简体中文](README.md)

> **Self-hosted fork** of [3294798852/magpie-doubao-work](https://github.com/3294798852/magpie-doubao-work), adding tolerant parsing for tool calls wrapped in Markdown or prose (upstream [PR #3](https://github.com/3294798852/magpie-doubao-work/pull/3)), plus the long-thread 413/context-full fix:
>
> - request body cap 256 KB → 4 MB (`DOUBAO_WORK_MAX_BODY`, 64 KB–64 MB);
> - forwards the upstream model menu's `total_window_size`/`max_output_tokens` as the model `limit`;
> - message count cap 100 → 1000;
> - **the upstream full-projection limit is 262144 characters** (262144 ASCII succeeds, 262145 returns `710020202`): the plugin trims the oldest turns and oversized tool outputs to fit, and says so in the prompt; when the tool definitions alone exceed it, it returns an explicit `context_too_large` error.
>
> Pin the fixed tag:
>
> ```sh
> magpie plugin add github:xdAsaah/magpie-doubao-work#v0.6.3-xd3
> magpie plugin use "github:xdAsaah/magpie-doubao-work#v0.6.3-xd3" doubaowork
> ```
>
> For long threads, set this model's Codex window in Magpie to about **280000** (the upstream total window is ~300k, leaving room for the server prompt and output); otherwise Codex keeps growing toward 1M and hits the request-body cap. Note the per-request projection is still hard-capped at 262144 characters; the plugin trims automatically.

`magpie-doubao-work` adds the `doubaowork` provider to Magpie on Windows, Linux and macOS. It supports browser sign-in, account JSON import, account model discovery, text chat, streaming, quota readings and daily check-in.

## Install

Install a recent version of [Magpie](https://github.com/yetone/magpie), then run the following commands.

```sh
magpie plugin add github:3294798852/magpie-doubao-work
magpie plugin login doubaowork
```

You can also find it in Magpie's Plugins → Discover page. The provider is named “豆包工作 Doubao Work”. Select `doubaowork/<model-id>` using an ID from your account's model list.

## Search names and keywords

Both English and Chinese interfaces can find these names, aliases and phrases.

| Purpose | Search terms |
| --- | --- |
| Chinese names | `豆包`, `豆包工作`, `豆包插件`, `豆包工作插件` |
| English names | `Doubao`, `Doubao Work`, `Doubao Work Plugin` |
| Package identifiers | `magpie-doubao-work`, `doubao-work`, `doubaowork` |
| Provider | `Magpie provider plugin`, `provider plugin`, `供应商插件`, `Magpie 豆包工作` |
| Sign-in and import | `browser login`, `浏览器登录`, `JSON`, `导入` |
| Text and streaming | `OpenAI`, `text chat`, `SSE`, `streaming`, `流式` |
| Usage and rewards | `quotas`, `额度`, `daily check-in`, `自动签到` |
| Platforms | `Windows`, `Linux`, `macOS` |

The repository description, README, GitHub topics and package keywords carry bilingual search information. The plugin name and both localized summaries include the terms above and are tested against Magpie's actual search rule. Magpie currently matches contiguous phrases. Use one of the phrases above. Its discovery list reads repositories with the `magpie-plugin` topic, and refreshed listings use the current metadata.

## Sign-in and accounts

A graphical desktop needs Chrome or Edge. Chromium is supported on Linux. Sign-in opens a dedicated temporary browser session. After you complete the official login, the plugin verifies the account identity and lets Magpie store it.

On headless Linux, export an account JSON from version 0.5.2 or later of the [standalone Doubao Work gateway](https://github.com/3294798852/doubao-work-gateway), then use Magpie's account import entry. Magpie versions supporting provider-account imports also accept this command.

```sh
magpie accounts import doubaowork /absolute/path/doubao-accounts.json --yes
```

The plugin accepts v2/v3 account backups, with up to 20 accounts and 512 KB per file. Backups contain credentials and belong in a private directory. Set `DW_CHROME_BIN` or `DW_EDGE_BIN` in Magpie's launch environment to use a custom absolute browser path.

Magpie manages account switches, proxies, routing and check-in scheduling. Before claiming a daily reward, the plugin persists the submission state. Later attempts query the upstream result when a claim is still unconfirmed.

### 710022004 and device context

Version 0.6.3 browser sign-in obtains the session's website-issued Web ID, application ID and client version, and saves browser metadata, fingerprint and the issued context cookie. Models, chat, quota and check-in use the matching Web request profile. Browser sign-in works without the native Doubao client.

Older accounts missing device metadata automatically acquire and save Web context during normal loading when native metadata is unavailable. Complete native sessions retain their saved context. Both v2/v3 backups preserve the full session for another computer or a headless Linux server.

For an upstream `710022004`, complete the official verification with the same account, then test the model or send a new request. A complete successful reply clears the old verification state. A saved desktop session with continuing errors can be refreshed through browser sign-in. See the [device-context repair and validation](docs/web-device-context.md).

## Move from the gateway's bundled plugin

After installing this repository, users of the previous repository can select it to serve `doubaowork`.

```sh
magpie plugin add github:3294798852/magpie-doubao-work
magpie plugin use github:3294798852/magpie-doubao-work doubaowork
```

Check accounts and models on Magpie's provider page. The standalone gateway and its releases are maintained in [doubao-work-gateway](https://github.com/3294798852/doubao-work-gateway).

## Capabilities and verification

The plugin serves OpenAI-style text `chat/completions`, streaming and non-streaming responses, and upstream `reasoning_content`. Cancellation aborts the upstream request. Streaming follows consumer backpressure.

Version 0.6.0 supports client-side function tools with `auto`, `none`, `required`, named selection, parallel control and tool-result continuation. Both editions share protocol conversion and response encoding. Tool-only replies finish with `tool_calls`. The client executes tools, and tool requests are emitted after the complete response has been checked. See the [investigation and repair plan](docs/tool-calling.md).

Version 0.6.1 fixes premature SSE termination, missed full-message snapshots and duplicate mixed chunks. It also propagates standard upstream token usage. See the [short-response investigation and acceptance](docs/sse-output.md).

Constrained decoding with `strict=true`, custom grammar tools, structured output, images and workflows remain pending. Context and output limits are forwarded as `limit` when the upstream model menu provides them; they are not guessed otherwise.

To verify a source checkout, use Node.js 22 or newer and run the following commands.

```sh
npm run check
npm test
```

For the real Magpie Bun-host smoke test, set `MAGPIE_BUN_BIN` and `MAGPIE_HOST_FILE` to Bun and Magpie's `internal/plugin/host.js`, then run `npm run test:magpie-host`. See the [verification record](docs/verification.md) for results and search coverage.

## Source and license

The plugin was extracted from [doubao-work-gateway v0.5.0](https://github.com/3294798852/doubao-work-gateway/tree/v0.5.0). Original Magpie integration uses MIT. Inherited code and brand assets retain their upstream provenance and declarations. See [LICENSE](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
