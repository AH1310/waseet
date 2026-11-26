const headersJson = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: headersJson });

function serviceHeaders(env, extra = {}) {
  return { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json", ...extra };
}

async function supa(env, path, options = {}) {
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const response = await fetch(`${base}${path}`, { ...options, headers: serviceHeaders(env, options.headers || {}) });
  const text = await response.text();
  let body; try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!response.ok) throw new Error(body?.message || body?.msg || `Supabase returned ${response.status}`);
  return body;
}

async function currentUser(request, env) {
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` } });
  if (!response.ok) return null;
  return response.json();
}

async function adminUser(request, env) {
  const user = await currentUser(request, env);
  if (!user) return null;
  const rows = await supa(env, `/rest/v1/admin_roles?user_id=eq.${encodeURIComponent(user.id)}&select=user_id&limit=1`);
  return rows?.length ? user : null;
}

async function requireAdmin(request, env) {
  const user = await adminUser(request, env);
  if (!user) throw new Response(JSON.stringify({ error: "صلاحية الإدارة مطلوبة." }), { status: 403, headers: headersJson });
  return user;
}

async function audit(env, adminId, action, resourceId = null, detail = null) {
  await supa(env, "/rest/v1/admin_audit_log", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ admin_id: adminId, action, resource_id: resourceId, detail }) });
}

async function adminRoute(request, env, url) {
  const admin = await requireAdmin(request, env);
  const path = url.pathname;
  if (path === "/api/admin/session" && request.method === "GET") return reply({ admin: true, email: admin.email });

  if (path === "/api/admin/summary" && request.method === "GET") {
    const [stats, users, reports] = await Promise.all([
      supa(env, "/rest/v1/site_daily_stats?select=visit_date,page_views,unique_visitors&order=visit_date.desc&limit=30"),
      supa(env, "/rest/v1/profiles?select=id&limit=10000"),
      supa(env, "/rest/v1/reports?select=id&status=in.(open,reviewing)&limit=10000")
    ]);
    return reply({ pageViews: stats.reduce((n, row) => n + Number(row.page_views || 0), 0), uniqueVisitors: stats.reduce((n, row) => n + Number(row.unique_visitors || 0), 0), users: users.length, openReports: reports.length });
  }

  if (path === "/api/admin/tickets" && request.method === "GET") return reply({ items: await supa(env, "/rest/v1/feedback_tickets?select=*&order=created_at.desc&limit=100") });
  if (path === "/api/admin/reports" && request.method === "GET") return reply({ items: await supa(env, "/rest/v1/reports?select=*&order=created_at.desc&limit=100") });
  if (path === "/api/admin/conversations" && request.method === "GET") return reply({ items: await supa(env, "/rest/v1/conversations?select=id,listing_id,created_by,created_at&order=created_at.desc&limit=100") });

  let match = path.match(/^\/api\/admin\/conversations\/([0-9a-f-]+)\/messages$/i);
  if (match && request.method === "GET") {
    const id = match[1];
    await audit(env, admin.id, "chat_messages_reviewed", id, "Admin reviewed conversation messages for safety/moderation.");
    return reply({ items: await supa(env, `/rest/v1/messages?conversation_id=eq.${encodeURIComponent(id)}&select=id,sender_id,body,created_at&order=created_at.asc&limit=500`) });
  }

  match = path.match(/^\/api\/admin\/tickets\/([0-9a-f-]+)$/i);
  if (match && request.method === "PATCH") {
    const body = await request.json();
    if (!["open", "reviewing", "resolved", "closed"].includes(body.status)) return reply({ error: "حالة غير صالحة." }, 400);
    await supa(env, `/rest/v1/feedback_tickets?id=eq.${encodeURIComponent(match[1])}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: body.status }) });
    await audit(env, admin.id, "feedback_status_updated", match[1], body.status);
    return reply({ ok: true });
  }

  match = path.match(/^\/api\/admin\/tickets\/([0-9a-f-]+)\/notes$/i);
  if (match && request.method === "POST") {
    const body = await request.json(); const note = String(body.note || "").trim();
    if (!note || note.length > 5000) return reply({ error: "اكتب ملاحظة حتى 5000 حرف." }, 400);
    await supa(env, "/rest/v1/feedback_admin_notes", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ ticket_id: match[1], admin_id: admin.id, note }) });
    await audit(env, admin.id, "internal_feedback_note_added", match[1]);
    return reply({ ok: true });
  }

  match = path.match(/^\/api\/admin\/reports\/([0-9a-f-]+)$/i);
  if (match && request.method === "PATCH") {
    const body = await request.json();
    if (!["open", "reviewing", "resolved", "dismissed"].includes(body.status)) return reply({ error: "حالة غير صالحة." }, 400);
    await supa(env, `/rest/v1/reports?id=eq.${encodeURIComponent(match[1])}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: body.status, resolved_at: ["resolved", "dismissed"].includes(body.status) ? new Date().toISOString() : null }) });
    await audit(env, admin.id, "report_status_updated", match[1], body.status);
    return reply({ ok: true });
  }

  if (path === "/api/admin/notifications" && request.method === "POST") {
    const body = await request.json(); const audience = body.audience;
    const title = String(body.title || "").trim(); const text = String(body.body || "").trim();
    if (!title || !text || title.length > 160 || text.length > 3000) return reply({ error: "العنوان والنص مطلوبان وبطول مناسب." }, 400);
    if (!["single", "selected", "all"].includes(audience)) return reply({ error: "نوع الجمهور غير صالح." }, 400);
    let ids = [];
    if (audience === "all") {
      const profiles = await supa(env, "/rest/v1/profiles?select=id&limit=10000"); ids = profiles.map((p) => p.id);
    } else {
      ids = [...new Set((Array.isArray(body.recipients) ? body.recipients : []).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
      if (audience === "single" && ids.length !== 1) return reply({ error: "حدد مستخدمًا واحدًا بالضبط." }, 400);
      if (audience === "selected" && (ids.length < 1 || ids.length > 500)) return reply({ error: "حدد من 1 إلى 500 مستخدم." }, 400);
    }
    if (!ids.length) return reply({ error: "لا يوجد مستلمون." }, 400);
    const campaign = await supa(env, "/rest/v1/notification_campaigns", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify({ created_by: admin.id, audience, title, body: text }) });
    const campaignId = campaign?.[0]?.id;
    for (let i = 0; i < ids.length; i += 500) {
      const rows = ids.slice(i, i + 500).map((user_id) => ({ user_id, campaign_id: campaignId, kind: "admin", title, body: text }));
      await supa(env, "/rest/v1/notifications", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows) });
    }
    await audit(env, admin.id, "notification_campaign_sent", campaignId, `${audience}:${ids.length}`);
    return reply({ sent: ids.length });
  }

  return reply({ error: "المسار غير موجود." }, 404);
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": url.origin, "access-control-allow-methods": "GET,POST,PATCH,OPTIONS", "access-control-allow-headers": "authorization,content-type" } });
  if (url.pathname === "/api/config" && request.method === "GET") return reply({ url: env.SUPABASE_URL, key: env.SUPABASE_PUBLISHABLE_KEY });
  if (url.pathname === "/api/visit" && request.method === "POST") {
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return reply({ error: "Origin not allowed" }, 403);
    const day = new Date().toISOString().slice(0, 10);
    const priorDay = request.headers.get("Cookie")?.match(/(?:^|;\s*)waseet_seen=([0-9-]+)/)?.[1];
    await supa(env, "/rest/v1/rpc/record_site_visit", { method: "POST", body: JSON.stringify({ p_visit_date: day, p_is_unique: priorDay !== day }) });
    return new Response(JSON.stringify({ ok: true }), { headers: { ...headersJson, "set-cookie": `waseet_seen=${day}; Path=/; Max-Age=86400; Secure; SameSite=Lax; HttpOnly` } });
  }
  if (url.pathname.startsWith("/api/admin/")) return adminRoute(request, env, url);
  return reply({ error: "المسار غير موجود." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SERVICE_ROLE_KEY) return reply({ error: "إعدادات ربط Supabase غير مكتملة في Cloudflare." }, 503);
      try { return await handleApi(request, env); }
      catch (error) {
        if (error instanceof Response) return error;
        return reply({ error: error.message || "حدث خطأ داخلي." }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  }
};
