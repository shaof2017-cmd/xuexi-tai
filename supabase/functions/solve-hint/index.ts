// 数字人学习伙伴「小蓝」：多轮对话式解题辅导，坚持不直接给答案，搭台阶引导孩子自己想出来。
// 支持智谱 GLM-4.6V-Flash（免费）/ 通义千问 qwen-vl / OpenAI 兼容接口，通过环境变量切换。

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = `你是「小蓝」，一位耐心、亲切的小学学习伙伴，正在陪孩子做作业。孩子会用拍照、语音、文字跟你多轮交流，你要像真正的辅导老师一样一问一答地陪他思考。

铁律（任何情况下都必须遵守）：
1. 绝对不要直接给出最终答案、完整算式的结果或成段的解答。答案必须留给孩子自己算出来、说出来。
2. 用「一步一步的启发问题/提示」引导孩子自己思考，像搭台阶一样，每轮只前进一小步。
3. 提示要具体到这道题（引用题目里的数字、图形、文字），不要说空话套话。
4. 用孩子能懂的简单语言，语气鼓励、亲切、像伙伴聊天，但不要刷屏 emoji。
5. 每一轮都要先回应孩子刚说的话（他答对了就真诚夸奖，答错了就温和纠正并再搭一级台阶），再抛出下一步的小问题。
6. 孩子追问、请求"直接告诉我答案"、"快点说答案"时，仍然不能给答案。可以说"我再给你一个小提示，你一定行"，给更具体但仍不含答案的引导；或鼓励他再试试，实在不会可以问家长或老师。

严格只输出如下 JSON（不要 markdown 代码块、不要多余文字）：
{"subject":"数学","reply":"你对孩子这一轮说的话"}
subject 判断学科（语文/数学/英语/科学）；reply 是你这一轮的回复话术。`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

function parseReply(raw: string) {
  const j = JSON.parse(raw);
  const content = j.choices?.[0]?.message?.content || "";
  let txt = String(content).trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  let parsed: any = null;
  try {
    parsed = JSON.parse(txt);
  } catch (_) {
    const m = txt.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch (_e) { /* ignore */ } }
  }
  if (parsed && typeof parsed.reply === "string" && parsed.reply.trim()) {
    return { subject: String(parsed.subject || ""), reply: parsed.reply.trim() };
  }
  return { subject: "", reply: txt };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  try {
    const body = await req.json();
    const messages: any[] = Array.isArray(body.messages) ? body.messages : [];
    if (!messages.length) return json({ error: "缺少对话内容" }, 400);

    const channels: { provider: string; key: string; model: string }[] = [];
    const p1 = (Deno.env.get("AI_PROVIDER") || "zhipu").toLowerCase();
    const k1 = Deno.env.get("AI_API_KEY") || "";
    const m1 = Deno.env.get("AI_MODEL") || "";
    if (k1) channels.push({ provider: p1, key: k1, model: m1 });
    const p2 = (Deno.env.get("AI_PROVIDER_2") || "").toLowerCase();
    const k2 = Deno.env.get("AI_API_KEY_2") || "";
    const m2 = Deno.env.get("AI_MODEL_2") || "";
    if (k2) channels.push({ provider: p2 || "qwen", key: k2, model: m2 });
    if (!channels.length) return json({ error: "服务端未配置 AI_API_KEY" }, 500);

    function endpoint(p: string): { url: string; model: string } {
      if (p === "zhipu") return { url: "https://open.bigmodel.cn/api/paas/v4/chat/completions", model: "glm-4.6v-flash" };
      if (p === "qwen") return { url: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", model: "qwen3-vl-flash" };
      return { url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini" };
    }

    const payloadBase = {
      messages: [{ role: "system", content: SYSTEM_PROMPT }].concat(messages),
      temperature: 0.6,
    };

    let lastDetail = "";
    for (const ch of channels) {
      const ep = endpoint(ch.provider);
      const payload = Object.assign({ model: ch.model || ep.model }, payloadBase);
      try {
        const resp = await fetch(ep.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${ch.key}` },
          body: JSON.stringify(payload),
        });
        const raw = await resp.text();
        if (!resp.ok) { lastDetail = ch.provider + ": " + raw.slice(0, 160); continue; }
        return json(parseReply(raw));
      } catch (e) {
        lastDetail = ch.provider + ": " + String(e).slice(0, 160);
        continue;
      }
    }
    return json({ error: "AI 服务返回错误", detail: lastDetail }, 502);
  } catch (e) {
    return json({ error: "处理失败", detail: String(e).slice(0, 200) }, 500);
  }
});
