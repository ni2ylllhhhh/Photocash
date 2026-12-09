import React, { useState, useEffect, useMemo } from "react";
import {
  ref,
  onValue,
  update,
  remove,
  runTransaction,
  get,
  query,
  orderByKey,
  limitToLast,
} from "firebase/database";
import { contentDb, userDb, contentFirebaseConfig } from "../firebase";
import { Settings, User, Post, Story, Withdrawal, defaultSettings } from "../types";
import { useSettings } from "../context/SettingsContext";
import { formatUSDT, formatTimeAgo, sendTelegramBotMessage, generateAvatar } from "../utils";
import { resolveBotToken, encryptBotToken } from "../utils/tokenVault";
import { compareNewestFirst, clearDeletedContentCaches } from "../utils/sortByNewest";
import { fetchRtdbLast, normalizePostEntry, normalizeStoryEntry } from "../utils/rtdbFast";
import { invalidateSearchCache } from "./SearchPage";
import { AdminBroadcastTab } from "../components/AdminBroadcastTab";
import {
  Lock,
  LogOut,
  ShieldCheck,
  Settings as SettingsIcon,
  Megaphone,
  Users as UsersIcon,
  Image as ImageIcon,
  Banknote,
  Search,
  Trash,
  Send,
  ExternalLink,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Power,
  Phone,
  Copy,
  Check,
  X,
  LoaderCircle,
} from "lucide-react";

const SESSION_KEY = "pc_panel_session";
const ATTEMPTS_KEY = "pc_admin_attempts";
const LOCKOUT_KEY = "pc_admin_lockout_until";
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes brute-force lockout

