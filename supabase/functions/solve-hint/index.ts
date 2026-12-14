// 数字人学习伙伴「小蓝」：多轮对话式解题辅导，坚持不直接给答案，搭台阶引导孩子自己想出来。
// 双通道均为永久免费、能看图、不扣费：智谱 GLM-4.6V-Flash（主）/ 硅基流动 GLM-4.1V-9B-Thinking（备）。
// 两通道都支持图片输入；任一路限流/失败自动切另一路，前端还有退避重试兜底。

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);

  try {
    const body = await req.json();
    const messages: any[] = Array.isArray(body.messages) ? body.messages : [];
    if (!messages.length) return json({ error: "缺少对话内容" }, 400);

    type Cand = { url: string; model: string; key: string; label: string };
    const chans: Cand[] = [];

    // 主通道：智谱（永久免费、能看图）
    const k1 = Deno.env.get("AI_API_KEY") || "";
    if (k1) chans.push({
      url: "https://open.bigmodel.cn/api/paas/v4/chat/completions",
      model: Deno.env.get("AI_MODEL") || "glm-4.6v-flash",
      key: k1,
      label: "zhipu",
    });

    // 备用通道：硅基流动（永久免费、能看图、1000RPM，超限只限流不扣费）
    const k2 = Deno.env.get("AI_API_KEY_2") || "";
    if (k2) chans.push({
      url: "https://api.siliconflow.cn/v1/chat/completions",
      model: Deno.env.get("AI_MODEL_2") || "THUDM/GLM-4.1V-9B-Thinking",
      key: k2,
      label: "siliconflow",
    });

    if (!chans.length) return json({ error: "服务端未配置 AI_API_KEY" }, 500);

    const payloadBase = {
      messages: [{ role: "system", content: SYSTEM_PROMPT }].concat(messages),
      temperature: 0.6,
    };

    let lastDetail = "";
    for (const cand of chans) {
      const payload = Object.assign({ model: cand.model }, payloadBase);
      try {
        const resp = await fetch(cand.url, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${cand.key}` },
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
    return json({ error: "AI 服务返回错误", detail: lastDetail }, 502);
  } catch (e) {
    return json({ error: "处理失败", detail: String(e).slice(0, 200) }, 500);
  }
});
