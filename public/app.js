"use strict";

const state = { config: null, session: null, user: null, profile: null, admin: false, mode: "login", currentView: "market", currentConversation: null, reportListing: null, pendingContactId: null, listings: [] };
const $ = (id) => document.getElementById(id);
const escapeHtml = (value = "") => String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const toast = (message) => { const el = $("toast"); el.textContent = message; el.classList.remove("hidden"); setTimeout(() => el.classList.add("hidden"), 3200); };
const dateText = (value) => { try { return new Date(value).toLocaleString(document.documentElement.lang || "ar"); } catch { return ""; } };
const sessionGet = () => { try { return JSON.parse(localStorage.getItem("waseet_session") || "null"); } catch { return null; } };
const sessionSet = (session) => { state.session = session; localStorage.setItem("waseet_session", JSON.stringify(session)); };
const apiHeaders = (token = state.session?.access_token) => ({ apikey: state.config.key, Authorization: `Bearer ${token || state.config.key}` });

async function configLoad() {
  const response = await fetch("/api/config", { cache: "no-store" });
  if (!response.ok) throw new Error("تعذر تحميل إعدادات الموقع.");
  state.config = await response.json();
}

async function authRequest(path, method, body, extraHeaders = {}) {
  const response = await fetch(`${state.config.url}/auth/v1/${path}`, {
    method, headers: { apikey: state.config.key, "Content-Type": "application/json", ...extraHeaders }, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.msg || data.message || data.error_description || "تعذر إكمال تسجيل الدخول.");
  return data;
}

async function refreshSession() {
  if (!state.session?.refresh_token) return false;
  try {
    const refreshed = await authRequest("token?grant_type=refresh_token", "POST", { refresh_token: state.session.refresh_token });
    sessionSet(refreshed); return true;
  } catch { localStorage.removeItem("waseet_session"); state.session = null; return false; }
}

async function db(path, { method = "GET", body, prefer, retry = true } = {}) {
  const headers = { ...apiHeaders(), "Content-Type": "application/json" };
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(`${state.config.url}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  if (response.status === 401 && retry && await refreshSession()) return db(path, { method, body, prefer, retry: false });
  const text = await response.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error(data?.message || data?.details || data?.hint || "تعذر حفظ البيانات.");
  return data;
}

async function workerApi(path, { method = "GET", body } = {}) {
  const response = await fetch(path, { method, headers: { "Content-Type": "application/json", ...(state.session?.access_token ? { Authorization: `Bearer ${state.session.access_token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "تعذر تنفيذ الطلب.");
  return data;
}

function authView(open) { $("auth-view").classList.toggle("hidden", !open); if (open) { $("auth-view").scrollIntoView({ behavior: "smooth", block: "center" }); $("email").focus(); } }
function setAuthMode(mode) {
  state.mode = mode;
  const signup = mode === "signup";
  $("auth-title").textContent = signup ? "إنشاء حساب" : "تسجيل الدخول";
  $("auth-submit").textContent = signup ? "إنشاء الحساب" : "دخول";
  $("name-wrap").classList.toggle("hidden", !signup); $("username-wrap").classList.toggle("hidden", !signup);
  $("login-tab").classList.toggle("active", !signup); $("signup-tab").classList.toggle("active", signup);
  $("auth-message").textContent = "";
}

async function loadProfile() {
  const rows = await db(`profiles?id=eq.${encodeURIComponent(state.user.id)}&select=*`);
  state.profile = rows?.[0] || null;
  if (state.profile?.theme_preference && state.profile.theme_preference !== "system") applyTheme(state.profile.theme_preference, false);
  $("welcome-name").textContent = state.profile?.display_name || state.profile?.username || state.user.email || "في وسيط";
}

async function adminCheck() {
  try { const result = await workerApi("/api/admin/session"); state.admin = !!result.admin; }
  catch { state.admin = false; }
  $("admin-nav").classList.toggle("hidden", !state.admin);
}

async function enterApp() {
  state.session = sessionGet();
  if (!state.session?.access_token) { $("auth-view").classList.remove("hidden"); return; }
  try {
    const response = await fetch(`${state.config.url}/auth/v1/user`, { headers: apiHeaders() });
    if (!response.ok && await refreshSession()) return enterApp();
    if (!response.ok) throw new Error("انتهت الجلسة. سجّل الدخول مرة أخرى.");
    state.user = await response.json();
    $("auth-view").classList.add("hidden"); $("hero").classList.add("hidden"); $("app-view").classList.remove("hidden");
    await loadProfile(); await adminCheck(); await loadListings(); await loadNotifications();
  } catch (error) { localStorage.removeItem("waseet_session"); state.session = null; state.user = null; $("auth-view").classList.remove("hidden"); $("auth-message").textContent = error.message; }
}

async function submitAuth(event) {
  event.preventDefault(); const email = $("email").value.trim(); const password = $("password").value;
  const message = $("auth-message"); message.textContent = "جاري المعالجة…"; message.classList.remove("error");
  try {
    if (state.mode === "signup") {
      const username = $("username").value.trim();
      const data = await authRequest("signup", "POST", { email, password, data: { username, display_name: $("display-name").value.trim() } });
      if (!data.access_token) { message.textContent = "تم إنشاء الحساب. افحص بريدك لتأكيده، ثم ارجع وسجّل الدخول."; return; }
      sessionSet(data);
    } else sessionSet(await authRequest("token?grant_type=password", "POST", { email, password }));
    message.textContent = ""; await enterApp(); toast("أهلًا بك في وسيط");
  } catch (error) { message.textContent = error.message; message.classList.add("error"); }
}

async function logout() { try { await authRequest("logout", "POST", undefined, { Authorization: `Bearer ${state.session?.access_token || ""}` }); } catch {} localStorage.removeItem("waseet_session"); state.session = null; state.user = null; state.profile = null; state.admin = false; $("app-view").classList.add("hidden"); $("hero").classList.remove("hidden"); authView(true); setAuthMode("login"); }

function showView(name) {
  state.currentView = name;
  document.querySelectorAll(".view").forEach((el) => el.classList.add("hidden"));
  $(`${name}-view`)?.classList.remove("hidden");
  document.querySelectorAll("[data-view]").forEach((el) => el.classList.toggle("active", el.dataset.view === name));
  if (name === "chats") openChatArea();
  if (name === "notifications") loadNotifications();
  if (name === "feedback") loadMyFeedback();
  if (name === "admin" && state.admin) loadAdmin();
}

async function acceptChatNotice() {
  if (!state.user) { authView(true); toast("سجّل الدخول أولًا"); return; }
  if (state.profile?.chat_notice_accepted_at) { showView("chats"); return; }
  $("chat-notice").showModal();
}

async function confirmChatNotice() {
  try {
    const now = new Date().toISOString();
    await db(`profiles?id=eq.${encodeURIComponent(state.user.id)}`, { method: "PATCH", body: { chat_notice_accepted_at: now }, prefer: "return=minimal" });
    state.profile.chat_notice_accepted_at = now; $("chat-notice").close();
    const pending = state.pendingContactId; state.pendingContactId = null;
    if (pending) await contactListing(pending); else showView("chats");
  } catch (error) { toast(error.message); }
}

async function loadListings() {
  const holder = $("listings"); holder.innerHTML = '<div class="empty">جاري تحميل الأعمال…</div>';
  try {
    const rows = await db("listings?select=*&status=eq.published&order=created_at.desc&limit=100");
    state.listings = rows || []; renderListings();
  } catch (error) { holder.innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}

function renderListings() {
  const q = $("search").value.trim().toLowerCase(); const filter = $("filter-type").value;
  const rows = state.listings.filter((item) => (!filter || item.listing_type === filter) && (!q || `${item.title} ${item.description} ${(item.skills || []).join(" ")}`.toLowerCase().includes(q)));
  $("listings").innerHTML = rows.length ? rows.map((item) => `<article class="listing-card"><span class="badge">${item.listing_type === "service" ? "خدمة" : "مشروع"}</span><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.description)}</p><div class="listing-meta"><span class="badge">${escapeHtml(item.currency || "USD")} ${item.budget_min ?? "—"}${item.budget_max ? ` – ${escapeHtml(item.budget_max)}` : ""}</span><span class="badge">${escapeHtml(item.status)}</span></div><div class="card-actions"><button class="btn small" data-contact="${item.id}">${item.listing_type === "service" ? "تواصل" : "تقدم للمشروع"}</button><button class="btn outline small" data-favorite="${item.id}">☆ حفظ</button><button class="btn outline small" data-report="${item.id}">بلاغ</button></div></article>`).join("") : '<div class="empty">لا توجد نتائج حاليًا.</div>';
}

async function createListing(event) {
  event.preventDefault(); if (!state.user) { authView(true); toast("سجّل الدخول لنشر إعلان"); return; }
  const message = $("listing-message"); message.textContent = "جاري النشر…";
  try {
    const min = $("budget-min").value; const max = $("budget-max").value;
    await db("listings", { method: "POST", prefer: "return=minimal", body: { owner_id: state.user.id, listing_type: $("listing-type").value, category_id: await categoryId($("listing-category").value), title: $("listing-title").value.trim(), description: $("listing-description").value.trim(), budget_min: min ? Number(min) : null, budget_max: max ? Number(max) : null, currency: $("currency").value, status: "published" } });
    event.target.reset(); message.textContent = "تم نشر إعلانك."; await loadListings();
  } catch (error) { message.textContent = error.message; message.classList.add("error"); }
}

async function categoryId(slug) {
  const rows = await db(`categories?slug=eq.${encodeURIComponent(slug)}&select=id&limit=1`);
  return rows?.[0]?.id || null;
}

async function contactListing(id) {
  if (!state.user) { authView(true); toast("سجّل الدخول للتواصل"); return; }
  if (!state.profile?.chat_notice_accepted_at) { state.pendingContactId = id; $("chat-notice").showModal(); return; }
  const item = state.listings.find((row) => row.id === id); if (!item || item.owner_id === state.user.id) { toast("هذا إعلانك أنت."); return; }
  if (item.listing_type === "request") {
    const message = prompt("اكتب نبذة عن عرضك للمشروع:"); if (!message) return;
    try { await db("proposals", { method: "POST", prefer: "return=minimal", body: { listing_id: item.id, freelancer_id: state.user.id, message, status: "submitted" } }); }
    catch (error) { if (!String(error.message).toLowerCase().includes("duplicate")) { toast(error.message); return; } }
  }
  try {
    const made = await db("conversations", { method: "POST", prefer: "return=representation", body: { listing_id: item.id, created_by: state.user.id } });
    const conversation = made?.[0]; if (!conversation) throw new Error("تعذر فتح المحادثة.");
    await db("conversation_participants", { method: "POST", prefer: "return=minimal", body: [{ conversation_id: conversation.id, user_id: state.user.id }, { conversation_id: conversation.id, user_id: item.owner_id }] });
    await openChatArea(); showView("chats"); await selectConversation(conversation.id); toast("بدأت المحادثة. اكتب رسالتك.");
  } catch (error) { toast(error.message); }
}

async function favoriteListing(id) {
  if (!state.user) { authView(true); return; }
  try { await db("favorites", { method: "POST", prefer: "return=minimal", body: { user_id: state.user.id, listing_id: id } }); toast("أضيفت للمفضلة"); }
  catch (error) { toast(String(error.message).toLowerCase().includes("duplicate") ? "موجودة في مفضلتك" : error.message); }
}

async function openChatArea() {
  if (!state.user) return;
  if (!state.profile?.chat_notice_accepted_at) { showView("market"); $("chat-notice").showModal(); return; }
  try {
    const rows = await db("conversations?select=*&order=created_at.desc&limit=50");
    $("conversation-list").innerHTML = rows?.length ? rows.map((item) => `<button class="conversation-item ${state.currentConversation === item.id ? "active" : ""}" data-conversation="${item.id}">محادثة ${escapeHtml(item.id.slice(0, 8))}<br><small>${dateText(item.created_at)}</small></button>`).join("") : '<div class="empty">لا توجد محادثات بعد.</div>';
  } catch (error) { $("conversation-list").innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}

async function selectConversation(id) {
  state.currentConversation = id; $("chat-empty").classList.add("hidden"); $("message-form").classList.remove("hidden");
  await openChatArea(); await loadMessages();
}

async function loadMessages() {
  if (!state.currentConversation) return;
  try {
    const rows = await db(`messages?conversation_id=eq.${encodeURIComponent(state.currentConversation)}&select=*&order=created_at.asc&limit=200`);
    $("messages").innerHTML = (rows || []).map((item) => `<div class="bubble ${item.sender_id === state.user.id ? "mine" : ""}">${escapeHtml(item.body)}<time>${dateText(item.created_at)}</time></div>`).join("") || '<div class="empty">ابدأ المحادثة برسالة.</div>';
    $("messages").scrollTop = $("messages").scrollHeight;
  } catch (error) { $("messages").innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}

async function sendMessage(event) {
  event.preventDefault(); if (!state.currentConversation) return;
  const body = $("message-body").value.trim(); if (!body) return;
  try { await db("messages", { method: "POST", prefer: "return=minimal", body: { conversation_id: state.currentConversation, sender_id: state.user.id, body } }); $("message-body").value = ""; await loadMessages(); }
  catch (error) { toast(error.message); }
}

async function loadNotifications() {
  if (!state.user) return;
  try {
    const rows = await db("notifications?select=*&order=created_at.desc&limit=100");
    const unread = (rows || []).filter((item) => !item.read_at).length;
    $("notification-count").textContent = unread; $("notification-count").classList.toggle("hidden", unread === 0);
    $("notifications").innerHTML = rows?.length ? rows.map((item) => `<article class="card"><div class="section-head"><strong>${escapeHtml(item.title)}</strong><small>${dateText(item.created_at)}</small></div><p>${escapeHtml(item.body || "")}</p>${!item.read_at ? `<button class="btn outline small" data-read="${item.id}">تمت القراءة</button>` : ""}</article>`).join("") : '<div class="empty">لا توجد إشعارات.</div>';
  } catch (error) { $("notifications").innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}

async function loadMyFeedback() {
  try { const rows = await db("feedback_tickets?select=*&order=created_at.desc&limit=50"); $("my-feedback").innerHTML = rows?.length ? rows.map((item) => `<article class="card"><strong>${escapeHtml(item.subject)}</strong><span class="badge">${escapeHtml(item.status)}</span><p>${escapeHtml(item.body)}</p><small>${dateText(item.created_at)}</small></article>`).join("") : '<div class="empty">لم ترسل شكوى أو اقتراحًا بعد.</div>'; }
  catch (error) { $("my-feedback").innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`; }
}

async function submitFeedback(event) {
  event.preventDefault(); if (!state.user) { authView(true); return; }
  try { await db("feedback_tickets", { method: "POST", prefer: "return=minimal", body: { user_id: state.user.id, kind: $("feedback-kind").value, subject: $("feedback-subject").value.trim(), body: $("feedback-body").value.trim() } }); event.target.reset(); $("feedback-message").textContent = "وصلت رسالتك للإدارة بشكل خاص."; await loadMyFeedback(); }
  catch (error) { $("feedback-message").textContent = error.message; $("feedback-message").classList.add("error"); }
}

async function sendReport() {
  if (!state.user) { authView(true); return; }
  if (!state.reportListing) return;
  const item = state.listings.find((row) => row.id === state.reportListing);
  try { await db("reports", { method: "POST", prefer: "return=minimal", body: { reporter_id: state.user.id, reported_user_id: item?.owner_id || null, listing_id: state.reportListing, reason: $("report-reason").value, details: $("report-details").value.trim() || null } }); $("report-dialog").close(); toast("تم إرسال البلاغ للإدارة."); }
  catch (error) { toast(error.message); }
}

async function loadAdmin() {
  if (!state.admin) return;
  try {
    const [summary, tickets, reports, chats] = await Promise.all([workerApi("/api/admin/summary"), workerApi("/api/admin/tickets"), workerApi("/api/admin/reports"), workerApi("/api/admin/conversations")]);
    $("admin-summary").innerHTML = `<div class="stat"><b>${summary.pageViews}</b><span>مشاهدات الصفحات (30 يومًا)</span></div><div class="stat"><b>${summary.uniqueVisitors}</b><span>زوار تقديريون (30 يومًا)</span></div><div class="stat"><b>${summary.users}</b><span>الحسابات</span></div><div class="stat"><b>${summary.openReports}</b><span>بلاغات مفتوحة</span></div>`;
    $("admin-tickets").innerHTML = tickets.items?.length ? tickets.items.map((t) => `<article class="admin-row"><strong>${escapeHtml(t.subject)}</strong><span class="badge">${escapeHtml(t.kind)} · ${escapeHtml(t.status)}</span><p>${escapeHtml(t.body)}</p><small>${dateText(t.created_at)}</small><div class="card-actions"><button class="btn outline small" data-ticket="${t.id}" data-status="reviewing">قيد المراجعة</button><button class="btn outline small" data-ticket="${t.id}" data-status="resolved">تم الحل</button><button class="btn small" data-note="${t.id}">ملاحظة داخلية</button></div></article>`).join("") : '<div class="empty">لا توجد رسائل.</div>';
    $("admin-reports").innerHTML = reports.items?.length ? reports.items.map((r) => `<article class="admin-row"><strong>${escapeHtml(r.reason)}</strong><span class="badge">${escapeHtml(r.status)}</span><p>${escapeHtml(r.details || "")}</p><small>${dateText(r.created_at)}</small><button class="btn outline small" data-report-status="${r.id}" data-status="resolved">إغلاق البلاغ</button></article>`).join("") : '<div class="empty">لا توجد بلاغات.</div>';
    $("admin-chats").innerHTML = chats.items?.length ? chats.items.map((c) => `<article class="admin-row"><strong>محادثة ${escapeHtml(c.id.slice(0, 8))}</strong><small>${dateText(c.created_at)}</small><button class="btn outline small" data-admin-chat="${c.id}">مراجعة الرسائل</button></article>`).join("") : '<div class="empty">لا توجد محادثات.</div>';
  } catch (error) { $("admin-message").textContent = error.message; $("admin-message").classList.add("error"); }
}

async function adminAction(action, id, value) {
  try {
    if (action === "ticket") await workerApi(`/api/admin/tickets/${encodeURIComponent(id)}`, { method: "PATCH", body: { status: value } });
    if (action === "report") await workerApi(`/api/admin/reports/${encodeURIComponent(id)}`, { method: "PATCH", body: { status: value } });
    if (action === "note") { const note = prompt("ملاحظة إدارية داخلية (لا تظهر لصاحب الرسالة):"); if (!note) return; await workerApi(`/api/admin/tickets/${encodeURIComponent(id)}/notes`, { method: "POST", body: { note } }); }
    if (action === "chat") { const result = await workerApi(`/api/admin/conversations/${encodeURIComponent(id)}/messages`); $("admin-chat-messages").innerHTML = `<h4>رسائل المحادثة ${escapeHtml(id.slice(0, 8))}</h4>${(result.items || []).map((m) => `<article class="admin-row"><small>${escapeHtml(m.sender_id.slice(0, 8))} · ${dateText(m.created_at)}</small><p>${escapeHtml(m.body)}</p></article>`).join("")}`; }
    await loadAdmin();
  } catch (error) { toast(error.message); }
}

async function sendAdminNotice() {
  const audience = $("notice-audience").value;
  const recipients = $("notice-users").value.split(",").map((id) => id.trim()).filter(Boolean);
  try { const result = await workerApi("/api/admin/notifications", { method: "POST", body: { audience, recipients, title: $("notice-title").value.trim(), body: $("notice-body").value.trim() } }); $("admin-message").textContent = `تم إرسال الإشعار إلى ${result.sent} حساب.`; $("notice-title").value = ""; $("notice-body").value = ""; }
  catch (error) { $("admin-message").textContent = error.message; $("admin-message").classList.add("error"); }
}

function applyTheme(theme, save = true) {
  const value = theme === "dark" ? "dark" : "light";
  document.body.classList.toggle("dark", value === "dark"); localStorage.setItem("waseet_theme", value); $("theme-toggle").textContent = value === "dark" ? "☀" : "☾";
  if (save && state.user) db(`profiles?id=eq.${encodeURIComponent(state.user.id)}`, { method: "PATCH", body: { theme_preference: value }, prefer: "return=minimal" }).catch(() => {});
}

function setupEvents() {
  $("auth-toggle").addEventListener("click", () => authView(true)); $("auth-close").addEventListener("click", () => authView(false));
  $("login-tab").addEventListener("click", () => setAuthMode("login")); $("signup-tab").addEventListener("click", () => setAuthMode("signup")); $("auth-form").addEventListener("submit", submitAuth);
  $("logout").addEventListener("click", logout); $("listing-form").addEventListener("submit", createListing); $("feedback-form").addEventListener("submit", submitFeedback); $("message-form").addEventListener("submit", sendMessage);
  $("theme-toggle").addEventListener("click", () => applyTheme(document.body.classList.contains("dark") ? "light" : "dark"));
  document.querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", async () => { if (button.dataset.view === "chats") await acceptChatNotice(); else showView(button.dataset.view); }));
  document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => { if (!state.user) authView(true); else { $("app-view").classList.remove("hidden"); $("hero").classList.add("hidden"); showView(button.dataset.go); } }));
  $("accept-chat-notice").addEventListener("click", confirmChatNotice); $("admin-refresh").addEventListener("click", loadAdmin); $("send-notice").addEventListener("click", sendAdminNotice);
  $("notice-audience").addEventListener("change", () => $("notice-users-wrap").classList.toggle("hidden", $("notice-audience").value === "all"));
  $("search").addEventListener("input", renderListings); $("filter-type").addEventListener("change", renderListings);
  $("report-submit").addEventListener("click", (event) => { event.preventDefault(); sendReport(); });
  document.addEventListener("click", async (event) => {
    const el = event.target.closest("button"); if (!el) return;
    if (el.dataset.contact) await contactListing(el.dataset.contact);
    if (el.dataset.favorite) await favoriteListing(el.dataset.favorite);
    if (el.dataset.report) { state.reportListing = el.dataset.report; if (!state.user) { authView(true); return; } $("report-dialog").showModal(); }
    if (el.dataset.conversation) await selectConversation(el.dataset.conversation);
    if (el.dataset.read) { await db(`notifications?id=eq.${encodeURIComponent(el.dataset.read)}`, { method: "PATCH", body: { read_at: new Date().toISOString() }, prefer: "return=minimal" }); await loadNotifications(); }
    if (el.dataset.ticket) await adminAction("ticket", el.dataset.ticket, el.dataset.status);
    if (el.dataset.note) await adminAction("note", el.dataset.note);
    if (el.dataset.reportStatus) await adminAction("report", el.dataset.reportStatus, el.dataset.status);
    if (el.dataset.adminChat) await adminAction("chat", el.dataset.adminChat);
  });
}

async function countVisit() { try { await fetch("/api/visit", { method: "POST", credentials: "same-origin" }); } catch {} }

async function boot() {
  const savedTheme = localStorage.getItem("waseet_theme") || "light"; applyTheme(savedTheme, false); setupEvents();
  try { await configLoad(); await countVisit(); await enterApp(); }
  catch (error) { $("auth-view").classList.remove("hidden"); $("auth-message").textContent = error.message; }
  finally { setTimeout(() => $("loader").classList.add("done"), 180); }
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/service-worker.js").catch(() => {});
}

document.addEventListener("DOMContentLoaded", boot);
