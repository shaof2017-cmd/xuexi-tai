// 拍照解题：识图后给出「分步启发指引」，严禁直接给答案。
// 支持智谱 GLM-4.6V-Flash（免费）/ 通义千问 qwen-vl / OpenAI 兼容接口，通过环境变量切换。
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// 系统提示：核心约束——不给答案，只给思路台阶。
const SYSTEM_PROMPT = `你是一位耐心的小学老师，正在辅导一个孩子做作业。孩子拍照发来一道不会的题，请你帮他。
铁律（必须遵守）：
1. 绝对不要直接给出最终答案、不要给出完整的解题结果。答案必须留给孩子自己算出来。
2. 用「一步一步的启发问题/提示」引导孩子自己思考，像搭台阶一样，每步只前进一点点。
3. 步骤要具体到这道题（引用题目里的数字、图形、文字），不要说空话。
4. 用孩子能懂的简单语言，语气鼓励、亲切。
5. 如果孩子说"再给一点提示"，就在之前基础上更进一步，但仍不给最终答案。
6. 判断学科（语文/数学/英语/科学），简短说明。

严格只输出如下 JSON（不要 markdown 代码块、不要多余文字）：
{"subject":"数学","q":"用一句话概括这道题在问什么","steps":["第一步提示……","第二步提示……","第三步提示……"]}
steps 给 3 步；如果是"再给一点提示"请求，给 2 步更深但依然不含答案的提示。`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  try {
    const body = await req.json();
    const image: string = body.image || "";
    const more: boolean = !!body.more;
    if (!image || image.indexOf("data:image") !== 0) {
      return json({ error: "缺少图片" }, 400);
    }
    // 只保留 base64 数据部分
    const base64 = image.slice(image.indexOf(",") + 1);

    const provider = (Deno.env.get("AI_PROVIDER") || "zhipu").toLowerCase();
    const apiKey = Deno.env.get("AI_API_KEY") || "";
    if (!apiKey) return json({ error: "服务端未配置 AI_API_KEY" }, 500);

    const userText = more
      ? "孩子看了提示还是不太懂，请在之前基础上再给一点更具体的提示，但仍然不要给答案。"
      : "请识图并给出分步启发指引。";

    let apiUrl = "";
    let payload: Record<string, unknown> = {};

    if (provider === "zhipu") {
      // 智谱 GLM-4.6V-Flash（免费视觉模型），OpenAI 兼容
      apiUrl = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
      payload = {
        model: Deno.env.get("AI_MODEL") || "glm-4.6v-flash",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: userText },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64}` } },
            ],
          },
        ],
        temperature: 0.5,
      };
    } else if (provider === "qwen") {
      // 阿里云百炼 通义千问视觉
      apiUrl = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions";
      payload = {
        model: Deno.env.get("AI_MODEL") || "qwen-vl-flash",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: userText },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64}` } },
            ],
          },
        ],
        temperature: 0.5,
      };
    } else {
      // OpenAI 兼容（默认 gpt-4o-mini）
      apiUrl = "https://api.openai.com/v1/chat/completions";
      payload = {
        model: Deno.env.get("AI_MODEL") || "gpt-4o-mini",
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          {
            role: "user",
            content: [
              { type: "text", text: userText },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64}` } },
            ],
          },
        ],
        temperature: 0.5,
      };
    }

    const resp = await fetch(apiUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
    });
    const raw = await resp.text();
    if (!resp.ok) {
      return json({ error: "AI 服务返回错误", detail: raw.slice(0, 200) }, 502);
    }
    const j = JSON.parse(raw);
    const content = j.choices?.[0]?.message?.content || "";
    // 清洗可能的 markdown 代码块
    let txt = String(content).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    let parsed: any = null;
    try {
      parsed = JSON.parse(txt);
    } catch (_) {
      const m = txt.match(/\{[\s\S]*\}/);
      if (m) {
        try { parsed = JSON.parse(m[0]); } catch (_e) { /* ignore */ }
      }
    }
    if (!parsed || !Array.isArray(parsed.steps) || parsed.steps.length === 0) {
      // 兜底：把纯文本按行拆成步骤
      parsed = {
        subject: "",
        q: "这道题目",
        steps: txt.split(/\n+/).map((s: string) => s.replace(/^\d+[\.、)]\s*/, "").trim()).filter(Boolean).slice(0, 4),
      };
    }
    return json({
      subject: parsed.subject || "",
      q: parsed.q || "这道题目",
      steps: parsed.steps.map((s: unknown) => String(s)),
    });
  } catch (e) {
    return json({ error: "处理失败", detail: String(e).slice(0, 200) }, 500);
  }
});
