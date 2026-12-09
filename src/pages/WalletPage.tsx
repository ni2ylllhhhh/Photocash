import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { ref, onValue, query, orderByKey, limitToLast } from "firebase/database";
import { userDb, contentDb, contentFirebaseConfig, userFirebaseConfig } from "../firebase";
import { Withdrawal, defaultSettings } from "../types";
import { useUser } from "../context/UserContext";
import { useSettings } from "../context/SettingsContext";
import { LayoutShell } from "../components/Navigation";
import { formatUSDT, openExternalLink } from "../utils";
import { fetchRtdbNode } from "../utils/rtdbFast";
import {
  ArrowLeft,
  ChevronDown,
  Wallet,
  History,
  TrendingUp,
  Users,
  Star,
  Headphones,
  MessageSquare,
  Clock,
} from "lucide-react";

const SUBSEQUENT_WITHDRAW_REFERRALS = 5;

function sumUserStarsFromMap(data: Record<string, any> | null, uid: string): number {
  if (!data || typeof data !== "object") return 0;
  let sum = 0;
  Object.values(data).forEach((val: any) => {
    if (val && typeof val === "object" && (!val.authorId || val.authorId === uid)) {
      const s =
        typeof val.starsCount === "number"
          ? val.starsCount
          : typeof val.stars === "number"
          ? val.stars
          : val.stars && typeof val.stars === "object"
          ? Object.keys(val.stars).length
          : 0;
      sum += s;
    }
  });
  return sum;
}

