const T = {
  ar: {
    brand: "وسيط", heroTitle: "وسيط… منصة الخدمات والمشاريع للعرب والعالم",
    heroText: "اعرض خدمتك بسعر ثابت، أو انشر مشروعك واستقبل العروض، وتواصل بأمان داخل المنصة.",
    signupTitle: "إنشاء حساب", loginTitle: "تسجيل الدخول",
    fullName: "الاسم الكامل", email: "البريد الإلكتروني", password: "كلمة المرور (٨ أحرف على الأقل)",
    signupBtn: "إنشاء الحساب", loginBtn: "دخول", toLogin: "عندي حساب", toSignup: "ما عندي حساب",
    signupOk: "تم إنشاء الحساب. إذا طلب منك تأكيد البريد، افتح الرسالة ثم سجّل دخولك.",
    welcomeTitle: "أهلاً بك", welcomeText: "تم تسجيل دخولك بنجاح.",
    logout: "خروج", errGeneric: "حدث خطأ، حاول مرة أخرى.",
    cardServicesT: "خدمات بأسعار واضحة", cardServicesD: "باقات أساسية ومتوسطة ومتقدمة مع مدة التسليم.",
    cardProjectsT: "مشاريع بالمزايدة", cardProjectsD: "انشر مشروعك واختر أفضل عرض من المستقلين.",
    cardSafeT: "تواصل آمن", cardSafeD: "محادثات فورية مع صور وفيديو وملفات، ومراجعة لحماية الطرفين.",
    betaNotice: "المنصة في مرحلة تجريبية حالياً، والدفع داخل المنصة غير مفعّل بعد. الاتفاق على المبالغ يتم على مسؤولية الطرفين.",
    privacy: "سياسة الخصوصية", terms: "شروط الاستخدام",
    install: "تثبيت التطبيق", themeDark: "ليلي", themeLight: "نهاري", lang: "EN",
  },
  en: {
    brand: "Waseet", heroTitle: "Waseet, the services and projects marketplace for Arabs and beyond",
    heroText: "Offer your service at a fixed price, or post a project and receive bids, with secure chat inside the platform.",
    signupTitle: "Create account", loginTitle: "Log in",
    fullName: "Full name", email: "Email", password: "Password (8+ characters)",
    signupBtn: "Create account", loginBtn: "Log in", toLogin: "I have an account", toSignup: "I'm new here",
    signupOk: "Account created. If asked to confirm your email, open the message and then log in.",
    welcomeTitle: "Welcome", welcomeText: "You are logged in.",
    logout: "Log out", errGeneric: "Something went wrong, please try again.",
    cardServicesT: "Services at clear prices", cardServicesD: "Basic, standard and premium packages with delivery times.",
    cardProjectsT: "Projects with bids", cardProjectsD: "Post your project and pick the best freelancer bid.",
    cardSafeT: "Safe communication", cardSafeD: "Real-time chat with images, video and files, reviewed to protect both sides.",
    betaNotice: "The platform is in beta and in-app payments are not enabled yet. Agreements on amounts are between the two parties.",
    privacy: "Privacy policy", terms: "Terms of use",
    install: "Install app", themeDark: "Dark", themeLight: "Light", lang: "عربي",
  },
};

let lang = localStorage.getItem("lang") || "ar";
let theme = localStorage.getItem("theme") || "dark";
let mode = "signup"; // signup | login
let deferredPrompt = null;

const sb = window.supabase.createClient(window.WASEET_CONFIG.SUPABASE_URL, window.WASEET_CONFIG.SUPABASE_ANON_KEY);

const $ = (id) => document.getElementById(id);

function applyLang() {
  const d = T[lang];
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.dataset.i18n;
    if (d[k]) el.textContent = d[k];
  });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
    el.placeholder = d[el.dataset.i18nPh];
  });
  $("langBtn").textContent = d.lang;
  $("installBtn").textContent = d.install;
  $("logoutBtn").textContent = d.logout;
  renderAuthMode();
  applyTheme();
}

function renderAuthMode() {
  const d = T[lang];
  const isSignup = mode === "signup";
  $("authTitle").textContent = isSignup ? d.signupTitle : d.loginTitle;
  $("authSubmit").textContent = isSignup ? d.signupBtn : d.loginBtn;
  $("switchAuth").textContent = isSignup ? d.toLogin : d.toSignup;
  $("fullName").hidden = !isSignup;
  $("fullName").required = isSignup;
}

function applyTheme() {
  const d = T[lang];
  document.documentElement.dataset.theme = theme;
  $("themeBtn").textContent = theme === "dark" ? d.themeLight : d.themeDark;
}

function setMsg(text, kind = "") {
  const el = $("authMsg");
  el.textContent = text;
  el.className = "msg " + kind;
}

$("langBtn").onclick = () => {
  lang = lang === "ar" ? "en" : "ar";
  localStorage.setItem("lang", lang);
  applyLang();
};
$("themeBtn").onclick = () => {
  theme = theme === "dark" ? "light" : "dark";
  localStorage.setItem("theme", theme);
  applyTheme();
};
$("switchAuth").onclick = () => {
  mode = mode === "signup" ? "login" : "signup";
  setMsg("");
  renderAuthMode();
};

$("authForm").onsubmit = async (e) => {
  e.preventDefault();
  const d = T[lang];
  const email = $("email").value.trim();
  const password = $("password").value;
  $("authSubmit").disabled = true;
  setMsg("");

  try {
    if (mode === "signup") {
      const fullName = $("fullName").value.trim();
      const { error } = await sb.auth.signUp({
        email, password,
        options: { data: { full_name: fullName }, emailRedirectTo: window.location.origin + window.location.pathname },
      });
      if (error) throw error;
      setMsg(d.signupOk, "ok");
    } else {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await showWelcome();
    }
  } catch (err) {
    setMsg(err.message || d.errGeneric, "err");
  } finally {
    $("authSubmit").disabled = false;
  }
};

$("logoutBtn").onclick = async () => {
  await sb.auth.signOut();
  showAuth();
};

async function showWelcome() {
  const { data } = await sb.auth.getSession();
  if (!data.session) return showAuth();
  $("authBox").hidden = true;
  $("welcome").hidden = false;
  $("logoutBtn").hidden = false;
  const name = data.session.user.user_metadata?.full_name || data.session.user.email;
  $("welcomeText").textContent = `${T[lang].welcomeText} ${name}`;
}

function showAuth() {
  $("authBox").hidden = false;
  $("welcome").hidden = true;
  $("logoutBtn").hidden = true;
}

// زر التثبيت يظهر فقط إذا المتصفح يدعم التثبيت
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $("installBtn").hidden = false;
});
$("installBtn").onclick = async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  $("installBtn").hidden = true;
};

window.addEventListener("load", () => {
  setTimeout(() => $("splash").classList.add("done"), 400);
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}

applyLang();
showWelcome();
