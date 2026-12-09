import React, { useState, useRef, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ref, push, runTransaction, serverTimestamp, set } from "firebase/database";
import { contentDb, userDb, contentFirebaseConfig } from "../firebase";
import { User } from "../types";
import { useUser } from "../context/UserContext";
import { useSettings } from "../context/SettingsContext";
import { LayoutShell } from "../components/Navigation";
import { formatUSDT, uploadImageToImgbb } from "../utils";
import { safeCacheList } from "../utils/sortByNewest";
import { writeRtdbFast } from "../utils/rtdbFast";
import { ArrowLeft, X, Image as ImageIcon, LoaderCircle } from "lucide-react";

export function CreatePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isStory = searchParams.get("story") === "1";
  const { user, distributeTierCommissions } = useUser();
  const { settings } = useSettings();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const preUploadPromiseRef = useRef<Promise<string> | null>(null);
  const compressedFallbackRef = useRef<string>("");
  const selectionTokenRef = useRef(0);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [caption, setCaption] = useState("");
  const [preUploading, setPreUploading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const intervalMin = settings.postRewardIntervalMin ?? 10;
  const intervalMs = intervalMin * 60 * 1000;
  const lastRewardAt = user?.lastPostRewardAt || 0;
  const timeSinceLast = Date.now() - lastRewardAt;
  const isEligibleForReward = !lastRewardAt || timeSinceLast >= intervalMs;
  const remainingMinutes = Math.max(1, Math.ceil((intervalMs - timeSinceLast) / 60000));

  useEffect(() => {
    const timer = window.setTimeout(() => {
      fileInputRef.current?.click();
    }, 80);
    return () => window.clearTimeout(timer);
  }, []);

  const handleSelectFile = (file?: File) => {
    if (!file) return;
    const token = ++selectionTokenRef.current;
    setErrorMessage("");
    setSelectedFile(file);
    setPreUploading(true);
    compressedFallbackRef.current = "";
    if (previewUrl) {
      try {
        URL.revokeObjectURL(previewUrl);
      } catch {}
    }
    const objUrl = URL.createObjectURL(file);
    setPreviewUrl(objUrl);

    // Immediately start compressing/uploading in background the moment photo is selected
    const task = uploadImageToImgbb(
      file,
      settings.imgbbKeys || settings.imgbbKey,
      (compressed) => {
        if (selectionTokenRef.current === token) {
          compressedFallbackRef.current = compressed;
        }
      }
    ).finally(() => {
      if (selectionTokenRef.current === token) {
        setPreUploading(false);
      }
    });
    preUploadPromiseRef.current = task;
  };

  const handlePublish = async () => {
    if (!selectedFile || !user || uploading) return;
    setUploading(true);
    setErrorMessage("");

    try {
      // 1. Use pre-started upload promise (with fast 1.6s cap once compressed JPEG is ready)
      const uploadTask =
        preUploadPromiseRef.current ||
        uploadImageToImgbb(selectedFile, settings.imgbbKeys || settings.imgbbKey, (c) => {
          compressedFallbackRef.current = c;
        });

      const uploadedUrl = await Promise.race([
        uploadTask,
        new Promise<string>((resolve) => {
          window.setTimeout(() => {
            if (compressedFallbackRef.current) {
              resolve(compressedFallbackRef.current);
            } else {
              uploadTask.then(resolve).catch(() => resolve(""));
            }
          }, 1600);
        }),
      ]);

      if (!uploadedUrl) {
        throw new Error("Could not prepare image. Please try again.");
      }

      if (isStory) {
        const storyRef = push(ref(contentDb, "stories"));
        const storyKey = storyRef.key!;
        const now = Date.now();
        const storySdkPayload = {
          id: storyKey,
          authorId: user.id,
          authorName: user.name,
          authorPhoto: user.photo,
          imageUrl: uploadedUrl,
          createdAt: serverTimestamp(),
        };
        const storyRestPayload = {
          ...storySdkPayload,
          createdAt: { ".sv": "timestamp" },
        };

        await writeRtdbFast(
          contentDb,
          contentFirebaseConfig.databaseURL,
          `stories/${storyKey}`,
          storySdkPayload,
          storyRestPayload
        );

        try {
          const raw = sessionStorage.getItem("pc_cached_stories_v3");
          const prev = raw ? JSON.parse(raw) : [];
          const next = [
            {
              id: storyKey,
              authorId: user.id,
              authorName: user.name,
              authorPhoto: user.photo,
              imageUrl: uploadedUrl,
              createdAt: now,
            },
            ...(Array.isArray(prev) ? prev : []),
          ];
          safeCacheList("pc_cached_stories_v3", next, 50);
        } catch {}
        setSuccessMessage("Story published!");
      } else {
        const now = Date.now();
        const todayKey = new Date().toISOString().slice(0, 10);
        const postRef = push(ref(contentDb, "posts"));
        const postKey = postRef.key!;

        const postSdkPayload = {
          id: postKey,
          authorId: user.id,
          authorName: user.name,
          authorUsername: user.username,
          authorPhoto: user.photo,
          caption: caption.trim(),
          imageUrl: uploadedUrl,
          createdAt: serverTimestamp(),
        };
        const postRestPayload = {
          ...postSdkPayload,
          createdAt: { ".sv": "timestamp" },
        };

        let creditedReward = 0;

        // 2. Write post & user_posts immediately via REST+SDK race; run reward transaction in background
        const rewardTask = runTransaction(
          ref(userDb, `users/${user.id}`),
          (current: User | null) => {
            if (!current) return current;
            const serverLastReward = Number(current.lastPostRewardAt) || 0;
            const serverEligible = !serverLastReward || now - serverLastReward >= intervalMs;
            const reward = serverEligible
              ? Math.max(0, Math.min(0.5, Number(settings.postReward || 0)))
              : 0;

            creditedReward = reward;

            const prevBalance = Number(current.balance) || 0;
            const prevTotal = Number(current.totalEarned) || 0;
            const isToday = current.todayKey === todayKey;
            const prevToday = isToday ? Number(current.todayEarned) || 0 : 0;
            const currentPostCount = Number(current.postCount) || 0;

            const updated: User = {
              ...current,
              postCount: currentPostCount + 1,
            };

            if (reward > 0) {
              updated.balance = Number((prevBalance + reward).toFixed(4));
              updated.totalEarned = Number((prevTotal + reward).toFixed(4));
              updated.todayEarned = Number((prevToday + reward).toFixed(4));
              updated.todayKey = todayKey;
              updated.lastPostRewardAt = now;
            }

            return updated;
          }
        )
          .then(() => {
            if (creditedReward > 0) {
              const historyRef = push(ref(userDb, `users/${user.id}/history`));
              set(historyRef, {
                type: "post",
                amount: creditedReward,
                note: "Post reward",
                createdAt: now,
              }).catch(() => {});

              distributeTierCommissions(creditedReward, "Post reward").catch(() => {});
            }
          })
          .catch(() => {});

        await Promise.all([
          writeRtdbFast(
            contentDb,
            contentFirebaseConfig.databaseURL,
            `posts/${postKey}`,
            postSdkPayload,
            postRestPayload
          ),
          writeRtdbFast(
            contentDb,
            contentFirebaseConfig.databaseURL,
            `user_posts/${user.id}/${postKey}`,
            postSdkPayload,
            postRestPayload
          ),
        ]);
        void rewardTask;

        // Optimistically prepend to session caches so Home & Profile immediately show newest post at #1
        try {
          const optimisticPost = {
            ...postSdkPayload,
            id: postKey,
            createdAt: now,
            likes: {},
            stars: 0,
            starsCount: 0,
            comments: {},
          };
          const rawFeed = sessionStorage.getItem("pc_cached_posts_v2");
          const prevFeed = rawFeed ? JSON.parse(rawFeed) : [];
          safeCacheList(
            "pc_cached_posts_v2",
            [optimisticPost, ...(Array.isArray(prevFeed) ? prevFeed : [])],
            8
          );
          const rawUserPosts = sessionStorage.getItem(`pc_user_posts_v2_${user.id}`);
          const prevUserPosts = rawUserPosts ? JSON.parse(rawUserPosts) : [];
          safeCacheList(
            `pc_user_posts_v2_${user.id}`,
            [optimisticPost, ...(Array.isArray(prevUserPosts) ? prevUserPosts : [])],
            12
          );
        } catch {}

        setSuccessMessage(
          isEligibleForReward && Number(settings.postReward || 0) > 0
            ? `Posted! +${formatUSDT(settings.postReward, 3)} USDT! 🎉`
            : "Posted!"
        );
      }

      navigate("/");
    } catch (err: any) {
      setErrorMessage(err instanceof Error ? err.message : "Something went wrong");
      setUploading(false);
    }
  };

  return (
    <LayoutShell bare>
      <header className="flex items-center gap-2 border-b border-line bg-white px-3 py-2">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Back"
          className="p-1"
        >
          <ArrowLeft size={18} />
        </button>
        <h1 className="flex-1 text-[15px] font-bold text-ink">
          {isStory ? "Add story" : "Create post"}
        </h1>
        <button
          type="button"
          onClick={handlePublish}
          disabled={!selectedFile || uploading}
          className={`rounded-full px-3.5 py-1.5 text-[12px] font-bold text-white transition ${
            !selectedFile || uploading ? "bg-gray-300" : "brand-grad"
          }`}
        >
          {uploading ? "Posting..." : "Post"}
        </button>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => handleSelectFile(e.target.files?.[0])}
      />

      <div className="p-3">
        <div className="flex items-center gap-2">
          <img
            src={user?.photo}
            alt=""
            className="h-9 w-9 rounded-full object-cover"
          />
          <div>
            <p className="text-[13px] font-bold text-ink">{user?.name}</p>
            <p className="text-[11px]">
              {isEligibleForReward ? (
                <span className="font-semibold text-emerald-600">
                  Earn +{formatUSDT(settings.postReward, 3)} USDT for this post! (Every {intervalMin}m)
                </span>
              ) : (
                <span className="font-medium text-amber-600">
                  Next reward in {remainingMinutes} min • You can still post!
                </span>
              )}
            </p>
          </div>
        </div>

        {!isStory ? (
          <textarea
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            rows={3}
            placeholder="Write a caption..."
            className="mt-3 w-full resize-none rounded-xl bg-white p-3 text-[13px] outline-none"
          />
        ) : (
          <p className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-[11.5px] font-medium text-amber-800">
            ⏳ Your story will be shown in the story bar for 24 hours.
          </p>
        )}

        {previewUrl ? (
          <div className="relative mt-3 overflow-hidden rounded-xl bg-black">
            <img
              src={previewUrl}
              alt="Selected"
              className="max-h-80 w-full object-contain"
            />
            {preUploading && !uploading && (
              <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-semibold text-white">
                <LoaderCircle size={11} className="animate-spin" />
                Optimizing...
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                selectionTokenRef.current++;
                setSelectedFile(null);
                setPreviewUrl("");
                setPreUploading(false);
                preUploadPromiseRef.current = null;
              }}
              aria-label="Remove photo"
              className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-black/60 text-white"
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-3 flex h-40 w-full flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line bg-white text-muted"
          >
            <ImageIcon size={22} />
            <span className="text-[12px] font-semibold">Open gallery</span>
            <span className="text-[10px]">Choose a photo from your device</span>
          </button>
        )}

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => navigate("/create")}
            className={`rounded-xl py-2 text-[12px] font-semibold ${
              isStory ? "bg-white/60 text-muted" : "bg-white text-ink"
            }`}
          >
            Feed post
          </button>
          <button
            type="button"
            onClick={() => navigate("/create?story=1")}
            className={`rounded-xl py-2 text-[12px] font-semibold ${
              isStory ? "bg-white text-ink" : "bg-white/60 text-muted"
            }`}
          >
            Story (24h)
          </button>
        </div>

        {errorMessage && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-[12px] font-medium text-red-600">
            {errorMessage}
          </p>
        )}

        {successMessage && (
          <p className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-[12px] font-medium text-green-700">
            {successMessage}
          </p>
        )}

        {uploading && (
          <p className="mt-3 flex items-center gap-2 text-[12px] text-muted">
            <LoaderCircle size={14} className="animate-spin" /> Publishing instantly...
          </p>
        )}
      </div>
    </LayoutShell>
  );
}