export function AdminPanelPage() {
  const { settings, saveSettings } = useSettings();
  const [authorized, setAuthorized] = useState(false);
  const [passwordInput, setPasswordInput] = useState("");
  const [attempts, setAttempts] = useState(() => {
    try {
      const lockUntil = Number(localStorage.getItem(LOCKOUT_KEY) || 0);
      if (lockUntil > Date.now()) return MAX_ATTEMPTS;
      if (lockUntil && lockUntil <= Date.now()) {
        localStorage.removeItem(LOCKOUT_KEY);
        localStorage.removeItem(ATTEMPTS_KEY);
        return 0;
      }
      return Number(localStorage.getItem(ATTEMPTS_KEY) || 0);
    } catch {
      return 0;
    }
  });
  const [errorMsg, setErrorMsg] = useState("");
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== "undefined" && window.location.pathname.includes("broadcast")) {
      return "broadcast";
    }
    return "settings";
  });

  useEffect(() => {
    const session = sessionStorage.getItem(SESSION_KEY);
    if (session && Date.now() - Number(session) < 60 * 60 * 1000) {
      setAuthorized(true);
    }
  }, []);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const lockUntil = Number(localStorage.getItem(LOCKOUT_KEY) || 0);
      if (lockUntil > Date.now()) {
        setAttempts(MAX_ATTEMPTS);
        const minsLeft = Math.max(1, Math.ceil((lockUntil - Date.now()) / 60000));
        setErrorMsg(`Too many failed attempts. Locked for ${minsLeft} minute(s).`);
        return;
      }
    } catch {}

    if (attempts >= MAX_ATTEMPTS) return;

    const correct = settings.adminPassword || defaultSettings.adminPassword;
    if (passwordInput === correct) {
      sessionStorage.setItem(SESSION_KEY, String(Date.now()));
      try {
        localStorage.removeItem(ATTEMPTS_KEY);
        localStorage.removeItem(LOCKOUT_KEY);
      } catch {}
      setAttempts(0);
      setAuthorized(true);
      setErrorMsg("");
    } else {
      const nextAttempts = attempts + 1;
      setAttempts(nextAttempts);
      try {
        localStorage.setItem(ATTEMPTS_KEY, String(nextAttempts));
        if (nextAttempts >= MAX_ATTEMPTS) {
          localStorage.setItem(LOCKOUT_KEY, String(Date.now() + LOCKOUT_MS));
        }
      } catch {}
      setErrorMsg(`Incorrect password. ${Math.max(0, MAX_ATTEMPTS - nextAttempts)} attempt(s) left.`);
      setPasswordInput("");
    }
  };

  if (!authorized) {
    return (
      <div className="flex min-h-full w-full items-center justify-center bg-[#0f1115] p-6">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-xs rounded-2xl bg-[#171a21] p-6 text-center shadow-xl"
        >
          <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-white">
            <Lock size={20} />
          </span>
          <h1 className="text-[16px] font-bold text-white">Admin Control Panel</h1>
          <p className="mt-1 text-[11px] text-white/40">Enter admin password to continue</p>
          <input
            type="password"
            value={passwordInput}
            onChange={(e) => setPasswordInput(e.target.value)}
            placeholder="Enter password"
            autoComplete="off"
            disabled={attempts >= MAX_ATTEMPTS}
            className="mt-4 w-full rounded-lg bg-black/40 px-3 py-2 text-center text-[14px] tracking-[0.2em] text-white outline-none ring-1 ring-white/10 focus:ring-emerald-400"
          />
          {errorMsg && <p className="mt-2 text-[11px] text-red-400">{errorMsg}</p>}
          {attempts >= MAX_ATTEMPTS && (
            <p className="mt-2 text-[11px] text-red-400">
              Locked. Reload the page to retry.
            </p>
          )}
          <button
            type="submit"
            disabled={attempts >= MAX_ATTEMPTS}
            className="mt-3 w-full rounded-lg bg-emerald-500 py-2 text-[13px] font-bold text-black disabled:opacity-40"
          >
            Unlock Panel
          </button>
        </form>
      </div>
    );
  }

  const tabs = [
    { key: "settings", label: "Rewards & Tiers", Icon: SettingsIcon },
    { key: "broadcast", label: "📢 Broadcast", Icon: Megaphone },
    { key: "channels", label: "Telegram Channels (ভেরিফিকেশন)", Icon: Send },
    { key: "ads", label: "Ads & Bot", Icon: Megaphone },
    { key: "users", label: "Users", Icon: UsersIcon },
    { key: "posts", label: "Posts", Icon: ImageIcon },
    { key: "withdrawals", label: "Payouts", Icon: Banknote },
  ];

  return (
    <div className="min-h-full w-full bg-[#0f1115] pb-10 text-white">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-white/10 bg-[#0f1115] px-4 py-3">
        <div className="flex items-center gap-2">
          <ShieldCheck size={18} className="text-emerald-400" />
          <h1 className="text-[15px] font-bold">PhotoCash Admin Panel</h1>
        </div>
        <button
          type="button"
          onClick={() => {
            sessionStorage.removeItem(SESSION_KEY);
            setAuthorized(false);
          }}
          className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold"
        >
          <LogOut size={12} /> Lock
        </button>
      </header>

      <nav className="no-scrollbar flex gap-2 overflow-x-auto px-4 py-3">
        {tabs.map(({ key, label, Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold ${
              activeTab === key
                ? "bg-white text-black"
                : "bg-white/10 text-white/70"
            }`}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </nav>

      <div className="px-4">
        {activeTab === "settings" && (
          <SettingsTab settings={settings} save={saveSettings} />
        )}
        {activeTab === "broadcast" && <AdminBroadcastTab settings={settings} />}
        {activeTab === "channels" && (
          <ChannelsTab settings={settings} save={saveSettings} />
        )}
        {activeTab === "ads" && (
          <AdsTab settings={settings} save={saveSettings} />
        )}
        {activeTab === "users" && <UsersTab />}
        {activeTab === "posts" && <PostsTab />}
        {activeTab === "withdrawals" && (
          <WithdrawalsTab settings={settings} save={saveSettings} />
        )}
      </div>
    </div>
  );
}

function SettingsTab({
  settings,
  save,
}: {
  settings: Settings;
  save: (s: Partial<Settings>) => Promise<void>;
}) {
  const [form, setForm] = useState(settings);
  const [newBotToken, setNewBotToken] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => setForm(settings), [settings]);

  const updateField = (key: keyof Settings, value: any) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleSave = async () => {
    const tokenToSave = resolveBotToken(newBotToken.trim() || settings.botToken);

    await save({
      signupBonus: Number(form.signupBonus) || 0,
      referBonus: Number(form.referBonus) || 0,
      postReward: Number(form.postReward) || 0,
      postRewardIntervalMin: Number(form.postRewardIntervalMin) || 10,
      starReward:
        form.starReward !== undefined && form.starReward !== ("" as any)
          ? Number(form.starReward)
          : 0.002,
      passiveReward: Number(form.passiveReward) || 0,
      passiveIntervalMin: Number(form.passiveIntervalMin) || 10,
      l1Percent: Number(form.l1Percent) || 20,
      l2Percent: Number(form.l2Percent) || 15,
      l3Percent: Number(form.l3Percent) || 5,
      minWithdraw: Number(form.minWithdraw) || 5,
      minReferrals: Number(form.minReferrals) || 15,
      minStars:
        form.minStars !== undefined && form.minStars !== ("" as any)
          ? Math.max(0, Number(form.minStars) || 0)
          : 20,
      adminPassword: String(form.adminPassword || "445566"),
      announcement: form.announcement,
      botUsername: form.botUsername || "PhotoCash12_bot",
      appShortName: form.appShortName || "app",
      botToken: tokenToSave,
      botLink: form.botLink || "https://t.me/PhotoCash12_bot",
      webAppUrl: form.webAppUrl || "https://photocash.ziniyaapu7.workers.dev/",
      verifiedBadgeUrl:
        (form.verifiedBadgeUrl || "").trim() ||
        "https://click2cash.flickcove.top/uploads/images/verifed.svg",
    });
    setNewBotToken("");
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
  };

  return (
    <>
      <SectionCard title="Direct Mini Website / Mini App Referral Link">
        <FormInput
          label="Direct Mini Website / Web App URL"
          value={form.webAppUrl || "https://photocash.ziniyaapu7.workers.dev/"}
          onChange={(v) => updateField("webAppUrl", v)}
          hint="When friends click referral links, it directly opens this Mini Website / Web App without bot chat!"
        />
        <FormInput
          label="Telegram Bot Username"
          value={form.botUsername}
          onChange={(v) => updateField("botUsername", v)}
          hint="e.g. PhotoCash12_bot (without @)"
        />
        <FormInput
          label="BotFather App Short Name"
          value={form.appShortName || "app"}
          onChange={(v) => updateField("appShortName", v)}
          hint="The short name in @BotFather (e.g. 'app'). Direct launch link: https://t.me/PhotoCash12_bot/app?startapp=USER_ID"
        />
        <SecretTokenInput
          label="Telegram Bot API Token (গোপন টোকেন)"
          value={newBotToken}
          onChange={(v) => setNewBotToken(v)}
        />
      </SectionCard>
      <SectionCard title="Direct Earning Rules">
        <FormInput
          label="New Account Signup Bonus (USDT)"
          type="number"
          value={form.signupBonus}
          onChange={(v) => updateField("signupBonus", v)}
          hint="Added to balance when a new user registers."
        />
        <FormInput
          label="Direct Referral Bonus (USDT)"
          type="number"
          value={form.referBonus}
          onChange={(v) => updateField("referBonus", v)}
          hint="Added to referrer when a friend joins via their link."
        />
        <FormInput
          label="Reward per Photo Post (USDT)"
          type="number"
          value={form.postReward}
          onChange={(v) => updateField("postReward", v)}
          hint="USDT credited to user for publishing a photo post."
        />
        <FormInput
          label="Post Reward Interval (Minutes)"
          type="number"
          value={form.postRewardIntervalMin ?? 10}
          onChange={(v) => updateField("postRewardIntervalMin", v)}
          hint="User can earn the post reward once every this interval (Default: 10 minutes)."
        />
        <FormInput
          label="Reward per Star / প্রতি স্টারের দাম (USDT)"
          type="number"
          value={form.starReward ?? 0.002}
          onChange={(v) => updateField("starReward", v)}
          hint="পোস্টে প্রতি ১টি স্টার পেলে ইউজারের মূল ব্যালেন্সে কত USDT যোগ হবে (Default: 0.002 USDT)।"
        />
        <FormInput
          label="Passive reward per post (USDT)"
          type="number"
          value={form.passiveReward}
          onChange={(v) => updateField("passiveReward", v)}
        />
        <FormInput
          label="Passive interval (minutes)"
          type="number"
          value={form.passiveIntervalMin}
          onChange={(v) => updateField("passiveIntervalMin", v)}
          hint="Each active post generates this passive USDT every interval."
        />
      </SectionCard>

      <SectionCard title="Multi-Tier Referral Commission (%)">
        <FormInput
          label="Level 1 Commission (%)"
          type="number"
          value={form.l1Percent}
          onChange={(v) => updateField("l1Percent", v)}
          hint="Percent of earnings earned by direct inviter (Default: 20%)"
        />
        <FormInput
          label="Level 2 Commission (%)"
          type="number"
          value={form.l2Percent}
          onChange={(v) => updateField("l2Percent", v)}
          hint="Percent of earnings earned by level 2 ancestor (Default: 15%)"
        />
        <FormInput
          label="Level 3 Commission (%)"
          type="number"
          value={form.l3Percent}
          onChange={(v) => updateField("l3Percent", v)}
          hint="Percent of earnings earned by level 3 ancestor (Default: 5%)"
        />
      </SectionCard>

      <SectionCard title="Cash Out / Withdraw Rules">
        <FormInput
          label="Minimum withdraw (USDT)"
          type="number"
          value={form.minWithdraw}
          onChange={(v) => updateField("minWithdraw", v)}
        />
        <FormInput
          label="Required Referrals to Withdraw"
          type="number"
          value={form.minReferrals}
          onChange={(v) => updateField("minReferrals", v)}
          hint="User must have at least this many referrals to cash out."
        />
        <FormInput
          label="Required Stars per Withdraw (উইথড্র স্টার লিমিট)"
          type="number"
          value={form.minStars ?? 20}
          onChange={(v) => updateField("minStars", v)}
          hint="প্রতিবার উইথড্র করতে কতটা স্টার লাগবে (যেমন ১০ বা ২০ — ডিফল্ট: ২০)।"
        />
      </SectionCard>

      <SectionCard title="Admin Security & Password">
        <FormInput
          label="Admin password"
          type="password"
          value={form.adminPassword}
          onChange={(v) => updateField("adminPassword", v)}
          hint="Only you can access this panel."
        />
        <FormInput
          label="Global announcement text"
          value={form.announcement}
          onChange={(v) => updateField("announcement", v)}
        />
        <div className="space-y-1.5">
          <FormInput
            label="Verified Blue Tick Image URL (ইউজারদের নামের পাশের ব্লু টিক ইমেজ লিংক)"
            value={
              form.verifiedBadgeUrl ||
              "https://click2cash.flickcove.top/uploads/images/verifed.svg"
            }
            onChange={(v) => updateField("verifiedBadgeUrl", v)}
            hint="প্রতিটা ইউজারের নামের পাশে যে ভেরিফাইড ব্লু টিক ইমেজ দেখা যাবে সেটির লিংক এখানে পরিবর্তন করতে পারবেন।"
          />
          <div className="flex items-center gap-2 rounded-lg bg-black/30 px-3 py-2 text-[12px] text-white/80">
            <span className="text-white/50">লাইভ প্রিভিউ:</span>
            <span className="font-bold text-white">PhotoCash User</span>
            <img
              src={
                (form.verifiedBadgeUrl || "").trim() ||
                "https://click2cash.flickcove.top/uploads/images/verifed.svg"
              }
              alt="Verified Preview"
              className="h-4 w-4 object-contain"
            />
          </div>
        </div>
      </SectionCard>

      <SaveButton onSave={handleSave} saved={saved} />
    </>
  );
}

function AdsTab({
  settings,
  save,
}: {
  settings: Settings;
  save: (s: Partial<Settings>) => Promise<void>;
}) {
  const [form, setForm] = useState(settings);
  const [newBotToken, setNewBotToken] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => setForm(settings), [settings]);

  const updateField = (key: keyof Settings, value: any) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const handleSave = async () => {
    const tokenToSave = resolveBotToken(newBotToken.trim() || settings.botToken);

    await save({
      botLink: form.botLink,
      botUsername: form.botUsername,
      botToken: tokenToSave,
      supportLink: form.supportLink,
      imgbbKey: form.imgbbKey,
      adEnabled: Boolean(form.adEnabled),
      adImage: form.adImage,
      adLink: form.adLink,
      adCode: form.adCode,
      starAdLink: form.starAdLink || "https://ads.ziniyaapu7.workers.dev/",
      starReward:
        form.starReward !== undefined && form.starReward !== ("" as any)
          ? Number(form.starReward)
          : 0.002,
    });
    setNewBotToken("");
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
  };

  return (
    <>
      <SectionCard title="Banner Ads in Feed (Shown After Every Single Post)">
        <label className="flex items-center gap-2 text-[12px] font-semibold text-white/70">
          <input
            type="checkbox"
            checked={Boolean(form.adEnabled)}
            onChange={(e) => updateField("adEnabled", e.target.checked)}
            className="h-4 w-4"
          />
          Enable Banner Ads in Feed
        </label>

        <label className="block">
          <span className="text-[11px] font-semibold text-white/50">
            Ad network iframe / script code
          </span>
          <textarea
            rows={7}
            value={form.adCode}
            onChange={(e) => updateField("adCode", e.target.value)}
            className="mt-1 w-full rounded-lg bg-white/5 px-3 py-2 font-mono text-[11px] text-white outline-none ring-1 ring-white/10 focus:ring-emerald-400"
          />
          <span className="mt-0.5 block text-[10px] text-white/40">
            Directly execute HTML, JavaScript or iframe ad tags (e.g. 300x250 Adsterra).
          </span>
        </label>

        <FormInput
          label="Fallback Banner Image URL (if no script code)"
          value={form.adImage}
          onChange={(v) => updateField("adImage", v)}
        />
        <FormInput
          label="Banner Click Redirect Link"
          value={form.adLink}
          onChange={(v) => updateField("adLink", v)}
        />
      </SectionCard>

      <SectionCard title="Post Star Website Link & Star Price (স্টার লিংক ও স্টারের দাম)">
        <FormInput
          label="Reward per Star / প্রতি ১টি স্টারের দাম (USDT)"
          type="number"
          value={form.starReward ?? 0.002}
          onChange={(v) => updateField("starReward", v)}
          hint="এক একটা স্টারের দাম (Default: 0.002 USDT) — এখান থেকে যেকোনো সময় পরিবর্তন করা যাবে।"
        />
        <FormInput
          label="Star Ad Website URL (স্টার বিজ্ঞাপন লিংক)"
          value={form.starAdLink || ""}
          onChange={(v) => updateField("starAdLink", v)}
          hint="ইউজার পোস্টে স্টার এ ক্লিক করলে এই লিংকটি ওপেন হবে এবং ১ মিনিট থেকে ৬ মিনিটের মধ্যে ভিজিট সম্পন্ন করলে পোস্টে ১টি স্টার যোগ হবে এবং নির্ধারিত স্টার বোনাস পোস্টের ক্রিয়েটর পাবেন।"
        />
      </SectionCard>

      <SectionCard title="Telegram Bot & Services">
        <FormInput
          label="Bot link"
          value={form.botLink}
          onChange={(v) => updateField("botLink", v)}
          hint="Used for referral links: link?start=USER_ID"
        />
        <FormInput
          label="Bot username"
          value={form.botUsername}
          onChange={(v) => updateField("botUsername", v)}
        />
        <SecretTokenInput
          label="Bot token (গোপন টোকেন)"
          value={newBotToken}
          onChange={(v) => setNewBotToken(v)}
        />
        <FormInput
          label="Telegram Support link"
          value={form.supportLink}
          onChange={(v) => updateField("supportLink", v)}
        />
        <FormInput
          label="imgbb API key"
          value={form.imgbbKey}
          onChange={(v) => updateField("imgbbKey", v)}
        />
      </SectionCard>

      <SaveButton onSave={handleSave} saved={saved} />
    </>
  );
}

function ChannelsTab({
  settings,
  save,
}: {
  settings: Settings;
  save: (s: Partial<Settings>) => Promise<void>;
}) {
  const [enabled, setEnabled] = useState(Boolean(settings.forceChannelJoin ?? true));
  const [ch1Name, setCh1Name] = useState(
    settings.requiredChannels?.[0]?.name || "Main Channel"
  );
  const [ch1Url, setCh1Url] = useState(
    settings.requiredChannels?.[0]?.url || "https://t.me/jgjghjghh687"
  );
  const [ch2Name, setCh2Name] = useState(
    settings.requiredChannels?.[1]?.name || "Support Channel"
  );
  const [ch2Url, setCh2Url] = useState(
    settings.requiredChannels?.[1]?.url || "https://t.me/Earning_Money_Lob"
  );
  const [newBotToken, setNewBotToken] = useState("");
  const [botLink, setBotLink] = useState(
    settings.botLink || "https://t.me/PhotoCash12_bot"
  );
  const [saved, setSaved] = useState(false);
  const [testUserId, setTestUserId] = useState("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);
  const [toggleFeedback, setToggleFeedback] = useState<string | null>(null);

  useEffect(() => {
    setEnabled(Boolean(settings.forceChannelJoin ?? true));
    setCh1Name(settings.requiredChannels?.[0]?.name || "Main Channel");
    setCh1Url(settings.requiredChannels?.[0]?.url || "https://t.me/jgjghjghh687");
    setCh2Name(settings.requiredChannels?.[1]?.name || "Support Channel");
    setCh2Url(settings.requiredChannels?.[1]?.url || "https://t.me/Earning_Money_Lob");
    setBotLink(settings.botLink || "https://t.me/PhotoCash12_bot");
  }, [settings]);

  const extractClean = (urlOrName: string) => {
    return urlOrName
      .trim()
      .replace(/https?:\/\/t\.me\//i, "")
      .replace(/^@/, "")
      .split("/")[0]
      .split("?")[0]
      .trim();
  };

  const handleToggle = async () => {
    const nextState = !enabled;
    setEnabled(nextState);
    setToggling(true);
    setToggleFeedback(null);
    try {
      await save({ forceChannelJoin: nextState });
      setToggleFeedback(
        nextState
          ? "✅ ভেরিফিকেশন সিস্টেম চালু (ON) করা হয়েছে!"
          : "🔴 ভেরিফিকেশন সিস্টেম বন্ধ (OFF) করা হয়েছে! ইউজাররা এখন কোনো পপআপ ছাড়াই সরাসরি ব্যবহার করতে পারবে।"
      );
      setTimeout(() => setToggleFeedback(null), 4000);
    } catch (err: any) {
      setEnabled(!nextState);
      setToggleFeedback("❌ সেভ ব্যর্থ: " + (err?.message || "Error"));
    } finally {
      setToggling(false);
    }
  };

  const handleSave = async () => {
    const u1 = extractClean(ch1Url);
    const u2 = extractClean(ch2Url);

    const requiredChannels = [
      {
        name: ch1Name.trim() || "Main Channel",
        url: ch1Url.trim().startsWith("http")
          ? ch1Url.trim()
          : `https://t.me/${u1}`,
        username: u1,
      },
      {
        name: ch2Name.trim() || "Support Channel",
        url: ch2Url.trim().startsWith("http")
          ? ch2Url.trim()
          : `https://t.me/${u2}`,
        username: u2,
      },
    ];

    const tokenToSave = resolveBotToken(newBotToken.trim() || settings.botToken);

    await save({
      forceChannelJoin: enabled,
      requiredChannels,
      botToken: tokenToSave,
      botLink: botLink.trim(),
    });

    setNewBotToken("");
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleTestBot = async () => {
    if (!testUserId.trim()) {
      setTestResult("⚠️ অনুগ্রহ করে একটি টেলিগ্রাম ইউজার আইডি লিখুন (যেমন: 8235864550)");
      return;
    }
    setTesting(true);
    setTestResult(null);

    const u1 = extractClean(ch1Url);
    const activeToken = resolveBotToken(newBotToken.trim() || settings.botToken);
    try {
      const res = await fetch(
        `/api/verify-channel?user_id=${testUserId.trim()}&channel=${encodeURIComponent(
          u1
        )}&bot_token=${encodeURIComponent(encryptBotToken(activeToken))}`
      );
      const data = await res.json();
      if (data.ok) {
        if (data.joined) {
          setTestResult(`✅ ইউজার ${testUserId} সফলভাবে @${u1} চ্যানেলে জয়েন আছে! (Status: ${data.status})`);
        } else {
          setTestResult(`❌ ইউজার ${testUserId} এখনো @${u1} চ্যানেলে জয়েন করেনি! (${data.description || data.status})`);
        }
      } else {
        setTestResult(`❌ বট যাচাই ব্যর্থ হয়েছে: ${data.description || "Unknown error"}`);
      }
    } catch (err: any) {
      setTestResult(`❌ কানেকশন এরর: ${err.message}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <>
      {/* Master Toggle Card */}
      <section className="mb-4 rounded-2xl border border-white/10 bg-gradient-to-br from-[#171a21] to-[#12141a] p-4 shadow-lg">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Power size={18} className={enabled ? "text-emerald-400" : "text-red-400"} />
              <h2 className="text-[14px] font-bold text-white">
                চ্যানেল ভেরিফিকেশন সিস্টেম অন/অফ (Master Switch)
              </h2>
            </div>
            <p className="mt-1 text-[11px] text-white/60">
              {enabled
                ? "🟢 সিস্টেম চালু আছে: ইউজাররা ওয়েবসাইটে প্রবেশ করলে বাধ্যতামূলক চ্যানেল ভেরিফাই করতে হবে।"
                : "🔴 সিস্টেম বন্ধ আছে: কোনো পপআপ আসবে না, সরাসরি সব ইউজার ওয়েবসাইট ব্যবহার করতে পারবে।"}
            </p>
          </div>

          <button
            type="button"
            onClick={handleToggle}
            disabled={toggling}
            className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-[12px] font-bold transition-all active:scale-95 cursor-pointer shadow-md disabled:opacity-50 ${
              enabled
                ? "bg-emerald-500 text-black shadow-emerald-500/20 hover:bg-emerald-400"
                : "bg-red-600 text-white shadow-red-600/30 hover:bg-red-500"
            }`}
          >
            {toggling ? (
              <RefreshCw size={15} className="animate-spin" />
            ) : (
              <Power size={15} />
            )}
            <span>
              {toggling
                ? "সেভ হচ্ছে..."
                : enabled
                ? "সিস্টেম চালু (ON)"
                : "সিস্টেম বন্ধ (OFF)"}
            </span>
          </button>
        </div>

        {toggleFeedback && (
          <div
            className={`mt-3 rounded-xl p-2.5 text-center text-[12px] font-bold shadow-md transition-all ${
              toggleFeedback.startsWith("✅")
                ? "border border-emerald-500/50 bg-emerald-500/20 text-emerald-300"
                : "border border-red-500/50 bg-red-500/20 text-red-300"
            }`}
          >
            {toggleFeedback}
          </div>
        )}
      </section>

      {/* Channel 1 Settings */}
      <SectionCard title="১. প্রধান চ্যানেল (Channel 1 - Main Channel)">
        <FormInput
          label="চ্যানেলের নাম (Channel Name)"
          value={ch1Name}
          onChange={(v) => setCh1Name(v)}
          hint="যেমন: Main Channel অথবা আপনার চ্যানেলের নাম"
        />

        <div className="space-y-1">
          <FormInput
            label="চ্যানেল লিংক বা ইউজারনেম (Telegram Channel URL / Username)"
            value={ch1Url}
            onChange={(v) => setCh1Url(v)}
            hint="যেমন: https://t.me/jgjghjghh687 বা @jgjghjghh687"
          />
          {ch1Url && (
            <div className="flex items-center gap-2 pt-1 text-[11px]">
              <span className="text-white/40">শনাক্তকৃত ইউজারনেম:</span>
              <span className="font-mono font-bold text-emerald-400">@{extractClean(ch1Url) || "none"}</span>
              <a
                href={ch1Url.startsWith("http") ? ch1Url : `https://t.me/${extractClean(ch1Url)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto flex items-center gap-1 text-emerald-400 hover:underline"
              >
                <span>লিংক টেস্ট করুন</span>
                <ExternalLink size={11} />
              </a>
            </div>
          )}
        </div>
      </SectionCard>

      {/* Channel 2 Settings */}
      <SectionCard title="২. সাপোর্ট চ্যানেল (Channel 2 - Support Channel)">
        <FormInput
          label="চ্যানেলের নাম (Channel Name)"
          value={ch2Name}
          onChange={(v) => setCh2Name(v)}
          hint="যেমন: Support Channel অথবা ব্যাকআপ চ্যানেলের নাম"
        />

        <div className="space-y-1">
          <FormInput
            label="চ্যানেল লিংক বা ইউজারনেম (Telegram Channel URL / Username)"
            value={ch2Url}
            onChange={(v) => setCh2Url(v)}
            hint="যেমন: https://t.me/Earning_Money_Lob বা @Earning_Money_Lob"
          />
          {ch2Url && (
            <div className="flex items-center gap-2 pt-1 text-[11px]">
              <span className="text-white/40">শনাক্তকৃত ইউজারনেম:</span>
              <span className="font-mono font-bold text-emerald-400">@{extractClean(ch2Url) || "none"}</span>
              <a
                href={ch2Url.startsWith("http") ? ch2Url : `https://t.me/${extractClean(ch2Url)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-auto flex items-center gap-1 text-emerald-400 hover:underline"
              >
                <span>লিংক টেস্ট করুন</span>
                <ExternalLink size={11} />
              </a>
            </div>
          )}
        </div>
      </SectionCard>

      {/* Telegram Bot Token & API */}
      <SectionCard title="টেলিগ্রাম বট কনফিগারেশন (Telegram Bot Settings)">
        <SecretTokenInput
          label="টেলিগ্রাম বট টোকেন (Telegram Bot Token - গোপন ও সুরক্ষিত)"
          value={newBotToken}
          onChange={(v) => setNewBotToken(v)}
        />

        <FormInput
          label="টেলিগ্রাম বট লিংক (Telegram Bot Link)"
          value={botLink}
          onChange={(v) => setBotLink(v)}
          hint="যেমন: https://t.me/PhotoCash12_bot"
        />

        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200">
          <p className="font-bold">⚠️ অতি গুরুত্বপূর্ণ নিয়ম:</p>
          <p className="mt-0.5 leading-relaxed">
            টেলিগ্রামের নিয়মানুযায়ী মেম্বারশিপ চেক করার জন্য আপনার টেলিগ্রাম বটটিকে (যেমন: <strong>@PhotoCash12_bot</strong>) আপনার উভয় চ্যানেলেই অবশ্যই <strong>Administrator (অ্যাডমিন)</strong> হিসেবে যুক্ত রাখতে হবে।
          </p>
        </div>
      </SectionCard>

      {/* Live Bot Connectivity Test */}
      <SectionCard title="বট দিয়ে লাইভ মেম্বারশিপ টেস্ট করুন (Live Verification Test)">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={testUserId}
            onChange={(e) => setTestUserId(e.target.value)}
            placeholder="ইউজারের টেলিগ্রাম আইডি লিখুন (যেমন: 8235864550)"
            className="flex-1 rounded-lg bg-black/40 px-3 py-2 text-[12px] text-white outline-none ring-1 ring-white/10 focus:ring-emerald-400"
          />
          <button
            type="button"
            onClick={handleTestBot}
            disabled={testing}
            className="flex items-center justify-center gap-1.5 rounded-lg bg-white/10 px-4 py-2 text-[12px] font-bold text-white hover:bg-white/20 active:scale-95 disabled:opacity-50"
          >
            {testing ? (
              <RefreshCw size={13} className="animate-spin text-emerald-400" />
            ) : (
              <RefreshCw size={13} />
            )}
            <span>টেস্ট করুন</span>
          </button>
        </div>

        {testResult && (
          <div
            className={`mt-2 rounded-lg p-2.5 text-[11px] font-semibold leading-relaxed ${
              testResult.startsWith("✅")
                ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                : "border border-red-500/40 bg-red-500/10 text-red-300"
            }`}
          >
            {testResult}
          </div>
        )}
      </SectionCard>

      {/* Save Button */}
      <SaveButton onSave={handleSave} saved={saved} />
    </>
  );
}

function UsersTab() {
  const [users, setUsers] = useState<User[]>([]);
  const [refMapCounts, setRefMapCounts] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"newest" | "referrals" | "balance" | "banned">("newest");
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [deleteBanner, setDeleteBanner] = useState<string | null>(null);

  useEffect(() => {
    const uRef = ref(userDb, "users");
    const unsubscribe = onValue(uRef, (snap) => {
      const data = snap.val() || {};
      const list: User[] = Object.entries(data)
        .filter(([, val]: [string, any]) => val && (val.id || val.name))
        .map(([key, val]: [string, any]) => ({
          ...val,
          id: String(val.id || key),
        }));
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setUsers(list);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const rRef = ref(userDb, "referrals");
    const unsubscribe = onValue(rRef, (snap) => {
      const data = snap.val() || {};
      const counts: Record<string, number> = {};
      for (const [uid, map] of Object.entries(data)) {
        if (map && typeof map === "object") {
          counts[uid] = Object.keys(map).length;
        }
      }
      setRefMapCounts(counts);
    });
    return () => unsubscribe();
  }, []);

  const stats = useMemo(() => {
    const now = Date.now();
    const oneDayMs = 24 * 60 * 60 * 1000;
    let todayJoined = 0;
    let totalRefs = 0;
    let referredUsers = 0;
    let bannedCount = 0;

    for (const u of users) {
      if (u.createdAt && now - u.createdAt <= oneDayMs && u.createdAt <= now + 3600000) {
        todayJoined++;
      }
      const realRefCount = Math.max(Number(u.referrals) || 0, refMapCounts[u.id] || 0);
      totalRefs += realRefCount;
      if (u.referredBy) referredUsers++;
      if (u.banned) bannedCount++;
    }
    return {
      totalUsers: users.length,
      todayJoined,
      totalRefs,
      referredUsers,
      bannedCount,
    };
  }, [users, refMapCounts]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    let result = users.filter((u) => {
      if (sortBy === "banned" && !u.banned) return false;
      if (!q) return true;
      return (
        u.name?.toLowerCase().includes(q) ||
        String(u.id).includes(q) ||
        u.username?.toLowerCase().includes(q)
      );
    });

    if (sortBy === "referrals") {
      result = [...result].sort((a, b) => {
        const ra = Math.max(Number(a.referrals) || 0, refMapCounts[a.id] || 0);
        const rb = Math.max(Number(b.referrals) || 0, refMapCounts[b.id] || 0);
        return rb - ra;
      });
    } else if (sortBy === "balance") {
      result = [...result].sort(
        (a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0)
      );
    } else {
      result = [...result].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }

    return result;
  }, [users, search, sortBy, refMapCounts]);

  const displayedUsers = useMemo(
    () => filteredUsers.slice(0, visibleLimit),
    [filteredUsers, visibleLimit]
  );

  const adjustBalance = async (u: User, delta: number) => {
    await runTransaction(ref(userDb, `users/${u.id}`), (userData) => {
      if (!userData) return userData;
      return {
        ...userData,
        balance: +((userData.balance || 0) + delta).toFixed(4),
      };
    });
  };

  const setExactBalance = async (u: User) => {
    const val = window.prompt(`Set balance for ${u.name}`, String(u.balance ?? 0));
    if (val !== null) {
      await update(ref(userDb, `users/${u.id}`), { balance: Number(val) || 0 });
    }
  };

  const setExactReferrals = async (u: User) => {
    const currentRefs = Math.max(Number(u.referrals) || 0, refMapCounts[u.id] || 0);
    const val = window.prompt(`Set referral count for ${u.name}`, String(currentRefs));
    if (val !== null) {
      await update(ref(userDb, `users/${u.id}`), { referrals: Number(val) || 0 });
    }
  };

  const handleDeleteUser = async (u: User) => {
    if (deletingUid) return;
    setDeletingUid(u.id);
    setConfirmDeleteUid(null);
    try {
      // 1. Collect all post IDs from indexed user_posts/${u.id}, recent global posts, and all stories
      const [userPostsSnap, recentPostsSnap, storiesSnap] = await Promise.all([
        get(ref(contentDb, `user_posts/${u.id}`)).catch(() => null),
        get(query(ref(contentDb, "posts"), orderByKey(), limitToLast(500))).catch(() => null),
        get(ref(contentDb, "stories")).catch(() => null),
      ]);

      const contentUpdates: Record<string, null> = {};
      contentUpdates[`user_posts/${u.id}`] = null;

      let deletedPostsCount = 0;
      if (userPostsSnap && userPostsSnap.exists()) {
        Object.keys(userPostsSnap.val() || {}).forEach((pId) => {
          contentUpdates[`posts/${pId}`] = null;
          deletedPostsCount++;
        });
      }
      if (recentPostsSnap && recentPostsSnap.exists()) {
        Object.entries(recentPostsSnap.val() || {}).forEach(([pId, p]: [string, any]) => {
          if (String(p?.authorId || "") === String(u.id)) {
            if (!(`posts/${pId}` in contentUpdates)) deletedPostsCount++;
            contentUpdates[`posts/${pId}`] = null;
          }
        });
      }
      if (storiesSnap && storiesSnap.exists()) {
        Object.entries(storiesSnap.val() || {}).forEach(([sId, s]: [string, any]) => {
          if (String(s?.authorId || "") === String(u.id)) {
            contentUpdates[`stories/${sId}`] = null;
          }
        });
      }

      const userRemovals: Promise<any>[] = [
        remove(ref(userDb, `users/${u.id}`)),
        remove(ref(userDb, `referrals/${u.id}`)).catch(() => {}),
        remove(ref(userDb, `referred_records/${u.id}`)).catch(() => {}),
        update(ref(contentDb), contentUpdates),
      ];
      if (u.referredBy) {
        userRemovals.push(
          remove(ref(userDb, `referrals/${u.referredBy}/${u.id}`)).catch(() => {})
        );
      }

      await Promise.all(userRemovals);

      clearDeletedContentCaches({ userId: u.id });
      invalidateSearchCache();
      setDeleteBanner(
        `✅ ${u.name} (ID: ${u.id}) ও তার ${deletedPostsCount}টি পোস্ট + স্টোরি ডিলিট করা হয়েছে।`
      );
      window.setTimeout(() => setDeleteBanner(null), 4000);
    } catch (err) {
      console.error("Failed to delete user and content:", err);
      setDeleteBanner("❌ ডিলিট করতে সমস্যা হয়েছে, আবার চেষ্টা করুন।");
      window.setTimeout(() => setDeleteBanner(null), 4000);
    } finally {
      setDeletingUid(null);
    }
  };

  return (
    <>
      {deleteBanner && (
        <div className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-[11.5px] font-bold text-emerald-200">
          {deleteBanner}
        </div>
      )}
      {/* Live User & Referral Counter Summary */}
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-center">
          <p className="text-[10px] font-semibold text-emerald-300/80">মোট ইউজার (Total Users)</p>
          <p className="mt-0.5 text-[18px] font-extrabold text-emerald-400">
            {stats.totalUsers}
          </p>
        </div>
        <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-2.5 text-center">
          <p className="text-[10px] font-semibold text-sky-300/80">২৪ ঘণ্টায় নতুন জয়েন</p>
          <p className="mt-0.5 text-[18px] font-extrabold text-sky-400">
            +{stats.todayJoined}
          </p>
        </div>
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-center">
          <p className="text-[10px] font-semibold text-amber-300/80">মোট রিয়েল রেফার</p>
          <p className="mt-0.5 text-[18px] font-extrabold text-amber-400">
            {stats.totalRefs}
          </p>
        </div>
        <div className="rounded-xl border border-purple-500/30 bg-purple-500/10 p-2.5 text-center">
          <p className="text-[10px] font-semibold text-purple-300/80">রেফারে আসা ইউজার</p>
          <p className="mt-0.5 text-[18px] font-extrabold text-purple-400">
            {stats.referredUsers}
          </p>
        </div>
      </div>

      {/* Search Bar */}
      <div className="mb-2.5 flex items-center gap-2 rounded-xl bg-white/5 px-3 py-2">
        <Search size={14} className="text-white/40" />
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setVisibleLimit(60);
          }}
          placeholder="Search by name, username or chat ID"
          className="w-full bg-transparent text-[12px] text-white outline-none"
        />
      </div>

      {/* Sort / Filter Tabs */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(
          [
            { id: "newest", label: `সব ইউজার (${users.length})` },
            { id: "referrals", label: "🔥 বেশি রেফার (Top Refs)" },
            { id: "balance", label: "💰 বেশি ব্যালেন্স (Top Balance)" },
            { id: "banned", label: `🚫 ব্যানড (${stats.bannedCount})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setSortBy(tab.id);
              setVisibleLimit(60);
            }}
            className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
              sortBy === tab.id
                ? "bg-emerald-500 text-black"
                : "bg-white/10 text-white/70 hover:bg-white/15"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <p className="mb-2 text-[11px] text-white/50">
        দেখানো হচ্ছে {displayedUsers.length} / মোট {filteredUsers.length} জন ইউজার
      </p>

      <ul className="space-y-2 pb-6">
        {displayedUsers.map((u) => {
          const realL1Refs = Math.max(Number(u.referrals) || 0, refMapCounts[u.id] || 0);
          return (
            <li key={u.id} className="rounded-xl bg-white/5 p-3">
              <div className="flex items-center gap-2">
                <img
                  src={u.photo}
                  alt=""
                  className="h-9 w-9 rounded-full object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-bold">{u.name}</p>
                  <p className="truncate text-[10px] text-white/40">
                    @{u.username} • ID {u.id} • {formatTimeAgo(u.createdAt || Date.now())}
                    {u.referredBy ? ` • RefBy: ${u.referredBy}` : ""}
                  </p>
                </div>
                {u.banned && (
                  <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-bold text-red-400">
                    banned
                  </span>
                )}
              </div>

              <div className="mt-2 grid grid-cols-4 gap-1 text-center text-[10px]">
                <MiniStat label="Balance" value={formatUSDT(u.balance || 0, 3)} />
                <MiniStat label="Posts" value={String(u.postCount || 0)} />
                <MiniStat label="L1 Refs" value={String(realL1Refs)} />
                <MiniStat label="L2 Refs" value={String(u.l2Referrals || 0)} />
              </div>

              <div className="mt-2 flex flex-wrap gap-1.5">
                <ActionPill onClick={() => adjustBalance(u, 1)}>+1</ActionPill>
                <ActionPill onClick={() => adjustBalance(u, -1)}>-1</ActionPill>
                <ActionPill onClick={() => setExactBalance(u)}>Set balance</ActionPill>
                <ActionPill onClick={() => setExactReferrals(u)}>Set referrals</ActionPill>
                <ActionPill
                  onClick={() =>
                    update(ref(userDb, `users/${u.id}`), { banned: !u.banned })
                  }
                >
                  {u.banned ? "Unban" : "Ban"}
                </ActionPill>
                {confirmDeleteUid === u.id ? (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={deletingUid === u.id}
                      onClick={() => handleDeleteUser(u)}
                      className="rounded-full bg-red-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-red-700"
                    >
                      {deletingUid === u.id ? "Deleting..." : "Confirm Delete"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteUid(null)}
                      className="rounded-full bg-white/10 px-2.5 py-1 text-[10.5px] font-semibold text-white/80"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <ActionPill
                    danger
                    onClick={() => setConfirmDeleteUid(u.id)}
                  >
                    {deletingUid === u.id ? "Deleting..." : "Delete"}
                  </ActionPill>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {visibleLimit < filteredUsers.length && (
        <button
          type="button"
          onClick={() => setVisibleLimit((prev) => prev + 60)}
          className="mb-8 w-full rounded-xl bg-white/10 py-2.5 text-[12px] font-bold text-white hover:bg-white/15"
        >
          আরো ইউজার দেখুন ({filteredUsers.length - visibleLimit} জন বাকি)
        </button>
      )}
    </>
  );
}

function PostsTab() {
  const [subTab, setSubTab] = useState<"posts" | "stories">("posts");
  const [posts, setPosts] = useState<Post[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [fetchLimit, setFetchLimit] = useState(80);
  const [totalPostsCount, setTotalPostsCount] = useState<number | null>(null);
  const [userPostsLookup, setUserPostsLookup] = useState<Post[]>([]);
  const [lookupLoading, setLookupLoading] = useState(false);

  const [stories, setStories] = useState<Story[]>([]);
  const [storiesLoading, setStoriesLoading] = useState(true);
  const [storyLimit, setStoryLimit] = useState(120);

  const [search, setSearch] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Fetch lightweight total post count via shallow=true
  useEffect(() => {
    let active = true;
    fetch(`${contentFirebaseConfig.databaseURL}/posts.json?shallow=true`)
      .then((r) => (r.ok ? r.json() : null))
      .then((keys) => {
        if (active && keys && typeof keys === "object") {
          setTotalPostsCount(Object.keys(keys).length);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Load latest batch of posts using limitToLast + REST fallback so Admin Panel loads in < 500ms
  useEffect(() => {
    let active = true;
    let receivedLive = false;
    setPostsLoading(true);

    const applyPosts = (data: Record<string, any> | null, fromLive: boolean) => {
      if (!active) return;
      if (fromLive) receivedLive = true;
      const now = Date.now();
      const list: Post[] = [];
      if (data && typeof data === "object") {
        for (const [id, val] of Object.entries(data)) {
          const norm = normalizePostEntry(id, val);
          if (norm) list.push(norm);
        }
      }
      list.sort((a, b) => compareNewestFirst(a, b, now));
      setPosts(list);
      setPostsLoading(false);
    };

    fetchRtdbLast(contentFirebaseConfig.databaseURL, "posts", fetchLimit, 6000)
      .then((restData) => {
        if (active && !receivedLive && restData && typeof restData === "object") {
          applyPosts(restData, false);
        }
      })
      .catch(() => {});

    const pQuery = query(
      ref(contentDb, "posts"),
      orderByKey(),
      limitToLast(fetchLimit)
    );
    const unsubscribe = onValue(
      pQuery,
      (snap) => applyPosts(snap.val() || {}, true),
      () => {
        if (active) setPostsLoading(false);
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [fetchLimit]);

  // Load stories batch for moderation with REST fallback
  useEffect(() => {
    let active = true;
    let receivedLive = false;
    setStoriesLoading(true);

    const applyStories = (data: Record<string, any> | null, fromLive: boolean) => {
      if (!active) return;
      if (fromLive) receivedLive = true;
      const now = Date.now();
      const list: Story[] = [];
      if (data && typeof data === "object") {
        for (const [id, s] of Object.entries(data)) {
          const norm = normalizeStoryEntry(id, s, now);
          if (norm) list.push(norm);
        }
      }
      list.sort((a, b) => compareNewestFirst(a, b, now));
      setStories(list);
      setStoriesLoading(false);
    };

    fetchRtdbLast(contentFirebaseConfig.databaseURL, "stories", storyLimit, 6000)
      .then((restData) => {
        if (active && !receivedLive && restData && typeof restData === "object") {
          applyStories(restData, false);
        }
      })
      .catch(() => {});

    const sQuery = query(
      ref(contentDb, "stories"),
      orderByKey(),
      limitToLast(storyLimit)
    );
    const unsubscribe = onValue(
      sQuery,
      (snap) => applyStories(snap.val() || {}, true),
      () => {
        if (active) setStoriesLoading(false);
      }
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [storyLimit]);

  // Direct fast lookup when searching by numeric User ID (finds all posts of that user across entire DB)
  useEffect(() => {
    const trimmed = search.trim();
    if (!/^\d{5,}$/.test(trimmed)) {
      setUserPostsLookup([]);
      return;
    }
    let active = true;
    setLookupLoading(true);
    get(ref(contentDb, `user_posts/${trimmed}`))
      .then((snap) => {
        if (!active) return;
        const data = snap.val() || {};
        const now = Date.now();
        const list: Post[] = Object.entries(data).map(([id, val]: [string, any]) => ({
          id: val?.id || id,
          authorId: String(val?.authorId || trimmed),
          authorName: val?.authorName || "Unknown user",
          authorUsername: val?.authorUsername || "user",
          authorPhoto:
            val?.authorPhoto || generateAvatar(val?.authorName || "U", trimmed),
          caption: val?.caption ?? "",
          imageUrl: val?.imageUrl || "",
          createdAt: Number(val?.createdAt) || 0,
          likes: val?.likes || {},
          stars: val?.stars || 0,
          starsCount: val?.starsCount ?? (typeof val?.stars === "number" ? val.stars : 0),
          comments: val?.comments || {},
        }));
        list.sort((a, b) => compareNewestFirst(a, b, now));
        setUserPostsLookup(list);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLookupLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search]);

  const mergedPosts = useMemo(() => {
    if (userPostsLookup.length === 0) return posts;
    const map = new Map<string, Post>();
    for (const p of userPostsLookup) map.set(p.id, p);
    for (const p of posts) {
      if (!map.has(p.id)) map.set(p.id, p);
    }
    const now = Date.now();
    return Array.from(map.values()).sort((a, b) => compareNewestFirst(a, b, now));
  }, [posts, userPostsLookup]);

  const filteredPosts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return mergedPosts;
    return mergedPosts.filter(
      (p) =>
        (p.authorName || "").toLowerCase().includes(q) ||
        (p.authorUsername || "").toLowerCase().includes(q) ||
        (p.caption || "").toLowerCase().includes(q) ||
        (p.id || "").toLowerCase().includes(q) ||
        (p.authorId || "").toLowerCase().includes(q)
    );
  }, [mergedPosts, search]);

  const filteredStories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return stories;
    return stories.filter(
      (s) =>
        (s.authorName || "").toLowerCase().includes(q) ||
        (s.id || "").toLowerCase().includes(q) ||
        (s.authorId || "").toLowerCase().includes(q)
    );
  }, [stories, search]);

  const handleDeletePost = async (p: Post) => {
    if (deletingKey) return;
    setDeletingKey(p.id);
    setConfirmDeleteKey(null);
    try {
      const updates: Record<string, null> = {
        [`posts/${p.id}`]: null,
      };
      if (p.authorId) {
        updates[`user_posts/${p.authorId}/${p.id}`] = null;
      }
      await update(ref(contentDb), updates);

      if (p.authorId) {
        runTransaction(ref(userDb, `users/${p.authorId}/postCount`), (cur) =>
          Math.max(0, (Number(cur) || 1) - 1)
        ).catch(() => {});
      }

      setPosts((prev) => prev.filter((item) => item.id !== p.id));
      setUserPostsLookup((prev) => prev.filter((item) => item.id !== p.id));
      setTotalPostsCount((prev) => (prev !== null ? Math.max(0, prev - 1) : prev));
      clearDeletedContentCaches({ postId: p.id });
      if (p.authorId) {
        try {
          sessionStorage.removeItem(`pc_user_posts_v2_${p.authorId}`);
        } catch {}
      }
      setStatusMsg(`✅ "${p.authorName}" এর পোস্ট ডিলিট হয়েছে (ইউজার প্যানেল থেকেও রিমুভ হয়েছে)।`);
      window.setTimeout(() => setStatusMsg(null), 3500);
    } catch (err) {
      console.error("Failed to delete post:", err);
      setStatusMsg("❌ পোস্ট ডিলিট করা যায়নি, আবার চেষ্টা করুন।");
      window.setTimeout(() => setStatusMsg(null), 3500);
    } finally {
      setDeletingKey(null);
    }
  };

  const handleDeleteStory = async (s: Story) => {
    if (deletingKey) return;
    setDeletingKey(s.id);
    setConfirmDeleteKey(null);
    try {
      await remove(ref(contentDb, `stories/${s.id}`));
      setStories((prev) => prev.filter((item) => item.id !== s.id));
      clearDeletedContentCaches({ storyId: s.id });
      setStatusMsg(`✅ "${s.authorName}" এর স্টোরি ডিলিট হয়েছে।`);
      window.setTimeout(() => setStatusMsg(null), 3500);
    } catch (err) {
      console.error("Failed to delete story:", err);
      setStatusMsg("❌ স্টোরি ডিলিট করা যায়নি, আবার চেষ্টা করুন।");
      window.setTimeout(() => setStatusMsg(null), 3500);
    } finally {
      setDeletingKey(null);
    }
  };

  return (
    <div className="space-y-3 pb-8">
      {/* Sub-tabs: Posts vs Stories */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setSubTab("posts");
            setVisibleLimit(60);
          }}
          className={`flex-1 rounded-xl py-2 text-[12px] font-bold transition ${
            subTab === "posts"
              ? "bg-white text-black shadow"
              : "bg-white/10 text-white/70 hover:bg-white/15"
          }`}
        >
          📸 Posts ({totalPostsCount ?? posts.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setSubTab("stories");
            setVisibleLimit(60);
          }}
          className={`flex-1 rounded-xl py-2 text-[12px] font-bold transition ${
            subTab === "stories"
              ? "bg-white text-black shadow"
              : "bg-white/10 text-white/70 hover:bg-white/15"
          }`}
        >
          ⏳ Stories ({stories.length})
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-[11.5px] font-bold text-emerald-200">
          {statusMsg}
        </div>
      )}

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search size={14} className="absolute left-3 top-3 text-white/40" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setVisibleLimit(60);
            }}
            placeholder="Search by author name, user ID, caption, or post ID..."
            className="w-full rounded-xl bg-white/5 py-2 pl-9 pr-8 text-[12px] text-white placeholder-white/40 outline-none ring-1 ring-white/10 focus:ring-brand-orange"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-2.5 text-white/40 hover:text-white"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {subTab === "posts" ? (
        <>
          <div className="flex items-center justify-between text-[11px] text-white/50">
            <p>
              লোড হয়েছে {posts.length}
              {totalPostsCount !== null ? ` / মোট ${totalPostsCount}` : ""} পোস্ট
              {search ? ` • ম্যাচ ${filteredPosts.length}টি` : ""}
              {lookupLoading ? " • ইউজার পোস্ট খুঁজছে..." : ""}
            </p>
            <p>দেখানো হচ্ছে {Math.min(visibleLimit, filteredPosts.length)}টি</p>
          </div>

          {postsLoading && posts.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-white/60">
              <LoaderCircle size={16} className="animate-spin text-brand-orange" />
              পোস্ট লোড হচ্ছে...
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="rounded-xl bg-white/5 px-4 py-8 text-center">
              <p className="text-[12px] text-white/60">
                লোড করা {posts.length}টি পোস্টের মধ্যে কিছু পাওয়া যায়নি।
              </p>
              {totalPostsCount !== null && fetchLimit < totalPostsCount && (
                <button
                  type="button"
                  onClick={() => setFetchLimit((prev) => prev + 200)}
                  className="mt-3 rounded-lg bg-brand-orange px-3.5 py-1.5 text-[11px] font-bold text-white"
                >
                  আরো পুরোনো পোস্ট থেকে খুঁজুন (+200)
                </button>
              )}
            </div>
          ) : (
            <ul className="space-y-2">
              {filteredPosts.slice(0, visibleLimit).map((p) => {
                const isFuture = Number(p.createdAt) > Date.now() + 300000;
                const likesCount = Object.keys(p.likes || {}).length;
                const commentsCount = Object.keys(p.comments || {}).length;
                return (
                  <li key={p.id} className="rounded-xl bg-white/5 p-2.5">
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        onClick={() => p.imageUrl && setPreviewImage(p.imageUrl)}
                        className="shrink-0 overflow-hidden rounded-lg bg-black/40"
                      >
                        <img
                          src={p.imageUrl}
                          alt=""
                          className="h-16 w-16 object-cover"
                        />
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <img
                            src={p.authorPhoto}
                            alt=""
                            className="h-5 w-5 shrink-0 rounded-full object-cover"
                          />
                          <p className="truncate text-[12.5px] font-bold text-white">
                            {p.authorName}
                          </p>
                          {isFuture && (
                            <span className="shrink-0 rounded bg-red-500/20 px-1.5 py-0.5 text-[9px] font-bold text-red-300">
                              ⚠️ Future
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-white/55">
                          {p.authorId && (
                            <button
                              type="button"
                              onClick={() => setSearch(p.authorId)}
                              className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[9.5px] text-sky-300 hover:bg-white/20"
                              title="এই ইউজারের সব পোস্ট দেখুন"
                            >
                              UID: {p.authorId}
                            </button>
                          )}
                          <span>{formatTimeAgo(p.createdAt)}</span>
                          <span>• ❤️ {likesCount}</span>
                          <span>• 💬 {commentsCount}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[11px] text-white/75">
                          {p.caption || "(No caption)"}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[9px] text-white/30">
                          Post: {p.id}
                        </p>
                      </div>
                      <div className="shrink-0">
                        {confirmDeleteKey === p.id ? (
                          <div className="flex flex-col gap-1">
                            <button
                              type="button"
                              disabled={deletingKey === p.id}
                              onClick={() => handleDeletePost(p)}
                              className="rounded-lg bg-red-600 px-2.5 py-1 text-[10px] font-bold text-white hover:bg-red-700"
                            >
                              {deletingKey === p.id ? "..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey(null)}
                              className="rounded-lg bg-white/10 px-2.5 py-1 text-[10px] font-semibold text-white/70"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            aria-label="Delete post"
                            onClick={() => setConfirmDeleteKey(p.id)}
                            className="rounded-lg bg-red-500/20 p-2 text-red-400 hover:bg-red-500/30"
                          >
                            <Trash size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {visibleLimit < filteredPosts.length ? (
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + 60)}
              className="w-full rounded-xl bg-white/10 py-2.5 text-[12px] font-bold text-white hover:bg-white/15"
            >
              আরো পোস্ট দেখুন ({filteredPosts.length - visibleLimit} টি লোডেড বাকি)
            </button>
          ) : (
            (totalPostsCount === null || fetchLimit < totalPostsCount) && (
              <button
                type="button"
                onClick={() => {
                  setFetchLimit((prev) => prev + 120);
                  setVisibleLimit((prev) => prev + 120);
                }}
                className="w-full rounded-xl bg-white/10 py-2.5 text-[12px] font-bold text-white hover:bg-white/15"
              >
                Firebase থেকে আরো পুরোনো পোস্ট লোড করুন (+120)
              </button>
            )
          )}
        </>
      ) : (
        <>
          <div className="flex items-center justify-between text-[11px] text-white/50">
            <p>মোট স্টোরি {filteredStories.length}টি</p>
            <p>দেখানো হচ্ছে {Math.min(visibleLimit, filteredStories.length)}টি</p>
          </div>

          {storiesLoading && stories.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-[12px] text-white/60">
              <LoaderCircle size={16} className="animate-spin text-brand-orange" />
              স্টোরি লোড হচ্ছে...
            </div>
          ) : filteredStories.length === 0 ? (
            <p className="py-10 text-center text-[12px] text-white/50">কোনো স্টোরি নেই।</p>
          ) : (
            <ul className="space-y-2">
              {filteredStories.slice(0, visibleLimit).map((s) => (
                <li key={s.id} className="flex items-center gap-2.5 rounded-xl bg-white/5 p-2.5">
                  <button
                    type="button"
                    onClick={() => s.imageUrl && setPreviewImage(s.imageUrl)}
                    className="shrink-0 overflow-hidden rounded-lg bg-black/40"
                  >
                    <img src={s.imageUrl} alt="" className="h-14 w-14 object-cover" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <img
                        src={s.authorPhoto}
                        alt=""
                        className="h-5 w-5 shrink-0 rounded-full object-cover"
                      />
                      <p className="truncate text-[12.5px] font-bold text-white">
                        {s.authorName}
                      </p>
                    </div>
                    <p className="mt-0.5 text-[10px] text-white/50">
                      UID: {s.authorId || "N/A"} • {formatTimeAgo(s.createdAt)}
                    </p>
                    <p className="truncate font-mono text-[9px] text-white/30">
                      Story: {s.id}
                    </p>
                  </div>
                  {confirmDeleteKey === s.id ? (
                    <div className="flex flex-col gap-1">
                      <button
                        type="button"
                        disabled={deletingKey === s.id}
                        onClick={() => handleDeleteStory(s)}
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-[10px] font-bold text-white"
                      >
                        {deletingKey === s.id ? "..." : "Confirm"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteKey(null)}
                        className="rounded-lg bg-white/10 px-2.5 py-1 text-[10px] text-white/70"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label="Delete story"
                      onClick={() => setConfirmDeleteKey(s.id)}
                      className="rounded-lg bg-red-500/20 p-2 text-red-400 hover:bg-red-500/30"
                    >
                      <Trash size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {stories.length >= storyLimit && (
            <button
              type="button"
              onClick={() => setStoryLimit((prev) => prev + 150)}
              className="w-full rounded-xl bg-white/10 py-2.5 text-[12px] font-bold text-white hover:bg-white/15"
            >
              আরো স্টোরি লোড করুন (+150)
            </button>
          )}
        </>
      )}

      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
        >
          <button
            type="button"
            onClick={() => setPreviewImage(null)}
            aria-label="Close preview"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white"
          >
            <X size={18} />
          </button>
          <img
            src={previewImage}
            alt="Preview"
            className="max-h-[85vh] max-w-full rounded-xl object-contain"
          />
        </div>
      )}
    </div>
  );
}

function formatAdminDateTime(timestamp?: number): string {
  if (!timestamp) return "—";
  const d = new Date(timestamp);
  if (isNaN(d.getTime())) return "—";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss}`;
}

function formatMethodLabelAdmin(method: string): string {
  const lower = (method || "").toLowerCase();
  if (lower.includes("bkash")) return "BKASH";
  if (lower.includes("nagad")) return "NAGAD";
  if (lower.includes("binance")) return "BINANCE";
  return (method || "BKASH").toUpperCase();
}

function WithdrawalsTab({
  settings,
  save,
}: {
  settings: Settings;
  save: (s: Partial<Settings>) => Promise<void>;
}) {
  const [withdrawals, setWithdrawals] = useState<(Withdrawal & { orderNumber: number })[]>([]);
  const [adminChatId, setAdminChatId] = useState(settings.adminChatId || "");
  const [savingChatId, setSavingChatId] = useState(false);
  const [chatIdMsg, setChatIdMsg] = useState<string | null>(null);
  const [copiedAccount, setCopiedAccount] = useState<string | null>(null);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);

  // Filter & Search
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Number editing state per withdrawal ID
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editedNumbers, setEditedNumbers] = useState<Record<string, string>>({});
  const [processingId, setProcessingId] = useState<string | null>(null);

  useEffect(() => {
    setAdminChatId(settings.adminChatId || "");
  }, [settings.adminChatId]);

  useEffect(() => {
    const wRef = ref(userDb, "withdrawals");
    const unsubscribe = onValue(wRef, (snap) => {
      const data = snap.val() || {};
      const allList: Withdrawal[] = Object.entries(data).map(([key, val]: [string, any]) => ({
        ...val,
        id: val.id || key,
      }));

      // Sort oldest to newest first to assign sequential serial numbers (#1 -> WD-0000000001)
      const asc = [...allList].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const withSerial = asc.map((w, idx) => ({
        ...w,
        orderNumber: idx + 1,
      }));

      // Display newest requests at top (serial order visible on each card)
      withSerial.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setWithdrawals(withSerial);
    });
    return () => unsubscribe();
  }, []);

  const handleSaveAdminChatId = async () => {
    setSavingChatId(true);
    setChatIdMsg(null);
    try {
      await save({ adminChatId: adminChatId.trim() });
      setChatIdMsg("✅ অ্যাডমিন নোটিফিকেশন চ্যাট আইডি সেভ হয়েছে!");
      setTimeout(() => setChatIdMsg(null), 3500);
    } catch (err: any) {
      setChatIdMsg("❌ সেভ ব্যর্থ: " + err.message);
    } finally {
      setSavingChatId(false);
    }
  };

  // Save edited number AND automatically approve (or approve directly)
  const handleSaveAndApprove = async (item: Withdrawal & { orderNumber: number }, customAccount?: string) => {
    const finalAccount = (
      customAccount !== undefined
        ? customAccount
        : editedNumbers[item.id] !== undefined
        ? editedNumbers[item.id]
        : item.account
    ).trim();

    if (!finalAccount) return;
    setProcessingId(item.id);

    try {
      const now = Date.now();
      await update(ref(userDb, `withdrawals/${item.id}`), {
        account: finalAccount,
        status: "approved",
        updatedAt: now,
      });

      // Also update user's saved account number if edited
      if (finalAccount !== item.account) {
        const lowerMethod = (item.method || "").toLowerCase();
        const userFieldUpdate: Record<string, string> = {};
        if (lowerMethod.includes("bkash")) userFieldUpdate.bkashNumber = finalAccount;
        else if (lowerMethod.includes("nagad")) userFieldUpdate.nagadNumber = finalAccount;
        else userFieldUpdate.binanceId = finalAccount;

        await update(ref(userDb, `users/${item.uid}`), userFieldUpdate).catch(() => {});
      }

      setEditingId(null);

      // Send Telegram Notification to the User via Bot
      const botToken = resolveBotToken(settings.botToken);
      const wdCode = `WD-${String(item.orderNumber).padStart(10, "0")}`;
      const msg =
        `🎉 <b>অভিনন্দন! আপনার উইথড্র সফল (Successful) হয়েছে!</b>\n\n` +
        `🧾 <b>সিরিয়াল আইডি:</b> <code>${wdCode}</code>\n` +
        `💵 <b>পরিমাণ:</b> $${item.amount.toFixed(2)} USDT\n` +
        `💳 <b>পেমেন্ট মেথড:</b> ${formatMethodLabelAdmin(item.method)}\n` +
        `📞 <b>একাউন্ট / নাম্বার:</b> <code>${finalAccount}</code>\n` +
        `✅ <b>স্ট্যাটাস:</b> Successful (পেমেন্ট সম্পন্ন হয়েছে)\n\n` +
        `আপনার একাউন্টে টাকা সফলভাবে পাঠানো হয়েছে। PhotoCash-এ কাজ করার জন্য ধন্যবাদ! 📸💸`;
      await sendTelegramBotMessage(botToken, item.uid, msg).catch(() => {});
    } catch (err) {
      console.error("Approve withdrawal error:", err);
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (item: Withdrawal & { orderNumber: number }) => {
    setProcessingId(item.id);
    try {
      const now = Date.now();
      await update(ref(userDb, `withdrawals/${item.id}`), {
        status: "rejected",
        updatedAt: now,
      });

      await runTransaction(ref(userDb, `users/${item.uid}`), (u) => {
        if (!u) return u;
        return {
          ...u,
          balance: +((u.balance || 0) + item.amount).toFixed(4),
        };
      });

      const botToken = resolveBotToken(settings.botToken);
      const wdCode = `WD-${String(item.orderNumber).padStart(10, "0")}`;
      const msg =
        `⚠️ <b>আপনার উইথড্র রিকোয়েস্ট বাতিল করা হয়েছে</b>\n\n` +
        `🧾 <b>সিরিয়াল আইডি:</b> <code>${wdCode}</code>\n` +
        `💵 <b>পরিমাণ:</b> $${item.amount.toFixed(2)} USDT (${formatMethodLabelAdmin(item.method)})\n` +
        `📞 <b>একাউন্ট:</b> <code>${item.account}</code>\n` +
        `❌ <b>স্ট্যাটাস:</b> Rejected\n\n` +
        `উইথড্র করার $${item.amount.toFixed(2)} USDT আপনার PhotoCash একাউন্টে রিফান্ড করা হয়েছে। সঠিক ফোন নাম্বার বা একাউন্ট দিয়ে পুনরায় চেষ্টা করুন।`;
      await sendTelegramBotMessage(botToken, item.uid, msg).catch(() => {});
    } catch (err) {
      console.error("Reject withdrawal error:", err);
    } finally {
      setProcessingId(null);
    }
  };

  const copyNumber = (text: string, id: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedAccount(id);
    setTimeout(() => setCopiedAccount(null), 1500);
  };

  const copyUserId = (uid: string, id: string) => {
    navigator.clipboard?.writeText(uid);
    setCopiedUid(id);
    setTimeout(() => setCopiedUid(null), 1500);
  };

  const filteredList = useMemo(() => {
    return withdrawals.filter((w) => {
      if (statusFilter !== "all" && w.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const wdCode = `wd-${String(w.orderNumber).padStart(10, "0")}`;
        const matchCode = wdCode.includes(q) || String(w.orderNumber) === q;
        const matchAccount = (w.account || "").toLowerCase().includes(q);
        const matchUid = (w.uid || "").toLowerCase().includes(q);
        const matchName = (w.name || "").toLowerCase().includes(q);
        const matchUser = (w.username || "").toLowerCase().includes(q);
        return matchCode || matchAccount || matchUid || matchName || matchUser;
      }
      return true;
    });
  }, [withdrawals, statusFilter, searchQuery]);

  const pendingCount = withdrawals.filter((w) => w.status === "pending").length;
  const approvedCount = withdrawals.filter((w) => w.status === "approved").length;
  const rejectedCount = withdrawals.filter((w) => w.status === "rejected").length;

  return (
    <div className="space-y-4 pb-8">
      {/* Admin Telegram Notification Config */}
      <section className="rounded-2xl border border-white/10 bg-[#171a21] p-4 shadow-lg">
        <div className="flex items-center gap-2">
          <Send size={16} className="text-emerald-400" />
          <h2 className="text-[13px] font-bold text-white">
            অ্যাডমিন টেলিগ্রাম নোটিফিকেশন (Withdrawal Alert)
          </h2>
        </div>
        <p className="mt-1 text-[11px] text-white/60">
          যেকোনো ইউজার ক্যাশআউট রিকোয়েস্ট দিলে সরাসরি এই পেইজে সিরিয়াল অনুযায়ী চলে আসবে এবং আপনার টেলিগ্রামেও মেসেজ যাবে।
        </p>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={adminChatId}
            onChange={(e) => setAdminChatId(e.target.value)}
            placeholder="আপনার টেলিগ্রাম চ্যাট আইডি বা চ্যানেল আইডি (যেমন: 8235864550)"
            className="flex-1 rounded-xl bg-black/40 px-3.5 py-2.5 text-[12px] text-white outline-none ring-1 ring-white/10 focus:ring-emerald-400"
          />
          <button
            type="button"
            onClick={handleSaveAdminChatId}
            disabled={savingChatId}
            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-[12px] font-bold text-black transition active:scale-95 hover:bg-emerald-400 disabled:opacity-50"
          >
            {savingChatId ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
            <span>সেভ করুন</span>
          </button>
        </div>

        {chatIdMsg && (
          <p
            className={`mt-2 text-[11.5px] font-bold ${
              chatIdMsg.startsWith("✅") ? "text-emerald-400" : "text-red-400"
            }`}
          >
            {chatIdMsg}
          </p>
        )}
      </section>

      {/* Filter & Search Section */}
      <section className="rounded-2xl border border-white/10 bg-[#171a21] p-3.5 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`rounded-xl px-3 py-1.5 text-[11.5px] font-bold transition ${
              statusFilter === "all"
                ? "bg-white text-black"
                : "bg-white/5 text-white/70 hover:bg-white/10"
            }`}
          >
            সব রিকোয়েস্ট ({withdrawals.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("pending")}
            className={`rounded-xl px-3 py-1.5 text-[11.5px] font-bold transition ${
              statusFilter === "pending"
                ? "bg-amber-500 text-black"
                : "bg-amber-500/15 text-amber-400 hover:bg-amber-500/25"
            }`}
          >
            ⏳ Pending Review ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("approved")}
            className={`rounded-xl px-3 py-1.5 text-[11.5px] font-bold transition ${
              statusFilter === "approved"
                ? "bg-emerald-500 text-black"
                : "bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25"
            }`}
          >
            ✅ Successful ({approvedCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter("rejected")}
            className={`rounded-xl px-3 py-1.5 text-[11.5px] font-bold transition ${
              statusFilter === "rejected"
                ? "bg-rose-500 text-white"
                : "bg-rose-500/15 text-rose-400 hover:bg-rose-500/25"
            }`}
          >
            ❌ Rejected ({rejectedCount})
          </button>
        </div>

        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="সিরিয়াল (WD-0000000001), নাম্বার (017...), ইউজার আইডি বা নাম দিয়ে খুঁজুন..."
            className="w-full rounded-xl bg-black/40 pl-9 pr-3.5 py-2 text-[12px] text-white outline-none ring-1 ring-white/10 focus:ring-emerald-400"
          />
        </div>
      </section>

      {/* Withdrawals Serial List */}
      {filteredList.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#171a21] py-12 text-center text-[12.5px] text-white/50">
          কোনো পেমেন্ট রিকোয়েস্ট পাওয়া যায়নি।
        </div>
      ) : (
        <ul className="space-y-3">
          {filteredList.map((w) => {
            const wdCode = `WD-${String(w.orderNumber).padStart(10, "0")}`;
            const currentNumberValue =
              editedNumbers[w.id] !== undefined ? editedNumbers[w.id] : w.account;
            const isEditing = editingId === w.id;
            const isNumberChanged =
              editedNumbers[w.id] !== undefined &&
              editedNumbers[w.id].trim() !== w.account.trim();
            const isPhone = /^(01|\+8801)\d{9}/.test(w.account.trim());
            const isBusy = processingId === w.id;

            return (
              <li
                key={w.id}
                className="rounded-2xl border border-white/15 bg-[#171a21] p-4 shadow-md"
              >
                {/* Top Row: Serial # & WD Code on Left, Status on Right */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-amber-500/20 px-2 py-0.5 text-[11px] font-extrabold text-amber-400">
                      সিরিয়াল #{w.orderNumber}
                    </span>
                    <span className="text-[15px] font-extrabold tracking-tight text-white">
                      {wdCode}
                    </span>
                  </div>

                  {w.status === "approved" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-3 py-1 text-[11.5px] font-extrabold text-emerald-400 border border-emerald-500/30">
                      <CheckCircle2 size={13} />
                      <span>Successful (পেমেন্ট সম্পন্ন)</span>
                    </span>
                  ) : w.status === "rejected" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-3 py-1 text-[11.5px] font-extrabold text-rose-400 border border-rose-500/30">
                      <XCircle size={13} />
                      <span>Rejected</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-3 py-1 text-[11.5px] font-extrabold text-amber-400 border border-amber-500/30">
                      <span>Pending Review</span>
                    </span>
                  )}
                </div>

                {/* Details Table matching Withdrawal Records */}
                <div className="mt-3 space-y-2 text-[13px]">
                  {/* User Name & Telegram Link */}
                  <div className="flex items-center justify-between">
                    <span className="text-white/50">User Name</span>
                    <div className="flex items-center gap-1.5 font-bold text-white">
                      <span>{w.name}</span>
                      {w.username && (
                        <a
                          href={`https://t.me/${w.username}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-emerald-400 hover:underline text-[12px]"
                        >
                          (@{w.username})
                        </a>
                      )}
                    </div>
                  </div>

                  {/* User ID */}
                  <div className="flex items-center justify-between">
                    <span className="text-white/50">User ID (আইডি)</span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[13px] font-bold text-amber-300">
                        {w.uid}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyUserId(w.uid, w.id)}
                        className="rounded-md bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-white/80 hover:bg-white/20"
                      >
                        {copiedUid === w.id ? "কপি হয়েছে ✓" : "কপি আইডি"}
                      </button>
                    </div>
                  </div>

                  {/* Method */}
                  <div className="flex items-center justify-between">
                    <span className="text-white/50">Method</span>
                    <span className="font-extrabold text-white">
                      {formatMethodLabelAdmin(w.method)}
                    </span>
                  </div>

                  {/* Amount */}
                  <div className="flex items-center justify-between">
                    <span className="text-white/50">Amount</span>
                    <span className="text-[14px] font-extrabold text-emerald-400">
                      {formatUSDT(w.amount, 2)}{" "}
                      <span className="text-[11px] font-normal text-white/50">
                        (≈ ৳{(w.amount * 125).toFixed(0)})
                      </span>
                    </span>
                  </div>

                  {/* number (with inline edit & save-to-approve) */}
                  <div className="rounded-xl border border-white/10 bg-black/40 p-3 mt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="block text-[11px] text-white/50">
                          number (পেমেন্ট নাম্বার / একাউন্ট)
                        </span>
                        <span className="font-mono text-[16px] font-extrabold text-white">
                          {w.account}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {isPhone && (
                          <a
                            href={`tel:${w.account.trim()}`}
                            className="flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2.5 py-1.5 text-[11px] font-bold text-emerald-400 transition hover:bg-emerald-500/30"
                          >
                            <Phone size={12} />
                            <span>কল</span>
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => copyNumber(w.account.trim(), w.id)}
                          className="flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-semibold text-white/90 transition hover:bg-white/20"
                        >
                          {copiedAccount === w.id ? (
                            <>
                              <Check size={12} className="text-emerald-400" />
                              <span className="text-emerald-400">কপি হয়েছে</span>
                            </>
                          ) : (
                            <>
                              <Copy size={12} />
                              <span>কপি</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditing) {
                              setEditingId(null);
                            } else {
                              setEditedNumbers((prev) => ({
                                ...prev,
                                [w.id]: prev[w.id] ?? w.account,
                              }));
                              setEditingId(w.id);
                            }
                          }}
                          className="rounded-lg bg-amber-500/20 border border-amber-500/40 px-2.5 py-1.5 text-[11px] font-bold text-amber-300 transition hover:bg-amber-500/30"
                        >
                          {isEditing ? "বাতিল" : "✏️ নাম্বার এডিট"}
                        </button>
                      </div>
                    </div>

                    {/* Editable Number Box: Saving automatically approves the withdrawal! */}
                    {isEditing && (
                      <div className="mt-3 border-t border-white/10 pt-3 space-y-2">
                        <label className="block text-[11px] font-semibold text-amber-300">
                          সঠিক নাম্বার / একাউন্ট লিখে সেভ করলে অটোমেটিক Approve (Successful) হয়ে যাবে:
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            type="text"
                            value={currentNumberValue}
                            onChange={(e) =>
                              setEditedNumbers((prev) => ({
                                ...prev,
                                [w.id]: e.target.value,
                              }))
                            }
                            placeholder="সঠিক বিকাশ/নগদ নাম্বার বা বাইনান্স আইডি দিন"
                            className="flex-1 rounded-xl border border-amber-400/50 bg-black/70 px-3 py-2 font-mono text-[14px] font-bold text-white outline-none focus:border-emerald-400"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleSaveAndApprove(w, currentNumberValue)}
                            className="flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-[12px] font-extrabold text-black shadow-md transition hover:bg-emerald-400 active:scale-95 disabled:opacity-50"
                          >
                            <Check size={15} />
                            <span>সেভ ও Approve করুন</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Timestamps */}
                  <div className="border-t border-white/10 pt-2.5 space-y-1 text-[12px]">
                    <div className="flex items-center justify-between">
                      <span className="text-white/50">Application time</span>
                      <span className="font-mono text-white/80">
                        {formatAdminDateTime(w.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-white/50">Update time</span>
                      <span className="font-mono text-white/80">
                        {w.updatedAt ? formatAdminDateTime(w.updatedAt) : "—"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Buttons */}
                {w.status === "pending" && (
                  <div className="mt-3.5 flex gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handleSaveAndApprove(
                          w,
                          isNumberChanged ? currentNumberValue : w.account
                        )
                      }
                      className="flex-1 rounded-xl bg-emerald-500 py-2.5 text-center text-[12.5px] font-extrabold text-black shadow-md transition hover:bg-emerald-400 active:scale-95 disabled:opacity-50"
                    >
                      {isNumberChanged
                        ? "💾 নাম্বার সেভ ও Approve (Successful) করুন"
                        : "✓ Approve করুন (Successful দেখান)"}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleReject(w)}
                      className="rounded-xl border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-[12px] font-bold text-red-400 transition hover:bg-red-500/20 active:scale-95 disabled:opacity-50"
                    >
                      ✕ Reject & Refund
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SecretTokenInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="block space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-[11px] font-semibold text-white/50">{label}</span>
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-400">
          <Lock size={10} />
          <span>টোকেন লুকানো ও সুরক্ষিত আছে (দেখা যাবে না)</span>
        </span>
      </div>
      <input
        type="password"
        autoComplete="new-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="•••••••••••••••••••••••••••••••••••• (নতুন টোকেন চেঞ্জ করতে এখানে পেস্ট করুন)"
        className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-[13px] text-white outline-none focus:border-emerald-400 focus:bg-black/60"
      />
      <span className="block text-[10px] text-white/40">
        নিরাপত্তার কারণে বর্তমান বট টোকেন কাউকে দেখানো হয় না। শুধুমাত্র টোকেন পরিবর্তন (Change) করতে চাইলে নতুন টোকেন পেস্ট করে Save চাপুন।
      </span>
    </div>
  );
}

function FormInput({
  label,
  value,
  onChange,
  type = "text",
  hint,
}: {
  label: string;
  value: any;
  onChange: (v: string) => void;
  type?: string;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="text-[11px] font-semibold text-white/50">{label}</span>
      <input
        type={type}
        step="any"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg bg-white/5 px-3 py-2 text-[13px] text-white outline-none focus:bg-white/10"
      />
      {hint && <span className="mt-0.5 block text-[10px] text-white/30">{hint}</span>}
    </label>
  );
}

function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-3 rounded-2xl bg-white/5 p-4">
      <h2 className="mb-3 text-[13px] font-bold text-white">{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function SaveButton({ onSave, saved }: { onSave: () => void; saved: boolean }) {
  return (
    <button
      type="button"
      onClick={onSave}
      className="mb-6 w-full rounded-xl bg-emerald-500 py-2.5 text-[13px] font-bold text-black shadow-lg"
    >
      {saved ? "Saved ✅" : "Save changes"}
    </button>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-black/30 py-1.5">
      <p className="text-[9px] text-white/40">{label}</p>
      <p className="text-[12px] font-bold">{value}</p>
    </div>
  );
}

function ActionPill({
  children,
  onClick,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold ${
        danger ? "bg-red-500/20 text-red-400" : "bg-white/10 text-white"
      }`}
    >
      {children}
    </button>
  );
}
