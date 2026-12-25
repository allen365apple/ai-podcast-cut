// 最後更新：2026-12-26 01:32（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：ChatGPT 也可以選模型
// 選 AI：工具列的小選單與設定畫面共用這一份。
//
// 前三個用各自的訂閱登入（本機裝的官方程式），最後一個是自己貼 API 金鑰。
// 每一列只回答「能不能用」；不能用的時候才出現那一行要貼的指令。
import { useCallback, useEffect, useState } from "react";
import { Check, Copy, RefreshCw, Trash2 } from "lucide-react";
import { api, type AppSettings } from "../api";
import { Badge, Button, Field, IconButton, Input, Segmented, Select, type BadgeTone } from "../ui/index";
import { copyToClipboard, toast } from "../ui";
import { useT } from "../i18n";
import { isApiBackendId, LLM_PRESETS, normalizeBase, type LlmBackend } from "../llm/presets";
import { aiState, useSettings, type AiState } from "../store/settings";

/** 安裝指令是各家官方的 Mac 版。 */
const SUBSCRIPTIONS = [
  { id: "claude", name: "Claude", hint: "用你的 Claude 訂閱（Claude Code）", install: "curl -fsSL https://claude.ai/install.sh | bash", login: "claude auth login" },
  { id: "codex", name: "ChatGPT", hint: "用你的 ChatGPT 訂閱（Codex）", install: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", login: "codex login" },
  { id: "antigravity", name: "Gemini", hint: "用你的 Google 帳號或訂閱（Antigravity）", install: "curl -fsSL https://antigravity.google/cli/install.sh | bash", login: "agy login" },
] as const;

const STATE: Record<AiState, { text: string; tone: BadgeTone }> = {
  ready: { text: "可以用", tone: "success" },
  login: { text: "要登入", tone: "warning" },
  missing: { text: "沒安裝", tone: "neutral" },
  unset: { text: "沒設定", tone: "neutral" },
  checking: { text: "檢查中", tone: "neutral" },
};

const CLAUDE_MODELS = [
  { value: "opus", label: "Opus", title: "最仔細，比較慢" },
  { value: "sonnet", label: "Sonnet", title: "一般用這個" },
  { value: "haiku", label: "Haiku", title: "最快" },
];

/** 空白＝照 codex 自己的設定，所以方案沒有這幾個模型的人也一定有得用。 */
const CHATGPT_MODELS = [
  { value: "", label: "預設", title: "跟你在 Codex 裡設定的一樣" },
  { value: "gpt-6.3-astra", label: "Astra", title: "最聰明，額度用得比較快" },
  { value: "gpt-6.2-sol", label: "Sol", title: "一般用這個" },
  { value: "gpt-6-luna", label: "Luna", title: "最快、最省額度" },
];

/** 名稱照 Google 的；同一集實測分別約 40 秒、100 秒、450 秒。 */
const GEMINI_MODELS = [
  { value: "", label: "Helium", title: "最快，一般用這個" },
  { value: "gemini-4-neon-medium", label: "Neon", title: "想得比較久，一集約兩分鐘" },
  { value: "gemini-4-carbon-medium", label: "Carbon", title: "想得最久，一集要七八分鐘" },
];

function Row({ name, hint, state, active, disabled, onPick }: { name: string; hint: string; state: AiState; active: boolean; disabled?: boolean; onPick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-disabled={disabled || undefined}
      title={hint}
      onClick={() => !disabled && onPick()}
      className={`flex h-9 w-full items-center gap-2.5 rounded px-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent/60 ${active ? "bg-fg/12 text-fg" : "text-fg/70 hover:bg-fg/5 hover:text-fg"}`}
    >
      <span className={`grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full border ${active ? "border-accent" : "border-fg/30"}`} aria-hidden>
        {active && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
      </span>
      <span className="flex-1 text-left">{name}</span>
      <Badge tone={STATE[state].tone}>{t(STATE[state].text)}</Badge>
    </button>
  );
}

export default function AiBackendSettings() {
  const t = useT();
  const s = useSettings((x) => x.s);
  const save = useSettings((x) => x.save);
  const claude = useSettings((x) => x.claude);
  const codex = useSettings((x) => x.codex);
  const agy = useSettings((x) => x.agy);
  const llm = useSettings((x) => x.llm);
  const probeAi = useSettings((x) => x.probeAi);
  const [checking, setChecking] = useState(false);
  const backend = s.agent_backend || "claude";
  const states = { claude, codex, agy, llm };

  const check = useCallback(async () => {
    setChecking(true);
    await probeAi();
    setChecking(false);
  }, [probeAi]);
  // 打開就重查一次：剛在終端機裝好或登入完回來，要看得到變化
  useEffect(() => void check(), [check]);

  const cli = SUBSCRIPTIONS.find((x) => x.id === backend);
  const cliState = cli ? aiState(cli.id, states) : null;
  const command = cliState === "missing" ? cli!.install : cliState === "login" ? cli!.login : null;
  const picker =
    backend === "claude"
      ? { options: CLAUDE_MODELS, value: s.claude_model || "sonnet", save: (v: string) => void save({ claude_model: v }) }
      : backend === "codex"
        ? { options: CHATGPT_MODELS, value: s.codex_model ?? "", save: (v: string) => void save({ codex_model: v }) }
        : backend === "antigravity"
          ? { options: GEMINI_MODELS, value: s.gemini_model ?? "", save: (v: string) => void save({ gemini_model: v }) }
          : null;
  const apiKind: LlmBackend = isApiBackendId(backend) ? backend : "openai-api";

  return (
    <div className="space-y-2">
      <div role="radiogroup" aria-label={t("AI")} className="space-y-0.5">
        {SUBSCRIPTIONS.map((x) => (
          <Row
            key={x.id}
            name={x.name}
            hint={t(x.hint)}
            state={aiState(x.id, states)}
            active={backend === x.id}
            // 查不到狀態＝這個版本的程式還不認得它，選了也不會動
            disabled={x.id === "antigravity" && !agy}
            onPick={() => void save({ agent_backend: x.id })}
          />
        ))}
        <Row name={t("API 金鑰")} hint={t("沒有訂閱才需要，用多少付多少")} state={aiState(apiKind, states)} active={isApiBackendId(backend)} onPick={() => void save({ agent_backend: apiKind })} />
      </div>

      {picker && cliState === "ready" && (
        <Segmented full tight ariaLabel={t("模型")} value={picker.value} onChange={picker.save} options={picker.options.map((m) => ({ ...m, label: t(m.label), title: t(m.title) }))} />
      )}

      {command && (
        <div className="space-y-1.5 px-1 pt-1">
          <div className="text-xs text-fg/60">{cliState === "missing" ? t("打開「終端機」，貼上這行安裝：") : t("打開「終端機」，貼上這行登入：")}</div>
          <div className="flex items-center gap-1">
            <code className="min-w-0 flex-1 select-all truncate rounded bg-inset px-2 py-1.5 font-mono text-[11px]" title={command}>
              {command}
            </code>
            <IconButton icon={Copy} label={t("複製")} onClick={() => void copyToClipboard(command)} />
            <IconButton icon={RefreshCw} label={t("好了，再檢查一次")} disabled={checking} className={checking ? "animate-spin" : ""} onClick={() => void check()} />
          </div>
        </div>
      )}

      {isApiBackendId(backend) && <ApiKeyForm key={backend} backend={backend} />}
    </div>
  );
}

const CUSTOM = "custom:";

/** 服務、金鑰、模型。金鑰只寫進系統鑰匙圈，前端拿不到內容，所以輸入框永遠是空的。 */
function ApiKeyForm({ backend }: { backend: LlmBackend }) {
  const t = useT();
  const s = useSettings((x) => x.s);
  const save = useSettings((x) => x.save);
  const status = useSettings((x) => x.llm[backend]);
  const probeLlm = useSettings((x) => x.probeLlm);
  const baseKey: keyof AppSettings = backend === "anthropic-api" ? "llm_anthropic_base_url" : "llm_openai_base_url";
  const modelKey: keyof AppSettings = backend === "anthropic-api" ? "llm_anthropic_model" : "llm_openai_model";
  const base = (s[baseKey] as string) ?? "";
  const savedModel = (s[modelKey] as string) ?? "";
  const preset = LLM_PRESETS.find((p) => p.backend === backend && normalizeBase(p.baseUrl) === normalizeBase(base));
  const [custom, setCustom] = useState(false);
  const [url, setUrl] = useState(base);
  const [model, setModel] = useState(savedModel);
  const [key, setKey] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [testing, setTesting] = useState(false);
  const showUrl = custom || !preset;
  useEffect(() => setUrl(base), [base]);
  useEffect(() => setModel(savedModel), [savedModel]);

  const put = async (p: Partial<AppSettings>) => {
    await save(p);
    await probeLlm((p.agent_backend as string) ?? backend);
  };

  const pickService = (value: string) => {
    setModels([]);
    if (value.startsWith(CUSTOM)) {
      setCustom(true);
      const kind = value.slice(CUSTOM.length);
      if (kind !== backend) void put({ agent_backend: kind });
      return;
    }
    setCustom(false);
    const p = LLM_PRESETS.find((x) => x.id === value);
    if (!p) return;
    const anthropic = p.backend === "anthropic-api";
    // 換一家，原本的模型名稱在那邊不存在；清掉也讓它在選好之前不會送出任何東西
    void put({
      agent_backend: p.backend,
      [anthropic ? "llm_anthropic_base_url" : "llm_openai_base_url"]: p.baseUrl,
      [anthropic ? "llm_anthropic_model" : "llm_openai_model"]: "",
    } as Partial<AppSettings>);
  };

  const loadModels = async () => {
    setTesting(true);
    try {
      const list = await api.llmListModels(backend, base);
      setModels(list);
      if (list.length) toast.success(t("連上了，選一個模型"));
      else toast.info(t("沒有拿到模型清單，請自己填模型名稱"));
    } catch {
      toast.error(t("連不上，檢查金鑰對不對"));
    } finally {
      setTesting(false);
    }
  };

  const saveKey = async (value: string) => {
    try {
      await api.llmKeySet(backend, value);
      setKey("");
      await probeLlm(backend);
      if (value) await loadModels();
      else toast.success(t("金鑰已清除"));
    } catch {
      toast.error(t("金鑰寫入失敗"));
    }
  };

  const hasKey = !!status?.has_key;
  return (
    <div className="space-y-2.5 px-1 pt-1">
      <Field label={t("服務")}>
        <Select value={showUrl ? CUSTOM + backend : preset!.id} onChange={(e) => pickService(e.target.value)}>
          {LLM_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {p.local ? t("（自己的電腦）") : p.id === "deepseek-anthropic" ? t("（Anthropic 格式）") : ""}
            </option>
          ))}
          <option value={`${CUSTOM}openai-api`}>{t("其他（OpenAI 格式）")}</option>
          <option value={`${CUSTOM}anthropic-api`}>{t("其他（Anthropic 格式）")}</option>
        </Select>
      </Field>

      {showUrl && (
        <Field label={t("網址")}>
          <Input value={url} placeholder="https://…/v1" spellCheck={false} onChange={(e) => setUrl(e.target.value)} onBlur={() => url.trim() !== base && void put({ [baseKey]: url.trim() } as Partial<AppSettings>)} />
        </Field>
      )}

      {!status?.local && (
        <Field label={t("金鑰")} hint={t("存在這台電腦的鑰匙圈")}>
          <div className="flex items-center gap-1">
            <Input
              type="password"
              className="flex-1"
              value={key}
              placeholder={hasKey ? t("已經存好了") : t("貼上金鑰")}
              onChange={(e) => setKey(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && key.trim() && void saveKey(key.trim())}
            />
            {key.trim() ? (
              <IconButton icon={Check} label={t("儲存")} onClick={() => void saveKey(key.trim())} />
            ) : (
              hasKey && <IconButton icon={Trash2} label={t("清除")} onClick={() => void saveKey("")} />
            )}
          </div>
        </Field>
      )}

      <Field label={t("模型")}>
        <div className="flex gap-1">
          {models.length > 0 ? (
            <div className="min-w-0 flex-1">
              <Select value={savedModel} onChange={(e) => void put({ [modelKey]: e.target.value } as Partial<AppSettings>)}>
                {!models.includes(savedModel) && <option value={savedModel}>{savedModel || t("選一個")}</option>}
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            </div>
          ) : (
            <Input className="flex-1" value={model} placeholder={t("模型名稱")} spellCheck={false} onChange={(e) => setModel(e.target.value)} onBlur={() => model.trim() !== savedModel && void put({ [modelKey]: model.trim() } as Partial<AppSettings>)} />
          )}
          <Button size="sm" loading={testing} disabled={!base.trim() || (!hasKey && !status?.local)} onClick={() => void loadModels()}>
            {t("列出模型")}
          </Button>
        </div>
      </Field>
    </div>
  );
}
