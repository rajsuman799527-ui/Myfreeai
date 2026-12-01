**English** · [简体中文](../../zh-cn/cli/01-generators.md)

# Setup generators

## Usage

```bash
npx myfreeai setup-claude        # wire Claude Code
npx myfreeai setup-codex         # wire Codex CLI
npx myfreeai setup-dsh           # wire DeepSeek Harness
npx myfreeai setup-mimo          # wire MiMo Code
npx myfreeai setup-atomcode      # wire AtomCode
npx myfreeai --dry-run setup-claude  # preview without writing
npx myfreeai setup-claude --model gpt-4o  # pin a model
npx myfreeai setup-claude --context-window max  # size Claude Code to your largest model
```

Every generator (`cli/src/tools.ts:52-622`) fetches the live catalog, resolves `--model` against the unfiltered catalog (`c942352`), backs up existing config with a timestamped copy, merges without clobbering unrelated keys, and writes with `0600`.

## Generator table

| Command | Target file | Protocol | Notes |
| --- | --- | --- | --- |
| `setup-claude` | `~/.claude/settings.json` | Anthropic Messages | `ANTHROPIC_BASE_URL`/`AUTH_TOKEN`/`MODEL`, `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1`, `launch` zero-persistence launcher |
| `setup-codex` | `~/.codex/config.toml` | OpenAI Responses | `[model_providers.myfreeai]` `wire_api=responses`, `launch-codex` launcher |
| `setup-cline` | `~/.config/Code/User/settings.json` | OpenAI Chat | Cline VS Code extension |
| `setup-continue` | `~/.continue/config.json` | OpenAI Chat | Continue ghost-text autocomplete |
| `setup-aider` | `~/.aider.conf.yml` | OpenAI Chat | Aider pair-programmer |
| `setup-opencode` | `~/.config/opencode/opencode.json` + key in `~/.local/share/opencode/auth.json` | OpenAI Chat | OpenCode agent |
| `setup-goose` | `~/.config/goose/config.yaml` | OpenAI Chat | Goose agent |
| `setup-qwen` | `~/.qwen/settings.json` | OpenAI/Gemini | Qwen Code, `/v1` or native `/v1beta` |
| `setup-roo` | `~/.config/roo/config.json` | OpenAI Chat | Roo Code |
| `setup-kilo` | `~/.config/kilo/config.json` | OpenAI Chat | Kilo Code |
| `setup-crush` | `~/.config/crush/config.json` | OpenAI Chat | Crush (charmbracelet) |
| `setup-dsh` | `~/.dsh/config.json` | OpenAI Chat | DeepSeek Harness (#995) |
| `setup-mimo` | `~/.config/mimocode/config.json` | OpenAI Chat | MiMo Code `~/.config/mimocode/config.json` `default_provider=myfreeai` + `[providers.myfreeai]` `type=openai` `base_url=/v1` `api_key` `model` `context_window` (#1003) |
| `setup-atomcode` | `~/.atomcode/config.toml` | OpenAI Chat | `default_model=myfreeai` + `[provider_accounts.myfreeai]` + `[models.myfreeai]`; preserves unrelated configuration |
| `setup-cursor` | guide only | OpenAI Chat | Manual `Cursor Settings → Models → Add Model` (no file) |
| `setup-generic` | guide only | OpenAI Chat | Any OpenAI-compatible client |

## Zero-persistence launchers

```bash
npx myfreeai launch            # injects MYFREEAI_API_KEY + model into `claude`
npx myfreeai launch-codex      # injects into `codex --profile NAME`
```

These do not write config files; they spawn the child process with `MYFREEAI_API_KEY`/`MYFREEAI_MODEL` in env only. Useful for ephemeral or shared machines.

## `myfreeai doctor`

```bash
npx myfreeai doctor
```

Proves a client's requests reach this gateway (checks routed `Authorization` header, catalog, live probe).

## Common flags

| Flag | Effect |
| --- | --- |
| `--dry-run` | Preview changes without writing; shows diff |
| `--model <id>` | Pin to a model (resolved against unfiltered catalog) |
| `--profile <name>` | Named profile (Codex `codex --profile NAME`, Claude `CLAUDE_CONFIG_DIR`) |
| `--context-window max\|<tokens>` | `setup-claude` and `launch` only. Sets `CLAUDE_CODE_AUTO_COMPACT_WINDOW`. Default: the `context_window` of `auto` (the window most of your models hold). `max`: the `max_context_window` of `auto` (your largest tool-capable model). See [Claude Code compacts near 105k](../troubleshooting/01-common-issues.md#claude-code-compacts-near-105k-tokens) |

## Related

- [Config files](02-config-files.md) — merge strategies, `tools.json`, adding a new generator.
- [Clients & agents](../clients/01-agent-clients.md) — per-agent wiring recipes, headerless URL tokens, MCP.
