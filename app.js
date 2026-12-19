// stkstrangers client.
// Load order in index.html: supabase-js first, then this file.
// Fill in your own values from Supabase > Project Settings > API.
// The anon key is meant to be public; the database rules (RLS) protect the data.

const SUPABASE_URL = "https://fwnpuwrdsxqcslihtxgi.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_7W9PWQ4wl2zxV_Gct9yhSg_L8RYSgd-";
const CONFIGURED = !SUPABASE_URL.includes("YOUR-PROJECT") && !SUPABASE_ANON_KEY.includes("YOUR-");

const $ = id => document.getElementById(id);

// Captcha is on only after you paste a Turnstile site key into index.html (data-sitekey)
const CAPTCHA_ENABLED = !(document.querySelector(".cf-turnstile")?.dataset.sitekey || "YOUR").includes("YOUR");
let captchaToken = null;
window.onTurnstile = token => { captchaToken = token; updateGate(); };
if (!CAPTCHA_ENABLED) document.querySelector(".cf-turnstile")?.remove();

// Blocks phone numbers, IDs, links and social handles
const BLOCKED = /(\+?88\s?0?1\d{9})|(\b\d{7,}\b)|@|https?:|www\.|\.com|\.bd\b|wa\.me|t\.me|fb\.com|facebook|instagram|insta|snapchat|telegram|whatsapp|imo|messenger|my id|number|address|phone/i;

let sb = null;        // Supabase client
let me = null;        // my user id
let chatId = null;    // current chat id
let other = null;     // the stranger's user id
let channel = null;   // current realtime channel
let busy = false;
let fallbackTimer = null;   // Sitakunda -> Bangladesh fallback timer
let fellBack = false;      // true when a Sitakunda pick was matched with Bangladesh
const DEMO = !CONFIGURED || !window.supabase;  // preview mode until Supabase is set up     // prevents double taps while searching

// ---------- UI helpers ----------
function addLine(text, cls) {
  const d = document.createElement("div");
  d.className = cls;
  d.textContent = text;
  $("log").appendChild(d);
  $("log").scrollTop = $("log").scrollHeight;
}
const sys = t => addLine(t, "sys");
const setStatus = t => { $("status").textContent = t; };
function setChatEnabled(on) {
  $("input").disabled = !on;
  $("sendBtn").disabled = !on;
  if (on) $("input").focus();
}
function setBusy(on) {
  $("startBtn").disabled = on;
  $("nextBtn").disabled = on;
}
function showView(id) {
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === id));
}

// ---------- Demo mode (when Supabase is not set up yet) ----------
const DEMO_REPLIES = [
  "Hey! How are you doing?",
  "Pretty nice weather today, right?",
  "What do you like talking about?",
  "I'm a bit tired today. How was your day?",
  "What's your favourite food?",
  "Do you like music? What kind?",
  "Alright, go ahead, I'm listening."
];

function demoFind() {
  if (busy) return;
  busy = true;
  setBusy(true);
  $("log").innerHTML = "";
  setChatEnabled(false);
  setStatus("Searching…");
  sys("Looking for a stranger…");
  setTimeout(() => {
    chatId = "demo";
    setStatus("Connected");
    sys("Connected. Have a good chat.");
    setChatEnabled(true);
    busy = false;
    setBusy(false);
  }, 1500 + Math.random() * 1500);
}

function demoReply() {
  setTimeout(() => {
    if (chatId) addLine(DEMO_REPLIES[Math.floor(Math.random() * DEMO_REPLIES.length)], "msg them");
  }, 1200 + Math.random() * 1800);
}

// ---------- Setup ----------
async function init() {
  if (DEMO) {
    $("onlineLine").hidden = true;
    $("sitLine").hidden = true;
    $("startBtn").disabled = false;
    $("startBtn").textContent = "Start chatting";
    return;
  }
  try {
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    const { data: s } = await sb.auth.getSession();
    if (!s.session) {
      const { error } = await sb.auth.signInAnonymously();
      if (error) throw error;
    }
    const { data: u } = await sb.auth.getUser();
    me = u.user.id;
    $("startBtn").disabled = false;
    startPresence();
  } catch (e) {
    console.error(e);
    $("startBtn").disabled = true;
    $("startBtn").textContent = "Try again later";
  }
}

// ---------- Online count (Supabase Presence) ----------
let lobby = null;
function startPresence() {
  if (DEMO || !sb || !me) return;
  lobby = sb.channel("lobby", { config: { presence: { key: me } } });
  lobby.on("presence", { event: "sync" }, () => {
    const all = Object.values(lobby.presenceState()).flat();
    $("liveCount").textContent = all.length.toLocaleString("en-US");
    $("sitCount").textContent = all.filter(m => m.region === "sitakunda").length.toLocaleString("en-US");
  }).subscribe(async status => {
    if (status === "SUBSCRIBED") await lobby.track({ at: Date.now(), region: getRegion() });
  });
}

