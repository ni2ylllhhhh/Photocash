import { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { ref, query, orderByKey, limitToLast, onValue } from "firebase/database";
import { contentDb, contentFirebaseConfig } from "../firebase";
import { Post } from "../types";
import { useUser } from "../context/UserContext";
import { useSettings } from "../context/SettingsContext";
import { LayoutShell } from "../components/Navigation";
import { Header } from "../components/Header";
import { StoriesBar } from "../components/StoriesBar";
import { PostCard } from "../components/PostCard";
import { AdBanner } from "../components/AdBanner";
import { CommentModal } from "../components/CommentModal";
import { getPostLikesCount } from "../utils/postEngagement";
import { compareNewestFirst, safeCacheList } from "../utils/sortByNewest";
import { fetchRtdbLast, normalizePostEntry } from "../utils/rtdbFast";
import {
  Image as ImageIcon,
  Sparkles,
  ListChecks,
  Trophy,
  Gift,
  RefreshCw,
} from "lucide-react";

const FEED_TABS = [
  { label: "For you", Icon: Sparkles },
  { label: "Following", Icon: ListChecks },
  { label: "Top earners", Icon: Trophy },
  { label: "Rewards", Icon: Gift },
];

function parsePostsMap(data: Record<string, any> | null | undefined): Post[] {
  if (!data || typeof data !== "object") return [];
  const now = Date.now();
  const list: Post[] = [];
  for (const [id, val] of Object.entries(data)) {
    const normalized = normalizePostEntry(id, val);
    if (normalized) list.push(normalized);
  }
  list.sort((a, b) => compareNewestFirst(a, b, now));
  return list;
}

export function HomePage() {
  const navigate = useNavigate();
  const { user, referralStatusMessage, dismissReferralMessage } = useUser();
  const { settings } = useSettings();
  const [posts, setPosts] = useState<Post[]>(() => {
    try {
      sessionStorage.removeItem("pc_cached_posts"); // clear old stuck cache
      const cached = sessionStorage.getItem("pc_cached_posts_v2");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return [...parsed].sort((a, b) => compareNewestFirst(a, b));
        }
      }
    } catch {}
    return [];
  });
  const [loading, setLoading] = useState(() => {
    try {
      const cached = sessionStorage.getItem("pc_cached_posts_v2");
      if (!cached) return true;
      const parsed = JSON.parse(cached);
      return !Array.isArray(parsed) || parsed.length === 0;
    } catch {
      return true;
    }
  });
  const [fetchFailed, setFetchFailed] = useState(false);
  const [postLimit, setPostLimit] = useState(15);
  const [reloadTick, setReloadTick] = useState(0);
  const [currentTab, setCurrentTab] = useState("For you");
  const [commentPost, setCommentPost] = useState<Post | null>(null);

  const handleRetryFeed = useCallback(() => {
    setFetchFailed(false);
    setLoading(true);
    setReloadTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let active = true;
    let receivedLive = false;

    const applyPostsData = (raw: Record<string, any> | null, fromLive: boolean) => {
      if (!active) return;
      if (fromLive) receivedLive = true;
      const list = parsePostsMap(raw);
      if (list.length > 0 || fromLive) {
        setPosts(list);
        setLoading(false);
        setFetchFailed(false);
        if (list.length > 0) {
          safeCacheList("pc_cached_posts_v2", list, 8);
          list.slice(0, 3).forEach((p) => {
            if (p.imageUrl && !p.imageUrl.startsWith("data:")) {
              const img = new Image();
              img.src = p.imageUrl;
            }
          });
        }
      }
    };

    // 1. Instant REST fetch so posts appear in <600ms even if Firebase WebSocket handshake stalls
    fetchRtdbLast(contentFirebaseConfig.databaseURL, "posts", postLimit, 6000)
      .then((restData) => {
        if (!active || receivedLive) return;
        if (restData && typeof restData === "object") {
          applyPostsData(restData, false);
        } else {
          // Wait briefly for SDK listener, or stop skeleton if empty
          window.setTimeout(() => {
            if (!active || receivedLive) return;
            setLoading(false);
            setPosts((prev) => {
              if (prev.length === 0) setFetchFailed(true);
              return prev;
            });
          }, 2000);
        }
      })
      .catch(() => {});

    // 2. Real-time Firebase SDK listener for live updates
    const postsQuery = query(
      ref(contentDb, "posts"),
      orderByKey(),
      limitToLast(postLimit)
    );
    const unsubscribe = onValue(
      postsQuery,
      (snapshot) => {
        applyPostsData(snapshot.val() || {}, true);
      },
      () => {
        if (!active) return;
        setLoading(false);
        setPosts((prev) => {
          if (prev.length === 0) setFetchFailed(true);
          return prev;
        });
      }
    );

    // 3. Hard safety net so feed never spins forever
    const safetyTimer = window.setTimeout(() => {
      if (active) setLoading(false);
    }, 6500);

    return () => {
      active = false;
      window.clearTimeout(safetyTimer);
      unsubscribe();
    };
  }, [postLimit, reloadTick]);

  // Seamlessly load more posts as user scrolls down without showing any intrusive buttons or placeholders
  useEffect(() => {
    const handleScroll = () => {
      if (
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 700
      ) {
        setPostLimit((prev) => (prev < 60 ? prev + 6 : prev));
      }
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const filteredPosts = useMemo(() => {
    let result = posts;
    if (currentTab === "Following") {
      result = result.filter((p) => user?.following?.[p.authorId]);
    }
    if (currentTab === "Top earners") {
      result = [...result].sort(
        (a, b) => getPostLikesCount(b) - getPostLikesCount(a)
      );
    }
    return result;
  }, [posts, currentTab, user?.following]);

  const activeCommentPost =
    commentPost && posts.find((p) => p.id === commentPost.id) || null;

  return (
    <LayoutShell>
      <Header onSearch={() => navigate("/search")} />

      {Boolean(settings.forceChannelJoin) && !user?.channelsVerified && (
        <div
          onClick={() => window.dispatchEvent(new CustomEvent("open-channel-modal"))}
          className="mx-3 my-2 flex cursor-pointer items-center justify-between rounded-xl border border-red-500/50 bg-gradient-to-r from-red-600 via-rose-600 to-red-600 px-3 py-2 text-white shadow-md transition active:scale-[0.99] hover:brightness-105"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[14px] animate-bounce">📢</span>
            <p className="truncate text-[11.5px] font-bold">
              টেলিগ্রাম চ্যানেলে জয়েন করুন (ভেরিফিকেশন আবশ্যক)
            </p>
          </div>
          <span className="shrink-0 rounded-full bg-black/30 px-2 py-0.5 text-[10px] font-black text-amber-300">
            জয়েন করুন →
          </span>
        </div>
      )}

      {referralStatusMessage && (
        <div className="mx-3 my-2 flex items-center justify-between rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 px-3 py-2.5 text-white shadow">
          <div className="flex items-center gap-2">
            <span className="text-[16px]">🎉</span>
            <p className="text-[12px] font-bold leading-tight">{referralStatusMessage}</p>
          </div>
          <button
            type="button"
            onClick={dismissReferralMessage}
            className="ml-2 rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-white/30"
          >
            OK
          </button>
        </div>
      )}

      <div className="flex items-center gap-2 bg-white px-3 py-2">
        <img
          src={user?.photo}
          alt=""
          className="h-8 w-8 rounded-full object-cover"
        />
        <button
          type="button"
          onClick={() => navigate("/create")}
          className="flex-1 rounded-full bg-canvas px-3 py-2 text-left text-[13px] text-muted"
        >
          What's on your mind?
        </button>
        <button
          type="button"
          onClick={() => navigate("/create")}
          aria-label="Upload photo"
          className="flex h-8 w-8 items-center justify-center rounded-full bg-canvas text-ink"
        >
          <ImageIcon size={16} />
        </button>
      </div>

      <StoriesBar />

      <div className="no-scrollbar flex gap-2 overflow-x-auto border-b-[6px] border-canvas bg-white px-3 py-2">
        {FEED_TABS.map(({ label, Icon }) => (
          <button
            key={label}
            type="button"
            onClick={() => setCurrentTab(label)}
            className={`flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
              currentTab === label ? "brand-grad text-white" : "bg-canvas text-ink"
            }`}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-1.5">
          {[0, 1].map((idx) => (
            <div key={idx} className="bg-white p-3">
              <div className="mb-2 flex items-center gap-2">
                <div className="h-9 w-9 animate-pulse rounded-full bg-canvas" />
                <div className="h-3 w-28 animate-pulse rounded bg-canvas" />
              </div>
              <div className="h-48 w-full animate-pulse rounded bg-canvas" />
            </div>
          ))}
        </div>
      ) : filteredPosts.length === 0 ? (
        fetchFailed ? (
          <div className="bg-white px-6 py-14 text-center">
            <p className="text-[13px] font-semibold text-ink">
              পোস্ট লোড করতে সমস্যা হয়েছে
            </p>
            <p className="mt-1 text-[12px] text-muted">
              নেটওয়ার্ক ধীরগতির কারণে সার্ভার থেকে ডাটা আসেনি। আবার চেষ্টা করুন।
            </p>
            <button
              type="button"
              onClick={handleRetryFeed}
              className="brand-grad mt-3 inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[12px] font-bold text-white"
            >
              <RefreshCw size={13} /> পুনরায় চেষ্টা করুন
            </button>
          </div>
        ) : (
          <div className="bg-white px-6 py-14 text-center">
            <p className="text-[13px] font-semibold text-ink">No posts yet</p>
            <p className="mt-1 text-[12px] text-muted">
              Upload your first photo and start earning USDT.
            </p>
            <button
              type="button"
              onClick={() => navigate("/create")}
              className="brand-grad mt-3 rounded-full px-4 py-1.5 text-[12px] font-bold text-white"
            >
              Create post
            </button>
          </div>
        )
      ) : (
        filteredPosts.map((post, index) => (
          <div key={post.id}>
            <PostCard post={post} onComment={setCommentPost} priority={index < 2} />
            <AdBanner index={index} />
          </div>
        ))
      )}

      <CommentModal
        post={activeCommentPost}
        onClose={() => setCommentPost(null)}
      />
    </LayoutShell>
  );
}
