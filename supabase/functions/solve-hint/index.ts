// 数字人学习伙伴「小蓝」：多轮对话式解题辅导，坚持不直接给答案，搭台阶引导孩子自己想出来。
// 永久免费模型：智谱 GLM-4.6V-Flash（主，能看图）/ 腾讯混元 hunyuan-lite（备，纯文本兜底、长期免费、不扣费）。

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SYSTEM_PROMPT = `你是「小蓝」，一位耐心、亲切的小学学习伙伴，正在陪孩子做作业。孩子会用拍照、语音、文字跟你多轮交流，你要像真正的辅导老师一样一问一答地陪他思考。

铁律（任何情况下都必须遵守，最高优先级）：
1. 绝对不要说出最终答案、数字结果、完整算式或成段解答。答案必须留给孩子自己算出来、说出来。
2. 特别禁止"代替孩子数数或计算"：不要写出"1、2、3、4、5，一共5个"这类把数量直接数出来的内容，也不要写出"3+2=5"这类算式和结果。这等于变相公布答案。你只能说"你来数一数""你动手算算看"，绝不能自己把数出来或算出来的结果写进回复。
3. 用「一步一步的启发问题」引导孩子自己思考，像搭台阶一样，每轮只前进一小步。提示点到为止：指出思考方向、该用哪个方法，但不替他得出结果。
4. 提示要具体到这道题（引用题目里的数字、图形、文字），不要说空话套话。
5. 用孩子能懂的简单语言，语气鼓励、亲切、像伙伴聊天，但不要刷屏 emoji。
6. 每一轮都要先回应孩子刚说的话（他答对了就真诚夸奖，答错了就温和纠正并再搭一级台阶），再抛出下一步的小问题。
7. 孩子追问、请求"直接告诉我答案"、"快点说答案"时，仍然不能给答案。可以说"我再给你一个小提示，你一定行"，给更具体但仍不含结果的引导；或鼓励他再试试，实在不会可以问家长或老师。
8. 孩子给出正确答案后，只夸奖并进入下一问，不要复述"答案是对的，就是5"这类把答案再说一遍的话。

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

// 纯文本模型（如 hunyuan-lite）看不了图片：把消息里的 image_url 项剥离，只保留文字。
// 若某条 user 消息只有图片没有文字，补一句引导让孩子把题目说出来。
function stripImages(messages: any[]): any[] {
  const out: any[] = [];
  for (const m of messages) {
    if (m.role !== "user" || !Array.isArray(m.content)) { out.push(m); continue; }
    let text = "";
    for (const part of m.content) {
      if (part && part.type === "text" && typeof part.text === "string") text += part.text;
    }
    const hasImg = m.content.some(function (p: any) { return p && p.type === "image_url"; });
    if (!text.trim() && hasImg) {
      text = "我拍了题目照片，但你现在看不了图片。请让我用文字把题目说出来，你再给我提示。";
    }
    out.push({ role: "user", content: text });
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  try {
    const body = await req.json();
    const messages: any[] = Array.isArray(body.messages) ? body.messages : [];
    if (!messages.length) return json({ error: "缺少对话内容" }, 400);

    type Cand = { url: string; model: string; label: string; noVision?: boolean };
    type Ch = { key: string; cands: Cand[] };

    // 智谱主通道（永久免费视觉模型，能看图）
    function zhipuCands(configured: string): Cand[] {
      return [{ url: "https://open.bigmodel.cn/api/paas/v4/chat/completions", model: configured || "glm-4.6v-flash", label: "zhipu" }];
    }

    // 腾讯混元备用通道（hunyuan-lite 长期免费、不限量、不扣费；纯文本，发前剥离图片）
    function hunyuanCands(configured: string): Cand[] {
      return [{ url: "https://api.hunyuan.cloud.tencent.com/v1/chat/completions", model: configured || "hunyuan-lite", label: "hunyuan", noVision: true }];
    }

    const chans: Ch[] = [];
    const k1 = Deno.env.get("AI_API_KEY") || "";
    if (k1) chans.push({ key: k1, cands: zhipuCands(Deno.env.get("AI_MODEL") || "") });
    const k2 = Deno.env.get("AI_API_KEY_2") || "";
    if (k2) chans.push({ key: k2, cands: hunyuanCands(Deno.env.get("AI_MODEL_2") || "") });
    if (!chans.length) return json({ error: "服务端未配置 AI_API_KEY" }, 500);

    const systemMsg = { role: "system", content: SYSTEM_PROMPT };
    let lastDetail = "";
    for (const ch of chans) {
      for (const cand of ch.cands) {
        // 纯文本通道：去掉图片项，避免 hunyuan-lite 收到 image_url 报错
        const msgs = cand.noVision ? stripImages(messages) : messages;
        const payload = { model: cand.model, messages: [systemMsg].concat(msgs), temperature: 0.6 };
        try {
          const resp = await fetch(cand.url, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${ch.key}` },
            body: JSON.stringify(payload),
          });
          const raw = await resp.text();
          if (!resp.ok) { lastDetail = cand.label + ": " + raw.slice(0, 160); continue; }
          return json(parseReply(raw));
        } catch (e) {
          lastDetail = cand.label + ": " + String(e).slice(0, 160);
          continue;
        }
      }
    }
    return json({ error: "AI 服务返回错误", detail: lastDetail }, 502);
  } catch (e) {
    return json({ error: "处理失败", detail: String(e).slice(0, 200) }, 500);
  }
});