// ---------- Typing indicator ----------
let lastTyping = 0;
let typingReset = null;
function showTyping() {
  if (!chatId) return;
  setStatus("Typing…");
  clearTimeout(typingReset);
  typingReset = setTimeout(() => { if (chatId) setStatus("Connected"); }, 2000);
}
function sendTyping() {
  if (DEMO || !channel || !chatId) return;
  const now = Date.now();
  if (now - lastTyping < 1500) return;
  lastTyping = now;
  channel.send({ type: "broadcast", event: "typing" });
}

// ---------- Matching ----------
async function findStranger() {
  if (DEMO) { demoFind(); return; }
  if (busy || !me) return;
  clearTimeout(fallbackTimer);
  fellBack = false;
  busy = true;
  setBusy(true);
  try {
    dropChannel();
    setChatEnabled(false);
    $("log").innerHTML = "";
    setStatus("Searching…");
    sys("Looking for a stranger…");

    const { data, error } = await sb.rpc("match_me", { p_region: getRegion() });
    if (error) throw error;

    if (data) await enterChat(data);
    else await waitForMatch();
  } catch (e) {
    console.error(e);
    setStatus("Not connected");
    sys("Something went wrong. Please try again.");
  } finally {
    busy = false;
    setBusy(false);
  }
}

async function sitakundaFallback() {
  if (chatId || !me) return;                     // already matched
  const { data, error } = await sb.rpc("match_me", { p_region: "bangladesh" });
  if (error || chatId) return;
  fellBack = true;
  if (data) await enterChat(data);
  else sys("Sitakunda-te ekhon keu nei. Bangladesh theke khuja hochhe…");
}

async function waitForMatch() {
  dropChannel();
  channel = sb.channel("match-" + me)
    .on("postgres_changes",
      { event: "INSERT", schema: "public", table: "chats", filter: `user_a=eq.${me}` },
      p => enterChat(p.new.id))
    .on("postgres_changes",
      { event: "INSERT", schema: "public", table: "chats", filter: `user_b=eq.${me}` },
      p => enterChat(p.new.id))
    .subscribe();

  // Catch a match that happened while the listener was starting up
  const { data } = await sb.from("chats").select("id")
    .is("ended_at", null)
    .or(`user_a.eq.${me},user_b.eq.${me}`)
    .limit(1);
  if (data && data.length) await enterChat(data[0].id);
  if (!chatId && getRegion() === "sitakunda") {
    fallbackTimer = setTimeout(sitakundaFallback, 20000);
  }
}

// ---------- Chat ----------
async function enterChat(id) {
  if (chatId === id) return;          // already in this chat
  dropChannel();
  chatId = id;

  const { data: row, error } = await sb.from("chats")
    .select("user_a,user_b,ended_at").eq("id", id).single();
  if (error || !row || row.ended_at) {
    chatId = null;
    setStatus("Chat ended");
    sys("That chat has ended. Tap \"Next stranger\" to find someone new.");
    return;
  }

  other = row.user_a === me ? row.user_b : row.user_a;
  clearTimeout(fallbackTimer);
  setStatus("Connected");
  if (fellBack) sys("Sitakunda-te ekhon keu nei, tai Bangladesh theke match korlam.");
  sys("Connected. Have a good chat.");
  setChatEnabled(true);

  channel = sb.channel("chat-" + id)
    .on("postgres_changes",
      { event: "INSERT", schema: "public", table: "messages", filter: `chat_id=eq.${id}` },
      p => { if (p.new.sender !== me) addLine(p.new.body, "msg them"); })
    .on("postgres_changes",
      { event: "UPDATE", schema: "public", table: "chats", filter: `id=eq.${id}` },
      p => { if (p.new.ended_at) leaveLocal("The stranger has left the chat."); })
    .on("broadcast", { event: "typing" }, () => showTyping())
    .subscribe(status => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setStatus("Reconnecting…");
      } else if (status === "SUBSCRIBED" && chatId === id) {
        setStatus("Connected");
      }
    });
}

function dropChannel() {
  if (channel) {
    sb.removeChannel(channel);
    channel = null;
  }
}

function leaveLocal(message) {
  dropChannel();
  chatId = null;
  other = null;
  setChatEnabled(false);
  setStatus("Chat ended");
  sys(message);
}

async function sendMessage(text) {
  if (!chatId) return;
  if (BLOCKED.test(text)) {
    sys("This can't be shared. Remove phone numbers, IDs or links.");
    return;
  }
  if (DEMO) { addLine(text, "msg me"); $("input").value = ""; demoReply(); return; }
  const { error } = await sb.from("messages")
    .insert({ chat_id: chatId, sender: me, body: text });
  if (error) {
    sys("Message couldn't be sent. Check your connection.");
    return;
  }
  addLine(text, "msg me");
  $("input").value = "";
}