export function WalletPage() {
  const navigate = useNavigate();
  const { user } = useUser();
  const { settings } = useSettings();
  const [validWithdrawCount, setValidWithdrawCount] = useState(0);
  const [postsStarsCount, setPostsStarsCount] = useState(0);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    const countFromMap = (data: Record<string, any> | null) => {
      if (!active || !data) return;
      const list: Withdrawal[] = Object.values(data);
      const count = list.filter(
        (w) => w && w.uid === user.id && w.status !== "rejected"
      ).length;
      setValidWithdrawCount(count);
    };

    fetchRtdbNode<Record<string, any>>(userFirebaseConfig.databaseURL, "withdrawals", 4500)
      .then((d) => countFromMap(d))
      .catch(() => {});

    const wRef = ref(userDb, "withdrawals");
    const unsubscribe = onValue(
      wRef,
      (snap) => countFromMap(snap.val() || {}),
      () => {}
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    let active = true;

    fetchRtdbNode<Record<string, any>>(
      contentFirebaseConfig.databaseURL,
      `user_posts/${user.id}`,
      4500
    )
      .then((d) => {
        if (active && d) setPostsStarsCount(sumUserStarsFromMap(d, user.id));
      })
      .catch(() => {});

    const upRef = ref(contentDb, `user_posts/${user.id}`);
    let fallbackUnsub: (() => void) | null = null;
    const unsubscribe = onValue(
      upRef,
      (snap) => {
        const data = snap.val();
        if (data && typeof data === "object") {
          setPostsStarsCount(sumUserStarsFromMap(data, user.id));
        } else if (!fallbackUnsub) {
          const pRef = query(ref(contentDb, "posts"), orderByKey(), limitToLast(60));
          fallbackUnsub = onValue(
            pRef,
            (pSnap) => {
              setPostsStarsCount(sumUserStarsFromMap(pSnap.val() || {}, user.id));
            },
            () => {}
          );
        }
      },
      () => {}
    );
    return () => {
      active = false;
      unsubscribe();
      if (fallbackUnsub) fallbackUnsub();
    };
  }, [user?.id]);

  const balance = user?.balance ?? 0;
  const referrals = user?.referrals ?? 0;
  const totalStars = Math.max(postsStarsCount, Number(user?.totalStars || 0));
  const starRate =
    typeof settings.starReward === "number" && settings.starReward >= 0
      ? settings.starReward
      : defaultSettings.starReward ?? 0.002;
  const totalStarEarnings = +(totalStars * starRate).toFixed(4);

  const firstMinRefs = settings.minReferrals || 15;
  const isFirstWithdraw = validWithdrawCount === 0;
  const requiredTotalReferrals = isFirstWithdraw
    ? firstMinRefs
    : firstMinRefs + validWithdrawCount * SUBSEQUENT_WITHDRAW_REFERRALS;
  const neededReferrals = Math.max(0, requiredTotalReferrals - referrals);
  const starsPerWithdraw = Math.max(
    0,
    settings.minStars !== undefined && settings.minStars !== null
      ? Number(settings.minStars)
      : 20
  );
  const requiredTotalStars = (validWithdrawCount + 1) * starsPerWithdraw;
  const neededStars = Math.max(0, requiredTotalStars - totalStars);

  return (
    <LayoutShell className="px-3 pt-3">
      <header className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate("/")}
            aria-label="Back"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white"
          >
            <ArrowLeft size={16} />
          </button>
          <h1 className="text-[17px] font-extrabold text-ink">Wallet</h1>
        </div>
        <span className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[12px] font-bold text-ink">
          USDT <ChevronDown size={13} />
        </span>
      </header>

      <section className="rounded-2xl border border-[#f4c89e]/80 bg-gradient-to-r from-[#fff3e8] via-[#fff6f3] to-[#ffedf2] px-4 py-4 text-center shadow-[0_4px_18px_rgba(217,140,70,0.1)]">
        <p className="text-[13px] font-semibold text-muted">Total Earnings</p>
        <p className="mt-0.5 text-[34px] font-extrabold leading-tight text-ink">
          {formatUSDT(balance)}
        </p>
        <p className="text-[11px] text-muted">
          Lifetime {formatUSDT(user?.totalEarned ?? 0)}
        </p>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => navigate("/cashout")}
            className="brand-grad flex items-center justify-center gap-1.5 rounded-full py-2 text-[13px] font-bold text-white shadow-sm active:scale-[0.98]"
          >
            <Wallet size={15} /> Cash Out
          </button>
          <button
            type="button"
            onClick={() => navigate("/payments")}
            className="flex items-center justify-center gap-1.5 rounded-full border border-[#f4c89e]/60 bg-white/90 py-2 text-[13px] font-bold text-ink shadow-xs active:scale-[0.98]"
          >
            <History size={15} /> Payments
          </button>
        </div>
      </section>

      <section className="mt-2 grid grid-cols-3 gap-2">
        {/* Box 1: Today's earnings */}
        <div className="rounded-2xl bg-white p-2.5">
          <div className="flex items-center justify-between gap-1">
            <p className="truncate text-[10.5px] font-semibold text-muted">
              Today's earnings
            </p>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-canvas text-brand-orange">
              <TrendingUp size={11} />
            </span>
          </div>
          <p className="mt-1.5 truncate text-[16px] font-extrabold text-ink">
            {formatUSDT(user?.todayEarned ?? 0)}
          </p>
          <p className="mt-0.5 truncate text-[9.5px] text-muted">
            {user?.postCount ?? 0} earning posts
          </p>
        </div>

        {/* Box 2 (Middle): Total Stars */}
        <div className="rounded-2xl bg-white p-2.5">
          <div className="flex items-center justify-between gap-1">
            <p className="truncate text-[10.5px] font-semibold text-muted">
              Total Star
            </p>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-500">
              <Star size={11} className="fill-amber-400 text-amber-500" />
            </span>
          </div>
          <p className="mt-1.5 truncate text-[16px] font-extrabold text-ink">
            ⭐ {totalStars}
          </p>
          <p className="mt-0.5 truncate text-[9.5px] font-medium text-amber-600">
            {neededStars > 0
              ? `${neededStars} more needed ($${starRate}/⭐)`
              : `Complete ✅ (${formatUSDT(totalStarEarnings, 3)})`}
          </p>
        </div>

        {/* Box 3: Total Refar */}
        <div className="rounded-2xl bg-white p-2.5">
          <div className="flex items-center justify-between gap-1">
            <p className="truncate text-[10.5px] font-semibold text-muted">
              Total Refar
            </p>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-canvas text-brand-pink">
              <Users size={11} />
            </span>
          </div>
          <p className="mt-1.5 truncate text-[16px] font-extrabold text-ink">
            👥 {referrals}
          </p>
          <p className="mt-0.5 truncate text-[9.5px] text-muted">
            {neededReferrals > 0
              ? `${neededReferrals} more needed`
              : "Requirement complete ✅"}
          </p>
        </div>
      </section>

      <h2 className="mb-1.5 mt-4 text-[16px] font-extrabold text-ink">Support</h2>
      <section className="rounded-2xl bg-white p-3">
        <div className="flex items-center gap-2.5">
          <span className="brand-grad flex h-10 w-10 items-center justify-center rounded-full text-white">
            <Headphones size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-ink">Chat with support</p>
            <p className="text-[11px] text-muted">Withdrawals • balance • account</p>
          </div>
          <span className="rounded-full border border-green-200 bg-green-50 px-2 py-0.5 text-[10px] font-bold text-green-600">
            🟢 Online
          </span>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => openExternalLink(settings.supportLink)}
            className="flex items-center justify-center gap-1.5 rounded-full bg-canvas py-2 text-[12px] font-semibold text-ink"
          >
            <MessageSquare size={13} /> Live agent
          </button>
          <button
            type="button"
            onClick={() => openExternalLink(settings.supportLink)}
            className="flex items-center justify-center gap-1.5 rounded-full bg-canvas py-2 text-[12px] font-semibold text-ink"
          >
            <Clock size={13} /> Quick replies
          </button>
        </div>

        <button
          type="button"
          onClick={() => openExternalLink(settings.supportLink)}
          className="brand-grad mt-2 flex w-full items-center justify-center gap-1.5 rounded-full py-2.5 text-[13px] font-bold text-white active:scale-[0.98]"
        >
          <MessageSquare size={15} /> Telegram Support
        </button>
      </section>
    </LayoutShell>
  );
}