async function endCurrentChat(report = false) {
  const id = chatId;
  if (id && !DEMO) {
    const { error } = await sb.rpc("end_chat", { p_chat: id, p_report: report });
    if (error) console.error(error);
  }
  leaveLocal(report ? "Report sent. Thanks, we'll review it." : "Chat ended.");
}

// ---------- Gate: rules, region, age check, captcha ----------
function getRegion() {
  const c = document.querySelector('input[name="region"]:checked');
  return c ? c.value : "bangladesh";
}
function updateGate() {
  const ok = $("ageAgree").checked && (!CAPTCHA_ENABLED || !!captchaToken);
  $("gateStart").disabled = !ok;
}
$("ageAgree").addEventListener("change", updateGate);
document.querySelectorAll('input[name="region"]').forEach(r => r.addEventListener("change", updateGate));
$("gateBack").onclick = () => showView("home");
$("gateStart").onclick = async () => {
  if (lobby) lobby.track({ at: Date.now(), region: getRegion() });
  // a captcha token works once; ask for a fresh one next time
  captchaToken = null;
  if (window.turnstile) { try { turnstile.reset(); } catch (e) {} }
  updateGate();
  showView("chat");
  await findStranger();
};
updateGate();

// ---------- Open / back between screens (terms, gate, home) ----------
document.querySelectorAll("[data-open]").forEach(el =>
  el.addEventListener("click", e => { e.preventDefault(); showView(el.dataset.open); }));
document.querySelectorAll("[data-back]").forEach(el =>
  el.addEventListener("click", () => showView(el.dataset.back)));

// ---------- Buttons ----------
$("startBtn").onclick = () => showView("gate");

$("backBtn").onclick = async () => {
  clearTimeout(fallbackTimer);
  if (chatId) await endCurrentChat(false);
  if (me && sb) await sb.from("queue").delete().eq("user_id", me);  // leave the queue
  dropChannel();
  $("log").innerHTML = "";
  showView("home");
};

$("nextBtn").onclick = async () => {
  if (busy) return;
  if (chatId) await endCurrentChat(false);
  await findStranger();
};

$("reportBtn").onclick = () => {
  if (chatId) endCurrentChat(true);
};

$("blockBtn").onclick = async () => {
  const blocked = other;   // capture before the chat is cleared
  if (blocked && sb) await sb.from("blocks").insert({ blocker: me, blocked });
  if (chatId) await endCurrentChat(false);
  sys("This stranger has been blocked. Tap \"Next stranger\" to continue.");
};

$("composer").onsubmit = e => {
  e.preventDefault();
  const text = $("input").value.trim();
  if (text) sendMessage(text);
};

// Best effort: if the tab is closed, tell the stranger the chat ended
window.addEventListener("pagehide", () => {
  if (chatId && sb) sb.rpc("end_chat", { p_chat: chatId, p_report: false });
});

$("input").addEventListener("input", sendTyping);

init();egion: getRegion() });
  // a captcha token works once; ask for a fresh one next time
  captchaToken = null;
  if (window.turnstile) { try { turnstile.reset(); } catch (e) {} }
  updateGate();
  showView("chat");
  await findStranger();
};
updateGate();

// ---------- Open / back between screens (terms, gate, home) ----------
document.querySelectorAll("[data-open]").forEach(el =>
  el.addEventListener("click", e => { e.preventDefault(); showView(el.dataset.open); }));
document.querySelectorAll("[data-back]").forEach(el =>
  el.addEventListener("click", () => showView(el.dataset.back)));

// ---------- Buttons ----------
$("startBtn").onclick = () => showView("gate");

$("backBtn").onclick = async () => {
  clearTimeout(fallbackTimer);
  if (chatId) await endCurrentChat(false);
  if (me && sb) await sb.from("queue").delete().eq("user_id", me);  // leave the queue
  dropChannel();
  $("log").innerHTML = "";
  showView("home");
};

$("nextBtn").onclick = async () => {
  if (busy) return;
  if (chatId) await endCurrentChat(false);
  await findStranger();
};

$("reportBtn").onclick = () => {
  if (chatId) endCurrentChat(true);
};

$("blockBtn").onclick = async () => {
  const blocked = other;   // capture before the chat is cleared
  if (blocked && sb) await sb.from("blocks").insert({ blocker: me, blocked });
  if (chatId) await endCurrentChat(false);
  sys("This stranger has been blocked. Tap \"Next stranger\" to continue.");
};

$("composer").onsubmit = e => {
  e.preventDefault();
  const text = $("input").value.trim();
  if (text) sendMessage(text);
};

// Best effort: if the tab is closed, tell the stranger the chat ended
window.addEventListener("pagehide", () => {
  if (chatId && sb) sb.rpc("end_chat", { p_chat: chatId, p_report: false });
});

$("input").addEventListener("input", sendTyping);

init();
